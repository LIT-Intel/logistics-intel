import React, { useEffect, useState, useCallback, useRef } from "react";
import { useAuth } from "@/auth/AuthProvider";
import { useEntitlements } from "@/hooks/useEntitlements";
import { supabase } from "@/lib/supabase";
import { updateProfile } from "@/auth/supabaseAuthClient";
import { UploadFile } from "@/api/integrations";
import { getBillingStatus } from "@/api/billing";
import SettingsLayout from "@/components/settings/SettingsLayout";
import type { PlanCode } from "@/lib/planLimits";

function normalizePlan(p?: string | null): PlanCode {
  const v = String(p || "").trim().toLowerCase();
  if (v === "free" || v === "free_trial") return "free_trial";
  if (v === "standard" || v === "starter") return "starter";
  if (v === "pro" || v === "growth") return "growth";
  if (v === "unlimited" || v === "enterprise") return "enterprise";
  return "free_trial";
}

function normalizeOrgRole(role?: string | null, fallback = "member"): string {
  const r = String(role || "").toLowerCase().trim();
  if (["owner", "admin", "member"].includes(r)) return r;
  return fallback;
}

const PLAN_RANK: Record<string, number> = {
  free_trial: 0,
  starter: 1,
  growth: 2,
  enterprise: 3,
};

type JsonMap = Record<string, any>;

function requireNoError(
  error: { message?: string } | null | undefined,
  context: string
) {
  if (error) {
    throw new Error(`${context}: ${error.message ?? "Unknown error"}`);
  }
}

export default function SettingsPage() {
  const { user, plan, isSuperAdmin } = useAuth();
  const entitlements = useEntitlements();
  const mountedRef = useRef(true);

  const [profile, setProfile] = useState<JsonMap>({});
  const [orgProfile, setOrgProfile] = useState<JsonMap>({});
  const [preferences, setPreferences] = useState<JsonMap>({});

  const [orgMembers, setOrgMembers] = useState<any[]>([]);
  const [orgInvites, setOrgInvites] = useState<any[]>([]);
  const [orgId, setOrgId] = useState<string | null>(null);

  const [subscription, setSubscription] = useState<any>(null);
  const [plans, setPlans] = useState<any[]>([]);

  const [apiKeys, setApiKeys] = useState<any[]>([]);
  const [auditLog, setAuditLog] = useState<any[]>([]);
  const [tokenUsage, setTokenUsage] = useState<any[]>([]);
  const [integrations, setIntegrations] = useState<any[]>([]);

  const [savedCount, setSavedCount] = useState(0);
  const [campaignCount, setCampaignCount] = useState(0);
  const [rfpCount, setRfpCount] = useState(0);
  const [isPartner, setIsPartner] = useState(false);

  const isAdminEmail = isSuperAdmin;
  // Platform super-admin signal — either the bootstrap super-admin email
  // (isSuperAdmin from useAuth) OR a row in the platform_admins table
  // (surfaced by useEntitlements). Gates platform-only settings tabs
  // (Exit Rules, Enrichment Providers). Org owners/admins do NOT qualify.
  const platformAdminFlag = isSuperAdmin || Boolean(entitlements?.isPlatformAdmin);

  const currentMembership = orgMembers.find(
    (member) => member.user_id === user?.id
  );

  const currentOrgRole = normalizeOrgRole(
    currentMembership?.role,
    isAdminEmail ? "owner" : "member"
  );

  const isOrgOwner = currentOrgRole === "owner";
  const isOrgAdmin = currentOrgRole === "admin";
  const isAdmin = isAdminEmail || isOrgOwner || isOrgAdmin;
  const canManageMembers = isAdminEmail || isOrgOwner || isOrgAdmin;

  const effectivePlan = normalizePlan(plan ?? "free_trial");

  const canAccess = useCallback(
    (minPlan: string) =>
      isAdmin ||
      (PLAN_RANK[plan ?? "free_trial"] ?? 0) >= (PLAN_RANK[minPlan] ?? 0),
    [isAdmin, plan]
  );

  const safeSet = useCallback((setter: () => void) => {
    if (mountedRef.current) setter();
  }, []);

  const loadAll = useCallback(async () => {
    const uid = user?.id;

    if (!uid) {
      safeSet(() => {
        setProfile({});
        setOrgProfile({});
        setPreferences({});
        setOrgMembers([]);
        setOrgInvites([]);
        setOrgId(null);
        setSubscription(null);
        setPlans([]);
        setApiKeys([]);
        setAuditLog([]);
        setTokenUsage([]);
        setIntegrations([]);
        setSavedCount(0);
        setCampaignCount(0);
        setRfpCount(0);
      });
      return;
    }

    // Schema reality (verified against migrations):
    //   * `profiles` columns: id, full_name, company_name,
    //     organization_name. NO avatar_url. (20260403_005)
    //   * `user_profiles` columns: user_id, full_name, title, phone,
    //     avatar_url, bio, location. (20260126215600 + 20260421_005)
    //   * Onboarding Step 5 writes profiles.full_name +
    //     user_profiles.{full_name, title} + auth.users.user_metadata.
    // Hydration order (each field independently): user_profiles >
    // profiles > auth.users.user_metadata > email-derived fallback.
    const { data: baseProfileData, error: baseProfileError } = await supabase
      .from("profiles")
      .select("id, full_name, company_name, company_type, organization_name, onboarding_preferences")
      .eq("id", uid)
      .maybeSingle();
    requireNoError(baseProfileError, "Failed loading base profile");

    const { data: userProfileData, error: userProfileError } = await supabase
      .from("user_profiles")
      .select("user_id, full_name, title, phone, location, bio, avatar_url")
      .eq("user_id", uid)
      .maybeSingle();
    requireNoError(userProfileError, "Failed loading user profile");

    const meta = (user?.user_metadata ?? {}) as Record<string, any>;
    const authFullName =
      meta.full_name ||
      meta.display_name ||
      user?.email?.split("@")[0] ||
      "User";

    // Prefer the canonical profile rows; only fall back to onboarding
    // metadata when the table value is empty.
    const profileName =
      baseProfileData?.full_name || userProfileData?.full_name || authFullName;
    const profileTitle = userProfileData?.title || baseProfileData?.onboarding_preferences?.title || meta.role || "";
    const profilePhone = userProfileData?.phone || meta.phone || "";
    const profileLocation = userProfileData?.location || meta.location || "";
    const profileBio = userProfileData?.bio || meta.bio || "";
    const profileAvatar = userProfileData?.avatar_url || meta.avatar_url || "";

    if (!baseProfileData) {
      const { error: upsertError } = await supabase
        .from("profiles")
        .upsert({ id: uid, full_name: profileName }, { onConflict: "id" });
      if (upsertError) console.warn("[SettingsPage] Upsert profiles warning:", upsertError);
    }

    safeSet(() => {
      setProfile({
        name: profileName,
        title: profileTitle,
        company_name: baseProfileData?.company_name || "",
        company_type: baseProfileData?.company_type || "",
        company_website: baseProfileData?.onboarding_preferences?.company_website || "",
        onboarding_services: baseProfileData?.onboarding_preferences?.services || [],
        onboarding_geographies: baseProfileData?.onboarding_preferences?.sales_geographies || [],
        phone: profilePhone,
        location: profileLocation,
        bio: profileBio,
        avatar_url: profileAvatar,
        email: user?.email || "",
        plan: plan ?? "free_trial",
        isAdmin,
      });
    });

    const { data: prefsData, error: prefsError } = await supabase
      .from("user_preferences")
      .select("*")
      .eq("user_id", uid)
      .maybeSingle();
    requireNoError(prefsError, "Failed loading user preferences");
    safeSet(() => setPreferences(prefsData ?? {}));

    const { data: membership, error: membershipError } = await supabase
      .from("org_members")
      .select("org_id")
      .eq("user_id", uid)
      .limit(1)
      .maybeSingle();
    requireNoError(membershipError, "Failed loading organization membership");

    const currentOrgId = membership?.org_id ?? null;
    safeSet(() => setOrgId(currentOrgId));

    if (currentOrgId) {
      const { data: orgData, error: orgError } = await supabase
        .from("organizations")
        .select("*")
        .eq("id", currentOrgId)
        .maybeSingle();
      requireNoError(orgError, "Failed loading organization");

      safeSet(() =>
        setOrgProfile({
          ...orgData,
          company: orgData?.name ?? orgData?.company ?? "",
          supportEmail: orgData?.support_email ?? orgData?.supportEmail ?? "",
          address: orgData?.address ?? "",
          timezone: orgData?.timezone ?? "",
        })
      );

      const { data: membersData, error: membersError } = await supabase
        .from("org_members")
        .select("id, org_id, user_id, role, joined_at, status, email, full_name, title, page_permissions")
        .eq("org_id", currentOrgId)
        .order("joined_at", { ascending: false });
      if (membersError) console.warn("[SettingsPage] org_members load warning:", membersError.message);
      safeSet(() => setOrgMembers(membersData ?? []));

      const { data: invitesData, error: invitesError } = await supabase
        .from("org_invites")
        .select("id, org_id, email, role, status, token, created_at, expires_at")
        .eq("org_id", currentOrgId)
        .eq("status", "pending")
        .order("created_at", { ascending: false });
      requireNoError(invitesError, "Failed loading organization invites");
      safeSet(() => setOrgInvites(invitesData ?? []));
    } else {
      safeSet(() => {
        setOrgProfile({});
        setOrgMembers([]);
        setOrgInvites([]);
      });
    }

    // Subscription must come from get-billing-status (canonical, includes
    // org-owner fallback for invited members). Direct queries to the
    // `subscriptions` table are forbidden — see CLAUDE.md.
    const [subResult, plansResult] = await Promise.allSettled([
      (async () => {
        try {
          const status = await getBillingStatus({});
          const subSnap = (status as any)?.subscription;
          const planSnap = (status as any)?.plan;
          const data = subSnap || planSnap
            ? {
                plan_code: planSnap?.code ?? null,
                status: subSnap?.status ?? null,
                stripe_customer_id: subSnap?.stripe_customer_id ?? null,
                stripe_subscription_id: subSnap?.stripe_subscription_id ?? null,
                current_period_start: subSnap?.current_period_start ?? null,
                current_period_end: subSnap?.current_period_end ?? null,
                cancel_at_period_end: Boolean(subSnap?.cancel_at_period_end),
                trial_ends_at: subSnap?.trial_ends_at ?? null,
                seat_quantity: subSnap?.seat_quantity ?? null,
              }
            : null;
          return { data, error: null as any };
        } catch (e: any) {
          return { data: null, error: e };
        }
      })(),
      supabase
        .from("plans")
        .select("*")
        .order("price_monthly", { ascending: true }),
    ]);

    if (subResult.status === "fulfilled") {
      requireNoError(subResult.value.error, "Failed loading subscription");
      const subData = subResult.value.data ?? null;
      safeSet(() => {
        setSubscription(subData);
        // Update profile plan with actual subscription plan
        if (subData?.plan_code) {
          setProfile((prev) => ({ ...prev, plan: normalizePlan(subData.plan_code) }));
        }
      });
    }

    if (plansResult.status === "fulfilled") {
      requireNoError(plansResult.value.error, "Failed loading plans");
      safeSet(() => setPlans(plansResult.value.data ?? []));
    }

    const { data: keysData, error: keysError } = await supabase
      .from("api_keys")
      .select("id, key_name, key_prefix, last_used_at, created_at")
      .eq("user_id", uid)
      .order("created_at", { ascending: false });
    requireNoError(keysError, "Failed loading API keys");
    safeSet(() => setApiKeys(keysData ?? []));

    const { data: auditData, error: auditError } = await supabase
      .from("security_audit_logs")
      .select("id, action, ip_address, created_at")
      .eq("user_id", uid)
      .order("created_at", { ascending: false })
      .limit(20);
    if (auditError) console.warn("[SettingsPage] audit log load warning:", auditError.message);
    safeSet(() => setAuditLog(auditData ?? []));

    const { data: tokenData, error: tokenError } = await supabase
      .from("token_ledger")
      .select("feature, tokens")
      .eq("user_id", uid);
    if (tokenError) console.warn("[SettingsPage] token ledger load warning:", tokenError.message);
    safeSet(() => setTokenUsage(tokenData ?? []));

    const { data: intData, error: integrationsError } = await supabase
      .from("integrations")
      .select("id, integration_type, type, created_at")
      .eq("user_id", uid);
    if (integrationsError) console.warn("[SettingsPage] integrations load warning:", integrationsError.message);
    safeSet(() => setIntegrations(intData ?? []));

    const [savedRes, campRes, rfpRes] = await Promise.allSettled([
      supabase
        .from("saved_companies")
        .select("id", { count: "exact", head: true })
        .eq("user_id", uid),
      supabase
        .from("lit_campaigns")
        .select("id", { count: "exact", head: true })
        .eq("user_id", uid),
      supabase
        .from("lit_rfps")
        .select("id", { count: "exact", head: true })
        .eq("user_id", uid),
    ]);

    if (savedRes.status === "fulfilled") {
      requireNoError(savedRes.value.error, "Failed loading saved count");
      safeSet(() => setSavedCount(savedRes.value.count ?? 0));
    }

    if (campRes.status === "fulfilled") {
      requireNoError(campRes.value.error, "Failed loading campaign count");
      safeSet(() => setCampaignCount(campRes.value.count ?? 0));
    }

    if (rfpRes.status === "fulfilled") {
      requireNoError(rfpRes.value.error, "Failed loading RFP count");
      safeSet(() => setRfpCount(rfpRes.value.count ?? 0));
    }

    // Surface affiliate status to drive the Stripe Connect link in Settings →
    // Integrations. Soft-fail if the table is missing (RLS will already
    // restrict reads to the user's own row).
    const { data: partnerRow } = await supabase
      .from("affiliate_partners")
      .select("id, status, deleted_at")
      .eq("user_id", uid)
      .is("deleted_at", null)
      .maybeSingle();
    safeSet(() => setIsPartner(Boolean(partnerRow)));
  }, [user?.id, user?.email, user?.user_metadata, plan, isAdmin, safeSet]);

  useEffect(() => {
    mountedRef.current = true;
    void loadAll();

    return () => {
      mountedRef.current = false;
    };
  }, [loadAll]);

  // Phase H Step 3.1 — dual-write removed. `profiles.full_name` /
  // `profiles.avatar_url` are the canonical SSoT for name + avatar (used by
  // app sidebar + invite flow). Extended fields (title/phone/location/bio)
  // only exist on `user_profiles` and stay there. Timezone has no column on
  // either profile table — it lands in `user_preferences.preferences.
  // profile_preferences.timezone` alongside the other JSONB prefs.
  // `updateProfile` keeps auth metadata in sync with name/avatar.
  const onSaveProfile = async (data: Record<string, unknown>) => {
    const uid = user?.id;
    if (!uid) throw new Error("No authenticated user");

    const trimmedName =
      data.name !== undefined ? String(data.name || "").trim() || null : undefined;
    const trimmedTitle =
      data.title !== undefined ? String(data.title || "").trim() || null : undefined;
    const trimmedPhone =
      data.phone !== undefined ? String(data.phone || "").trim() || null : undefined;
    const trimmedLocation =
      data.location !== undefined ? String(data.location || "").trim() || null : undefined;
    const trimmedBio =
      data.bio !== undefined ? String(data.bio || "").trim() || null : undefined;
    const trimmedTimezone =
      data.timezone !== undefined
        ? String(data.timezone || "").trim() || null
        : undefined;

    if (trimmedName !== undefined) {
      const { error: baseProfileSaveError } = await supabase
        .from("profiles")
        .upsert({ id: uid, full_name: trimmedName }, { onConflict: "id" });
      requireNoError(baseProfileSaveError, "Failed saving profile");
      await updateProfile({ full_name: trimmedName ?? "" });
    }

    const extendedUpdates: JsonMap = { user_id: uid };
    if (trimmedTitle !== undefined) extendedUpdates.title = trimmedTitle;
    if (trimmedPhone !== undefined) extendedUpdates.phone = trimmedPhone;
    if (trimmedLocation !== undefined) extendedUpdates.location = trimmedLocation;
    if (trimmedBio !== undefined) extendedUpdates.bio = trimmedBio;
    if (Object.keys(extendedUpdates).length > 1) {
      const { error: extendedError } = await supabase
        .from("user_profiles")
        .upsert(extendedUpdates, { onConflict: "user_id" });
      requireNoError(extendedError, "Failed saving profile details");
    }

    if (trimmedTimezone !== undefined) {
      const existingPrefs =
        (preferences as any)?.preferences?.profile_preferences ?? {};
      await onSavePreferences("profile_preferences", {
        ...existingPrefs,
        timezone: trimmedTimezone,
      });
    }

    setProfile((prev) => ({
      ...prev,
      ...(data.name !== undefined ? { name: trimmedName ?? "" } : {}),
      ...(data.title !== undefined ? { title: trimmedTitle ?? "" } : {}),
      ...(data.phone !== undefined ? { phone: trimmedPhone ?? "" } : {}),
      ...(data.location !== undefined ? { location: trimmedLocation ?? "" } : {}),
      ...(data.bio !== undefined ? { bio: trimmedBio ?? "" } : {}),
      ...(data.timezone !== undefined ? { timezone: trimmedTimezone ?? "" } : {}),
    }));

    await loadAll();
  };

  const onUploadAvatar = async (file: File) => {
    const uid = user?.id;
    if (!uid) return { error: "No authenticated user" };

    // base44.integrations.Core is stubbed in this build, so UploadFile
    // is undefined. Surface that honestly instead of throwing
    // "UploadFile is not a function" (minified to "Ae is not a function"
    // in production).
    if (typeof UploadFile !== "function") {
      return {
        error:
          "Avatar upload is not available in this environment yet. The file storage integration ships with the Outbound Engine launch.",
      };
    }

    let result: { file_url?: string } | null = null;
    try {
      result = (await UploadFile({ file })) as { file_url?: string } | null;
    } catch (e: any) {
      return { error: e?.message || "Avatar upload failed" };
    }
    if (!result?.file_url) {
      return { error: "Avatar upload failed" };
    }

    const avatarUrl = result.file_url;

    // avatar_url lives on user_profiles (not profiles) per the actual
    // schema. profiles only has id/full_name/company_name/organization_name.
    const { error: avatarSaveError } = await supabase
      .from("user_profiles")
      .upsert({ user_id: uid, avatar_url: avatarUrl }, { onConflict: "user_id" });
    if (avatarSaveError) {
      return { error: avatarSaveError.message || "Failed saving avatar" };
    }

    await updateProfile({ avatar_url: avatarUrl });
    setProfile((prev) => ({ ...prev, avatar_url: avatarUrl }));
  };


  const onSaveOrgProfile = async (data: Record<string, unknown>) => {
    if (!orgId) throw new Error("No organization found for this user");

    const updates: JsonMap = { id: orgId };
    if (data.company !== undefined) updates.name = String(data.company || "").trim() || null;
    if (data.tagline !== undefined) updates.tagline = String(data.tagline || "").trim() || null;
    if (data.website !== undefined) updates.website = String(data.website || "").trim() || null;
    if (data.logo_url !== undefined) updates.logo_url = data.logo_url || null;
    if (data.industry !== undefined) updates.industry = data.industry || null;
    if (data.size !== undefined) updates.size = data.size || null;
    if (data.supportEmail !== undefined) {
      updates.support_email = String(data.supportEmail || "").trim() || null;
    }
    if (data.address !== undefined) {
      updates.address = String(data.address || "").trim() || null;
    }
    if (data.timezone !== undefined) {
      updates.timezone = String(data.timezone || "").trim() || null;
    }

    const { error } = await supabase
      .from("organizations")
      .upsert(updates, { onConflict: "id" });
    requireNoError(error, "Failed saving organization profile");

    setOrgProfile((prev) => ({
      ...prev,
      ...updates,
      company: updates.name ?? prev.company ?? "",
      supportEmail: updates.support_email ?? prev.supportEmail ?? "",
    }));

    await loadAll();
  };

  const onSaveEmailSignature = async (
    signature: string
  ): Promise<{ error?: string }> => {
    const uid = user?.id;
    if (!uid) throw new Error("No authenticated user");

    const { data: existing, error: existingError } = await supabase
      .from("user_preferences")
      .select("preferences")
      .eq("user_id", uid)
      .maybeSingle();
    requireNoError(existingError, "Failed loading existing preferences");

    const { error } = await supabase
      .from("user_preferences")
      .upsert(
        {
          user_id: uid,
          email_signature: signature,
          preferences: existing?.preferences ?? preferences?.preferences ?? {},
        },
        { onConflict: "user_id" }
      );
    requireNoError(error, "Failed saving email signature");

    setPreferences((prev) => ({ ...prev, email_signature: signature }));
    return {};
  };

  const onUploadLogo = async (file: File) => {
    if (!orgId) return { error: "No organization found for this user" };

    if (typeof UploadFile !== "function") {
      return {
        error:
          "Logo upload is not available in this environment yet. The file storage integration ships with the Outbound Engine launch.",
      };
    }

    let result: { file_url?: string } | null = null;
    try {
      result = (await UploadFile({ file })) as { file_url?: string } | null;
    } catch (e: any) {
      return { error: e?.message || "Logo upload failed" };
    }
    if (!result?.file_url) return { error: "Logo upload failed" };

    const { error } = await supabase
      .from("organizations")
      .update({ logo_url: result.file_url })
      .eq("id", orgId);
    if (error) return { error: error.message || "Failed saving logo" };

    setOrgProfile((prev) => ({ ...prev, logo_url: result?.file_url }));
  };

  const onSavePreferences = async (section: string, data: Record<string, unknown>) => {
    const uid = user?.id;
    if (!uid) throw new Error("No authenticated user");

    const { data: existing, error: existingError } = await supabase
      .from("user_preferences")
      .select("preferences, email_signature")
      .eq("user_id", uid)
      .maybeSingle();
    requireNoError(existingError, "Failed loading existing preferences");

    const merged = {
      ...(existing?.preferences ?? {}),
      [section]: data,
    };

    const payload: JsonMap = {
      user_id: uid,
      preferences: merged,
    };

    if (existing?.email_signature !== undefined) {
      payload.email_signature = existing.email_signature;
    } else if (preferences?.email_signature !== undefined) {
      payload.email_signature = preferences.email_signature;
    }

    const { error } = await supabase
      .from("user_preferences")
      .upsert(payload, { onConflict: "user_id" });
    requireNoError(error, "Failed saving preferences");

    setPreferences((prev) => ({
      ...prev,
      preferences: merged,
    }));
  };

  // Account sharing (organizations.saved_sharing_enabled) — owner/admin
  // control in Settings → Workspace. ON: org members see each other's saved
  // companies (shared Command Center rows, org-scoped SAVED badges, collision
  // cards). OFF: saves are private per member. RLS on organizations already
  // restricts this UPDATE to org owners/admins.
  const onToggleSavedSharing = async (enabled: boolean) => {
    if (!orgId) return { error: "No organization found for this user" };
    const { error } = await supabase
      .from("organizations")
      .update({ saved_sharing_enabled: enabled })
      .eq("id", orgId);
    if (error) {
      return { error: error.message || "Failed updating account sharing" };
    }
    setOrgProfile((prev) => ({ ...prev, saved_sharing_enabled: enabled }));
  };

  const onInviteMember = async (email: string, role: string, title?: string) => {
    if (!orgId) return { error: "No organization found for this user" };

    // Seat capacity check — counts only confirmed members, not pending
    // invites (per spec: "Seat count is based on actual users that have
    // confirmed their account with the invitation link"). Enterprise
    // plans have NULL included_seats and skip this check.
    const ownerSubPlan = subscription?.plan_code || profile?.plan || "free_trial";
    const planRow = plans.find((p: any) => p?.code === ownerSubPlan);
    const includedSeats: number | null =
      typeof planRow?.included_seats === "number" ? planRow.included_seats : null;
    const confirmedSeats = orgMembers.length;
    if (includedSeats !== null && confirmedSeats >= includedSeats) {
      return {
        error: `Seat limit reached (${confirmedSeats}/${includedSeats}) on the ${ownerSubPlan} plan. Upgrade or remove a member before inviting another.`,
      };
    }

    // Invite creation + email are handled atomically server-side by
    // send-org-invite: it creates the org_invites row with the service-role
    // client (bypassing the INSERT RLS that silently blocked the old
    // browser-side insert whenever the inviter's org_members.status drifted off
    // 'active'), after verifying the caller is an org admin, then emails it.
    let inviteError: string | null = null;
    try {
      const { data: sendResult, error: sendError } = await supabase.functions.invoke(
        "send-org-invite",
        { body: { org_id: orgId, email: email.trim().toLowerCase(), role, title: (title || "").trim() || undefined } },
      );
      if (sendError) {
        inviteError = sendError.message || "Failed to send invite";
      } else if (sendResult && (sendResult as any).error) {
        inviteError = String((sendResult as any).error);
      }
    } catch (e: any) {
      inviteError = e?.message || "Failed to reach invite service";
    }

    await loadAll();

    if (inviteError) {
      return { error: inviteError };
    }
  };

  const onRevokeMember = async (memberId: string) => {
    const { error } = await supabase.from("org_members").delete().eq("id", memberId);
    requireNoError(error, "Failed revoking member");
    setOrgMembers((prev) => prev.filter((m) => m.id !== memberId));
  };

  const onUpdateMemberRole = async (memberId: string, role: string) => {
    const { error } = await supabase
      .from("org_members")
      .update({ role })
      .eq("id", memberId);
    requireNoError(error, "Failed updating member role");

    setOrgMembers((prev) =>
      prev.map((m) => (m.id === memberId ? { ...m, role } : m))
    );
  };

  const onRevokeInvite = async (inviteId: string) => {
    const { error } = await supabase.from("org_invites").delete().eq("id", inviteId);
    requireNoError(error, "Failed revoking invite");
    setOrgInvites((prev) => prev.filter((i) => i.id !== inviteId));
  };

  const onGenerateApiKey = async (keyName: string) => {
    const uid = user?.id;
    if (!uid) throw new Error("No authenticated user");

    const randomBytes = new Uint8Array(32);
    crypto.getRandomValues(randomBytes);
    const hexKey = Array.from(randomBytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const fullKey = `lit_${hexKey}`;
    const keyPrefix = fullKey.slice(0, 12);

    const encoder = new TextEncoder();
    const keyBuffer = encoder.encode(fullKey);
    const hashBuffer = await crypto.subtle.digest("SHA-256", keyBuffer);
    const keyHash = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    const { data, error } = await supabase
      .from("api_keys")
      .insert({
        user_id: uid,
        key_name: keyName.trim(),
        key_prefix: keyPrefix,
        key_hash: keyHash,
      })
      .select("id")
      .single();
    requireNoError(error, "Failed generating API key");

    if (data?.id) {
      setApiKeys((prev) => [
        {
          id: data.id,
          key_name: keyName.trim(),
          key_prefix: keyPrefix,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
        ...prev,
      ]);
    }

    return fullKey;
  };

  const onRevokeApiKey = async (keyId: string) => {
    const { error } = await supabase.from("api_keys").delete().eq("id", keyId);
    requireNoError(error, "Failed revoking API key");
    setApiKeys((prev) => prev.filter((k) => k.id !== keyId));
  };

  const onDisconnectIntegration = async (integrationId: string) => {
    const { error } = await supabase
      .from("integrations")
      .delete()
      .eq("id", integrationId);
    requireNoError(error, "Failed disconnecting integration");
    setIntegrations((prev) => prev.filter((i) => i.id !== integrationId));
  };

  const profileTimezone =
    (preferences as any)?.preferences?.profile_preferences?.timezone || "";

  const profileWithStats = {
    ...profile,
    timezone: profileTimezone,
    planStatus: subscription?.status,
    emailVerified: Boolean((user as any)?.email_confirmed_at),
  };

  const joinedIso =
    currentMembership?.joined_at ||
    (user as any)?.created_at ||
    user?.user_metadata?.created_at;
  const joinedLabel = joinedIso
    ? new Date(joinedIso).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : undefined;

  const workspaceName =
    orgProfile?.company ||
    (orgProfile as any)?.name ||
    "LIT · Logistics Intelligence";
  const workspacePlanLabel = profile?.plan
    ? String(profile.plan)
        .replace(/_/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase()) + " Plan"
    : "Free Trial";
  const workspaceRoleLabel = currentOrgRole
    ? currentOrgRole.replace(/\b\w/g, (c) => c.toUpperCase())
    : undefined;

  return (
    <div className="min-h-full bg-slate-100 p-4 md:p-6 xl:p-8">
      <div className="mx-auto max-w-[1200px]">
        <SettingsLayout
          profile={profileWithStats}
          orgProfile={orgProfile}
          preferences={preferences}
          subscription={subscription ?? undefined}
          plans={plans}
          members={orgMembers}
          invites={orgInvites}
          apiKeys={apiKeys}
          auditLog={auditLog}
          tokenUsage={tokenUsage}
          integrations={integrations}
          workspace={{
            name: workspaceName,
            planLabel: workspacePlanLabel,
            roleLabel: workspaceRoleLabel,
            joinedLabel,
          }}
          isAdmin={isAdmin}
          isPlatformAdmin={platformAdminFlag}
          canAccess={canAccess}
          isPartner={isPartner}
          orgId={orgId}
          authProvider={
            (user?.app_metadata as Record<string, any> | undefined)?.provider ||
            (user?.user_metadata as Record<string, any> | undefined)?.provider ||
            null
          }
          onSaveProfile={onSaveProfile}
          onUploadAvatar={onUploadAvatar}
          onSaveOrgProfile={onSaveOrgProfile}
          onSaveEmailSignature={onSaveEmailSignature}
          onUploadLogo={onUploadLogo}
          onSavePreferences={onSavePreferences}
          onInviteMember={onInviteMember}
          sharingEnabled={orgProfile?.saved_sharing_enabled !== false}
          onToggleSharing={orgId ? onToggleSavedSharing : undefined}
          onRevokeMember={onRevokeMember}
          onUpdateMemberRole={onUpdateMemberRole}
          onRevokeInvite={onRevokeInvite}
          onGenerateApiKey={onGenerateApiKey}
          onRevokeApiKey={onRevokeApiKey}
          onDisconnectIntegration={onDisconnectIntegration}
        />
      </div>
    </div>
  );
}
