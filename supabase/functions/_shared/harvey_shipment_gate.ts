/**
 * Server-authoritative Harvey shipment access.
 * Deliberately fails closed until BOTH the plan entitlement and rollout flag
 * exist. Do not use search_access or user-controlled JWT metadata as a shortcut.
 */
export const HARVEY_SHIPMENT_FEATURE = "harvey_shipment_evidence_v1";
export type HarveyShipmentGate = {
  activeOrg: boolean; entitled: boolean; featureEnabled: boolean;
};
const DENIED: HarveyShipmentGate = {activeOrg:false,entitled:false,featureEnabled:false};

export async function resolveHarveyShipmentGate(
  admin: any,userId: string,orgId: string,
  policy:{feature:string;flag:string}={feature:HARVEY_SHIPMENT_FEATURE,flag:HARVEY_SHIPMENT_FEATURE},
): Promise<HarveyShipmentGate> {
  if (!userId || !orgId) return {...DENIED};
  try {
    const membership = await admin.from("org_members")
      .select("org_id").eq("org_id",orgId).eq("user_id",userId)
      .eq("status","active").maybeSingle();
    if (membership.error || !membership.data) return {...DENIED};
    // Billing can be keyed to a legacy user subscription or an organization.
    // Only a verified active org member can use the org's subscription.
    const userSub = await admin.from("subscriptions")
      .select("status,organization_id,expires_at,trial_ends_at")
      .eq("user_id",userId).maybeSingle();
    if (userSub.error) return {...DENIED};
    const isCurrent = (sub:any) => {
      if (!sub) return false;
      const status = String(sub.status ?? "").toLowerCase();
      if (status !== "active" && status !== "trialing") return false;
      if (sub.organization_id && sub.organization_id !== orgId) return false;
      const now = Date.now();
      const expires = sub.expires_at ? Date.parse(sub.expires_at) : null;
      if (expires !== null && (!Number.isFinite(expires) || expires <= now)) return false;
      if (status === "trialing" && !sub.trial_ends_at) return false;
      const trialEnd = status === "trialing" ? Date.parse(sub.trial_ends_at) : null;
      if (trialEnd !== null && (!Number.isFinite(trialEnd) || trialEnd <= now)) return false;
      return true;
    };
    let billingActive = isCurrent(userSub.data);
    if (!billingActive) {
      // Team seats: only match subscriptions explicitly scoped to THIS org.
      // Never allow an arbitrary user's subscription to authorize another org.
      const orgSubs = await admin.from("subscriptions")
        .select("status,organization_id,expires_at,trial_ends_at")
        .eq("organization_id",orgId).in("status",["active","trialing"]).limit(10);
      if (orgSubs.error || !Array.isArray(orgSubs.data)) return {...DENIED};
      billingActive = orgSubs.data.some(isCurrent);
    }
    if (!billingActive) return {...DENIED};
    const [ent,flag] = await Promise.all([
      admin.rpc("get_entitlements",{p_org_id:orgId,p_user_id:userId}),
      admin.from("lit_feature_flags").select("global_kill,rollout")
        .eq("key",policy.flag).maybeSingle(),
    ]);
    if (ent.error || flag.error) return {...DENIED};
    const features = ent.data && typeof ent.data === "object"
      ? (ent.data as Record<string,unknown>).features : null;
    const entitled = Boolean(features && typeof features === "object" &&
      (features as Record<string,unknown>)[policy.feature] === true);
    // Explicit 100% rollout required until per-org canary and rate controls land.
    const featureEnabled = flag.data?.global_kill === false &&
      Number(flag.data?.rollout) === 100;
    return {activeOrg:true,entitled,featureEnabled};
  } catch {return {...DENIED};}
}
