import { loadPortOptions, searchPortProspects } from "../_shared/port_prospecting.ts";
import { bolPage, bolPageResponse } from "../_shared/bol_pagination.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {
  buildParsedSummary,
  fetchAndUpsertSnapshot,
  type MeterCtx,
} from "../_shared/importyeti_fetch.ts";
import { rematerializeCompanyBols } from "../_shared/materialize_bols.ts";
import { isUserAdmin } from "../_shared/auth.ts";
import {
  isProviderEnabled,
  recordProviderUsage,
  updateProviderBalance,
} from "../_shared/provider_ledger.ts";
import {
  PROVIDER_FLAGS,
  PROVIDER_OPERATIONS,
  PROVIDERS,
  TRIGGER_TYPES,
} from "../_shared/provider_operations.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SNAPSHOT_TABLE = "lit_importyeti_company_snapshot";
const INDEX_TABLE = "lit_company_index";
const SNAPSHOT_TTL_DAYS = 30;

// Per-tier daily refresh caps for the Pulse Explorer "Refresh from
// ImportYeti" action. Distinct from the company_profile_view quota
// (which gates the Command Center profile fetch). See plan §11
// open item — values may be tuned post-rollout based on telemetry.
// NOTE: cap values are tunable, but changing them is an owner PRICING
// decision — do not adjust in code without explicit owner sign-off.
const PULSE_REFRESH_DAILY_CAP: Record<string, number> = {
  free_trial: 5,
  starter: 25,
  growth: 50,
  scale: 200,
  enterprise: 1000,
};

// 24-hour TTL for Pulse Explorer cache gate. Faster than the
// 30-day SNAPSHOT_TTL_DAYS used by the Command Center because the
// Explorer use case is "did this account's freshness chip move?".
const PULSE_REFRESH_CACHE_TTL_HOURS = 24;

// TTLs for lit_importyeti_cache response caching (search lists + /bols).
// IY BOL data updates on roughly a weekly cadence, so 7 days keeps repeat
// queries free without serving meaningfully stale rows.
const SEARCH_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BOLS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Negative cache for company slugs that 404 upstream. ImportYeti bills the
// request even when the company doesn't exist — and Explorer/directory rows
// often carry a slug GUESSED from the company name, so the same bad slug
// gets retried on every page open. 7 days: a name-derived slug that's wrong
// today will still be wrong next week.
const PROFILE_404_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async function hasFreshProfile404(supabase: any, slug: string): Promise<boolean> {
  try {
    const { data } = await supabase
      .from("lit_importyeti_cache")
      .select("expires_at")
      .eq("cache_key", `profile404:${slug}`)
      .maybeSingle();
    return Boolean(
      data?.expires_at && new Date(data.expires_at).getTime() > Date.now(),
    );
  } catch {
    return false;
  }
}

async function writeProfile404(supabase: any, slug: string): Promise<void> {
  try {
    await supabase.from("lit_importyeti_cache").upsert(
      {
        cache_key: `profile404:${slug}`,
        endpoint: "company/profile",
        params_hash: `profile404:${slug}`,
        request_params: { company_id: slug },
        response_data: { ok: false, code: "COMPANY_NOT_FOUND" },
        status_code: 404,
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + PROFILE_404_TTL_MS).toISOString(),
      },
      { onConflict: "cache_key" },
    );
  } catch (err: any) {
    console.warn("profile404 cache write failed:", err?.message || err);
  }
}

type KeySource =
  | "IYApiKey"
  | "IY_DMA_API_KEY"
  | "IY_API_KEY"
  | "IMPORTYETI_API_KEY";

type EnvConfig = {
  apiKey: string;
  apiKeySource: KeySource | null;
  searchUrl: string;
  dmaBaseUrl: string;
  warnings: string[];
  isValid: boolean;
};

type SnapshotRecord = {
  company_id: string;
  raw_payload: any;
  parsed_summary: any;
  updated_at: string;
};

type MonthlyPoint = {
  month: string;
  fclShipments: number;
  lclShipments: number;
  shipments?: number;
  teu?: number;
  weight?: number;
};

type TopRoute = {
  route: string;
  shipments: number;
  teu: number | null;
  fclShipments: number | null;
  lclShipments: number | null;
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

function normalizeCompanyKeyToSlug(input: string): string {
  if (!input) return "";
  const trimmed = input.trim();
  const stripped = trimmed.startsWith("company/")
    ? trimmed.slice("company/".length)
    : trimmed;
  const lowercased = stripped.toLowerCase();
  const replaced = lowercased.replace(/[\s_.]+/g, "-");
  const cleaned = replaced.replace(/[^a-z0-9-]/g, "");
  const collapsed = cleaned.replace(/-{2,}/g, "-");
  const trimmedEdges = collapsed.replace(/^-+|-+$/g, "");
  return trimmedEdges || "unknown";
}

function normalizeCompanyKey(key: string): string {
  if (!key) return "";
  return normalizeCompanyKeyToSlug(key);
}

function normalizeString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

function normalizeNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const cleaned = value.replace(/,/g, "").trim();
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function todayUtcMidnight(): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

function isPastOrToday(d: Date | null | undefined): boolean {
  if (!d || Number.isNaN(d.getTime())) return false;
  return d.getTime() <= todayUtcMidnight().getTime();
}

function parseImportYetiDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const trimmed = value.trim();

  const slashDate = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (slashDate) {
    const [, first, second, year] = slashDate;
    const a = Number(first);
    const b = Number(second);
    const y = Number(year);

    const mmddValid = a >= 1 && a <= 12 && b >= 1 && b <= 31;
    const ddmmValid = b >= 1 && b <= 12 && a >= 1 && a <= 31;

    const mmddCand = mmddValid ? new Date(Date.UTC(y, a - 1, b)) : null;
    const ddmmCand = ddmmValid ? new Date(Date.UTC(y, b - 1, a)) : null;

    const validMmdd = mmddCand && !Number.isNaN(mmddCand.getTime()) ? mmddCand : null;
    const validDdmm = ddmmCand && !Number.isNaN(ddmmCand.getTime()) ? ddmmCand : null;

    if (!validMmdd && !validDdmm) return null;
    if (validMmdd && !validDdmm) return validMmdd;
    if (!validMmdd && validDdmm) return validDdmm;

    // Both interpretations are valid calendar dates.
    // Prefer the one that is past-or-today; if both are past or both are
    // future, prefer DD/MM/YYYY — that's the format ImportYeti's payload
    // uses (verified against `date_range.end_date` matching real shipment
    // dates and against multi-year `time_series` keys collapsing into
    // YYYY-01 buckets when MM/DD was used). Fixes the bug where every
    // monthly bucket Feb–Dec landed in January because the day prefix is
    // always `01` for time_series keys.
    const mmddPast = isPastOrToday(validMmdd);
    const ddmmPast = isPastOrToday(validDdmm);

    if (mmddPast && !ddmmPast) return validMmdd;
    if (ddmmPast && !mmddPast) return validDdmm;
    return validDdmm;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseImportYetiDateNoFuture(value: unknown): Date | null {
  const parsed = parseImportYetiDate(value);
  if (!parsed) return null;
  return isPastOrToday(parsed) ? parsed : null;
}

function normalizeDateForPg(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = parseImportYetiDateNoFuture(value);
  return parsed ? parsed.toISOString().slice(0, 10) : null;
}

// formatMonthKey, estimateBolTeu, estimateBolSpendUsd, buildRouteLabel
// moved into supabase/functions/_shared/importyeti_fetch.ts — they're now
// only needed by the snapshot-build path, which lives in the shared module.

function inferProfileTitle(snapshot: any, raw: any, companySlug: string): string {
  return (
    normalizeString(snapshot?.company_name) ??
    normalizeString(snapshot?.title) ??
    normalizeString(raw?.title) ??
    normalizeString(raw?.name) ??
    normalizeString(raw?.company_name) ??
    normalizeString(raw?.company_basename) ??
    companySlug
  );
}

function inferProfileWebsite(snapshot: any, raw: any): string | null {
  return (
    normalizeString(snapshot?.website) ??
    normalizeString(raw?.website) ??
    normalizeString(raw?.company_website) ??
    null
  );
}

function inferProfileDomain(snapshot: any, raw: any): string | null {
  const website = inferProfileWebsite(snapshot, raw);
  if (!website) return null;
  try {
    const parsed = new URL(
      website.startsWith("http") ? website : `https://${website}`,
    );
    return parsed.hostname.replace(/^www\./i, "");
  } catch {
    return normalizeString(website);
  }
}

function buildEnvConfig(): EnvConfig {
  const warnings: string[] = [];

  const candidates: Array<{ name: KeySource; value: string | undefined }> = [
    { name: "IYApiKey", value: Deno.env.get("IYApiKey")?.trim() },
    { name: "IY_DMA_API_KEY", value: Deno.env.get("IY_DMA_API_KEY")?.trim() },
    { name: "IY_API_KEY", value: Deno.env.get("IY_API_KEY")?.trim() },
    { name: "IMPORTYETI_API_KEY", value: Deno.env.get("IMPORTYETI_API_KEY")?.trim() },
  ];

  let apiKey = "";
  let apiKeySource: KeySource | null = null;

  for (const candidate of candidates) {
    if (candidate.value) {
      apiKey = candidate.value;
      apiKeySource = candidate.name;
      break;
    }
  }

  let dmaBaseUrl =
    Deno.env.get("IY_DMA_BASE_URL")?.trim() ||
    "https://data.importyeti.com/v1.0";

  const originalBase = dmaBaseUrl;
  dmaBaseUrl = dmaBaseUrl
    .replace(/\/company\/searches\/?$/, "")
    .replace(/\/searches\/?$/, "");

  if (originalBase !== dmaBaseUrl) {
    warnings.push(
      `[Env] Corrected IY_DMA_BASE_URL from "${originalBase}" to "${dmaBaseUrl}"`,
    );
  }

  const searchUrl =
    Deno.env.get("IY_DMA_SEARCH_URL")?.trim() ||
    `${dmaBaseUrl}/company/search`;

  return {
    apiKey,
    apiKeySource,
    searchUrl,
    dmaBaseUrl,
    warnings,
    isValid: Boolean(apiKey),
  };
}

async function fetchImportYetiJson(url: string, apiKey: string) {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      IYApiKey: apiKey,
      Accept: "application/json",
    },
  });

  const text = await response.text();

  if (!response.ok) {
    throw new Error(`ImportYeti API error ${response.status}: ${text}`);
  }

  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

// Pull the ImportYeti account balance from a response payload. IY reports it in
// the JSON body (creditsRemaining / credits_remaining / meta.creditsRemaining —
// mirrors iy-powerquery-sync's fetchPage). Returns null when absent. Used by the
// direct-fetch upstream paths (search, bols) that bypass fetchAndUpsertSnapshot.
function extractCreditsRemainingFromPayload(payload: any): number | null {
  const v =
    normalizeNumber(payload?.creditsRemaining) ??
    normalizeNumber(payload?.credits_remaining) ??
    normalizeNumber(payload?.meta?.creditsRemaining) ??
    normalizeNumber(payload?.meta?.credits_remaining) ??
    normalizeNumber(payload?.data?.creditsRemaining) ??
    normalizeNumber(payload?.data?.credits_remaining);
  return v == null ? null : v;
}

function normalizeSearchResults(rawPayload: any): any[] {
  if (Array.isArray(rawPayload?.results)) return rawPayload.results;
  if (Array.isArray(rawPayload?.data)) return rawPayload.data;
  if (Array.isArray(rawPayload?.rows)) return rawPayload.rows;
  if (Array.isArray(rawPayload?.companies)) return rawPayload.companies;
  if (Array.isArray(rawPayload?.items)) return rawPayload.items;
  if (Array.isArray(rawPayload)) return rawPayload;
  return [];
}

function normalizeSearchHit(result: any) {
  const rawCompanyId = normalizeString(result?.company_id);
  const rawKey = normalizeString(result?.key);
  const title =
    normalizeString(result?.title) ??
    normalizeString(result?.name) ??
    normalizeString(result?.company_name) ??
    "Unknown Company";

  const normalizedCompanyId = rawCompanyId
    ? normalizeCompanyKey(rawCompanyId)
    : normalizeCompanyKey(title);

  let key = rawKey;
  if (!key && rawCompanyId) {
    key = rawCompanyId.startsWith("company/")
      ? rawCompanyId
      : `company/${normalizeCompanyKey(rawCompanyId)}`;
  }
  if (!key) {
    key = `company/${normalizedCompanyId}`;
  }

  const address =
    normalizeString(result?.address) ??
    normalizeString(result?.address_plain) ??
    normalizeString(result?.city) ??
    "";

  const countryCode =
    normalizeString(result?.countryCode) ??
    normalizeString(result?.country_code) ??
    normalizeString(result?.country) ??
    "US";

  return {
    key,
    title,
    name: title,
    company_name: title,
    company_id: normalizedCompanyId,
    address,
    city: normalizeString(result?.city) ?? null,
    state: normalizeString(result?.state) ?? null,
    country: normalizeString(result?.country) ?? "United States",
    countryCode,
    website: normalizeString(result?.website) ?? normalizeString(result?.company_website) ?? null,
    domain: normalizeString(result?.domain) ?? null,
    totalShipments:
      normalizeNumber(result?.totalShipments) ??
      normalizeNumber(result?.total_shipments) ??
      normalizeNumber(result?.shipments_12m) ??
      0,
    totalTEU:
      normalizeNumber(result?.totalTEU) ??
      normalizeNumber(result?.total_teu) ??
      normalizeNumber(result?.latest_year_teu) ??
      null,
    mostRecentShipment:
      normalizeString(result?.mostRecentShipment) ??
      normalizeString(result?.last_shipment_date) ??
      normalizeString(result?.lastShipmentDate) ??
      null,
    latest_year: normalizeNumber(result?.latest_year),
    latest_year_shipments: normalizeNumber(result?.latest_year_shipments),
    latest_year_teu: normalizeNumber(result?.latest_year_teu),
    top_container_length: normalizeString(result?.top_container_length),
    top_container_count: normalizeNumber(result?.top_container_count),
    fcl_shipments_perc: normalizeNumber(result?.fcl_shipments_perc),
    lcl_shipments_perc: normalizeNumber(result?.lcl_shipments_perc),
    topSuppliers: Array.isArray(result?.topSuppliers)
      ? result.topSuppliers
      : Array.isArray(result?.top_suppliers)
        ? result.top_suppliers
        : [],
  };
}

function mapLocalIndexRow(row: any) {
  const companyId = normalizeCompanyKey(
    row?.company_id || row?.source_company_key || row?.company_name || "unknown",
  );

  return {
    key: `company/${companyId}`,
    title: row?.company_name || row?.name || companyId,
    name: row?.company_name || row?.name || companyId,
    company_name: row?.company_name || row?.name || companyId,
    company_id: companyId,
    address: row?.city || row?.address || "",
    city: row?.city || null,
    state: row?.state || null,
    country: row?.country || "United States",
    countryCode: row?.country_code || row?.country || "US",
    website: row?.website || null,
    domain: row?.domain || null,
    totalShipments:
      normalizeNumber(row?.total_shipments) ??
      normalizeNumber(row?.shipments_12m) ??
      0,
    totalTEU:
      normalizeNumber(row?.total_teu) ??
      normalizeNumber(row?.teu_12m) ??
      null,
    mostRecentShipment:
      normalizeString(row?.last_shipment_date) ??
      normalizeString(row?.most_recent_shipment_date) ??
      null,
    latest_year: normalizeNumber(row?.latest_year),
    latest_year_shipments: normalizeNumber(row?.latest_year_shipments),
    latest_year_teu: normalizeNumber(row?.latest_year_teu),
    top_container_length: normalizeString(row?.top_container_length),
    top_container_count: normalizeNumber(row?.top_container_count),
    fcl_shipments_perc: normalizeNumber(row?.fcl_shipments_perc),
    lcl_shipments_perc: normalizeNumber(row?.lcl_shipments_perc),
    topSuppliers: Array.isArray(row?.top_suppliers) ? row.top_suppliers : [],
  };
}

async function safeMaybeSingleSnapshot(
  supabase: any,
  companySlug: string,
): Promise<{ data: SnapshotRecord | null; errorMessage: string | null }> {
  try {
    const result = await supabase
      .from(SNAPSHOT_TABLE)
      .select("*")
      .eq("company_id", companySlug)
      .maybeSingle();

    const data = result?.data ?? null;
    const errorMessage = result?.error?.message ?? null;

    return { data, errorMessage };
  } catch (error: any) {
    return {
      data: null,
      errorMessage: error?.message || "Snapshot lookup failed",
    };
  }
}

async function safeUpsertIndex(
  supabase: any,
  payload: Record<string, unknown>,
): Promise<string | null> {
  try {
    const result = await supabase.from(INDEX_TABLE).upsert(payload);
    return result?.error?.message ?? null;
  } catch (error: any) {
    return error?.message || "Index upsert failed";
  }
}

async function getCachedSnapshot(supabase: any, companySlug: string) {
  const result = await safeMaybeSingleSnapshot(supabase, companySlug);

  if (result.errorMessage) {
    console.error("❌ Snapshot fetch error:", result.errorMessage);
  }

  if (!result.data) return null;

  const ageDays =
    (Date.now() - new Date(result.data.updated_at).getTime()) /
    (1000 * 60 * 60 * 24);

  return {
    data: result.data,
    ageDays,
  };
}

async function loadPlanTier(
  supabase: any,
  userId: string,
): Promise<string> {
  try {
    const { data } = await supabase
      .from("subscriptions")
      .select("plan_tier")
      .eq("user_id", userId)
      .maybeSingle();
    const tier = (data as any)?.plan_tier;
    return typeof tier === "string" && tier ? tier : "free_trial";
  } catch {
    return "free_trial";
  }
}

async function getPulseCachedSnapshotIfFresh(
  supabase: any,
  companySlug: string,
): Promise<SnapshotRecord | null> {
  const { data } = await safeMaybeSingleSnapshot(supabase, companySlug);
  if (!data?.updated_at) return null;
  const ageHours =
    (Date.now() - new Date(data.updated_at).getTime()) / (1000 * 60 * 60);
  return ageHours < PULSE_REFRESH_CACHE_TTL_HOURS ? data : null;
}

async function checkAndIncrementPulseQuota(
  supabase: any,
  userId: string,
  planTier: string,
): Promise<{ ok: true } | { ok: false; cap: number; used: number }> {
  const cap = PULSE_REFRESH_DAILY_CAP[planTier] ?? PULSE_REFRESH_DAILY_CAP.free_trial;
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD UTC
  const { data: row } = await supabase
    .from("lit_user_importyeti_quota")
    .select("calls_count")
    .eq("user_id", userId)
    .eq("day", today)
    .maybeSingle();
  const used = (row as any)?.calls_count ?? 0;
  if (used >= cap) return { ok: false, cap, used };
  // Atomic-ish upsert: increment by 1. Service role bypasses RLS.
  await supabase
    .from("lit_user_importyeti_quota")
    .upsert(
      { user_id: userId, day: today, calls_count: used + 1 },
      { onConflict: "user_id,day" },
    );
  return { ok: true };
}

/**
 * Structured response for the "ImportYeti account is out of credits" state
 * (upstream 403 body: {"message":"Not enough credits"}). Returned as 402 —
 * NOT 5xx — so the frontend can show an honest "refresh paused — provider
 * credits exhausted" banner instead of the generic "temporarily
 * unavailable, try again in a few minutes" (which is a lie: retrying
 * cannot succeed until credits are topped up).
 */
function providerCreditsResponse(): Response {
  return jsonResponse(
    {
      ok: false,
      error: "provider_credits_exhausted",
      code: "PROVIDER_CREDITS_EXHAUSTED",
      message:
        "Data refresh is paused — the shipment-data provider's credits are exhausted. Existing intelligence stays available; refresh resumes once credits are topped up.",
    },
    402,
  );
}

function isProviderCreditsError(error: any): boolean {
  return (
    error?.code === "PROVIDER_CREDITS_EXHAUSTED" ||
    /importyeti_credits_exhausted|not enough credits/i.test(
      String(error?.message || ""),
    )
  );
}

/** Thrown when the IMPORTYETI_ENABLED kill switch is off (fetch gated). */
function isProviderDisabledError(error: any): boolean {
  return error?.code === "PROVIDER_DISABLED";
}

/**
 * Honest "temporarily paused" response for when the ImportYeti kill switch is
 * off. 503 (not 5xx-generic) so the frontend shows a "data refresh is paused"
 * banner rather than "something broke". Retrying may succeed once re-enabled.
 */
function providerDisabledResponse(): Response {
  return jsonResponse(
    {
      ok: false,
      error: "provider_temporarily_paused",
      code: "PROVIDER_DISABLED",
      message:
        "Live shipment-data refresh is temporarily paused. Existing intelligence stays available; refresh resumes shortly.",
    },
    503,
  );
}

async function handlePulseRefreshAction(
  supabase: any,
  companyId: string,
  userId: string,
  requestId: string,
): Promise<Response> {
  console.log("⚡ PULSE REFRESH:", { requestId, companyId });

  const env = buildEnvConfig();
  if (!env.isValid) {
    return jsonResponse(
      { ok: false, error: "ImportYeti API key not configured", code: "IY_API_KEY_MISSING" },
      500,
    );
  }

  const slugInput = await resolveCompanyKeyToSlug(supabase, companyId);
  const normalizedCompanyKey = normalizeCompanyKey(slugInput);

  // 1. Cache-hit gate (24h).
  const cached = await getPulseCachedSnapshotIfFresh(supabase, normalizedCompanyKey);
  if (cached) {
    console.log("✅ Pulse refresh — cache hit", { requestId, companyId: normalizedCompanyKey });
    await recordProviderUsage(supabase, {
      provider: PROVIDERS.IMPORTYETI,
      operation: PROVIDER_OPERATIONS.COMPANY_REFRESH,
      status: "success",
      cache_hit: true,
      credits_consumed: 0,
      trigger_type: TRIGGER_TYPES.USER,
      source: "importyeti-proxy",
      user_id: userId,
      request_id: requestId,
      metadata: { company_slug: normalizedCompanyKey, action: "pulse_refresh" },
    });
    return jsonResponse({
      ok: true,
      source: "cache",
      from_cache: true,
      company_id: normalizedCompanyKey,
      last_refreshed_at: cached.updated_at,
      snapshot: cached.parsed_summary,
    });
  }

  // 1b. Known-bad slug — don't burn quota or IY spend on a company that
  // 404'd upstream within the TTL.
  if (await hasFreshProfile404(supabase, normalizedCompanyKey)) {
    return jsonResponse(
      { ok: false, error: "Company not found upstream", code: "COMPANY_NOT_FOUND", negative_cache: true },
      404,
    );
  }

  // 2. Per-user daily quota (Pulse Explorer specific).
  const planTier = await loadPlanTier(supabase, userId);
  const quota = await checkAndIncrementPulseQuota(supabase, userId, planTier);
  if (!quota.ok) {
    console.log("⛔ Pulse refresh — quota exceeded", { requestId, userId, planTier, cap: quota.cap });
    return jsonResponse(
      {
        ok: false,
        error: "quota_exceeded",
        code: "PULSE_REFRESH_QUOTA_EXCEEDED",
        cap: quota.cap,
        used: quota.used,
        plan_tier: planTier,
      },
      429,
    );
  }

  // 3. Upstream fetch + snapshot persist.
  try {
    const pulseRefreshMeterCtx: MeterCtx = {
      operation: PROVIDER_OPERATIONS.COMPANY_REFRESH,
      trigger_type: TRIGGER_TYPES.USER,
      source: "importyeti-proxy",
      user_id: userId,
      subscription_tier: planTier,
      request_id: requestId,
    };
    const fetchResult = await fetchAndUpsertSnapshot(
      supabase,
      normalizedCompanyKey,
      { IMPORTYETI_API_KEY: env.apiKey, IMPORTYETI_API_BASE: env.dmaBaseUrl },
      pulseRefreshMeterCtx,
    );
    if (fetchResult.httpStatus === 404 || !fetchResult.parsedSummary) {
      await writeProfile404(supabase, normalizedCompanyKey);
      return jsonResponse(
        { ok: false, error: "Company not found upstream", code: "COMPANY_NOT_FOUND" },
        404,
      );
    }
    console.log("✅ Pulse refresh — fresh upstream", { requestId, companyId: normalizedCompanyKey });
    return jsonResponse({
      ok: true,
      source: "fresh",
      from_cache: false,
      company_id: normalizedCompanyKey,
      last_refreshed_at: new Date().toISOString(),
      snapshot: fetchResult.parsedSummary,
    });
  } catch (error: any) {
    console.error("❌ Pulse refresh failed", { requestId, error: error?.message || error });
    if (isProviderDisabledError(error)) return providerDisabledResponse();
    if (isProviderCreditsError(error)) return providerCreditsResponse();
    return jsonResponse(
      { ok: false, error: error?.message || "Pulse refresh failed", code: "PULSE_REFRESH_FAILED" },
      500,
    );
  }
}

async function fetchCompanyBolsUpstream(
  companySlug: string,
  env: EnvConfig,
  limit = 250,
  offset = 0,
) {
  const cleanSlug = normalizeCompanyKey(companySlug);

  const url = new URL(`${env.dmaBaseUrl}/company/${cleanSlug}/bols`);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("offset", String(offset));

  const finalUrl = url.toString();
  console.log("  BOLS URL:", finalUrl);

  const payload = await fetchImportYetiJson(finalUrl, env.apiKey);
  const rows = Array.isArray(payload?.rows)
    ? payload.rows
    : Array.isArray(payload?.results)
      ? payload.results
      : Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload)
          ? payload
          : [];

  return {
    raw: payload,
    rows,
  };
}

// getLast12MonthKeys, parseTimeSeriesToMonthlyVolumes,
// applyRecentBolsFclLclSplits, buildTopRoutesFromRecentBols,
// pickTopSuppliers, buildSnapshotFromCompanyData all moved into
// supabase/functions/_shared/importyeti_fetch.ts (exported as
// buildParsedSummary). The reparseAll admin path below imports
// buildParsedSummary directly from the shared module.

// pickPhone stays here — buildCompanyProfileFromSnapshot (below) still
// needs it when shaping the user-facing companyProfile response from a
// cached raw payload.
function pickPhone(raw: any): string | null {
  let fallbackPhone: string | null = null;

  if (
    Array.isArray(raw?.other_addresses_contact_info) &&
    raw.other_addresses_contact_info.length > 0
  ) {
    fallbackPhone = normalizeString(
      raw.other_addresses_contact_info[0]?.contact_info_data?.phone_numbers?.[0],
    );
  }

  return (
    normalizeString(raw?.phone_number) ??
    normalizeString(raw?.company_main_phone_number) ??
    normalizeString(raw?.phone) ??
    normalizeString(raw?.phone_number_main) ??
    fallbackPhone ??
    null
  );
}

function buildCompanyProfileFromSnapshot(
  snapshot: any,
  rawPayload: any,
  companySlug: string,
) {
  const raw = rawPayload?.data || rawPayload || {};
  const monthlyVolumes = snapshot?.monthly_volumes || {};

  const timeSeries: MonthlyPoint[] = Object.entries(monthlyVolumes)
    .map(([month, value]: [string, any]) => ({
      month,
      fclShipments: normalizeNumber(value?.fcl) ?? 0,
      lclShipments: normalizeNumber(value?.lcl) ?? 0,
      shipments: normalizeNumber(value?.shipments) ?? 0,
      teu: normalizeNumber(value?.teu) ?? 0,
      weight: normalizeNumber(value?.weight) ?? 0,
    }))
    .sort((a, b) => a.month.localeCompare(b.month));

  const routeKpis = {
    shipmentsLast12m:
      normalizeNumber(snapshot?.route_kpis?.shipmentsLast12m) ??
      normalizeNumber(snapshot?.shipments_last_12m) ??
      normalizeNumber(snapshot?.total_shipments) ??
      0,
    teuLast12m:
      normalizeNumber(snapshot?.route_kpis?.teuLast12m) ??
      normalizeNumber(snapshot?.total_teu) ??
      0,
    estSpendUsd12m:
      normalizeNumber(snapshot?.route_kpis?.estSpendUsd12m) ??
      normalizeNumber(snapshot?.est_spend) ??
      0,
    topRouteLast12m:
      normalizeString(snapshot?.route_kpis?.topRouteLast12m) ??
      normalizeString(snapshot?.top_routes?.[0]?.route) ??
      null,
    mostRecentRoute:
      normalizeString(snapshot?.route_kpis?.mostRecentRoute) ??
      normalizeString(snapshot?.top_routes?.[0]?.route) ??
      null,
    sampleSize:
      normalizeNumber(snapshot?.route_kpis?.sampleSize) ??
      normalizeNumber(snapshot?.shipments_last_12m) ??
      0,
    topRoutesLast12m: Array.isArray(snapshot?.route_kpis?.topRoutesLast12m)
      ? snapshot.route_kpis.topRoutesLast12m
      : Array.isArray(snapshot?.top_routes)
        ? snapshot.top_routes
        : [],
  };

  const containers = {
    fclShipments12m: normalizeNumber(snapshot?.fcl_count) ?? 0,
    lclShipments12m: normalizeNumber(snapshot?.lcl_count) ?? 0,
  };

  const title = inferProfileTitle(snapshot, raw, companySlug);
  const website = inferProfileWebsite(snapshot, raw);
  const domain = inferProfileDomain(snapshot, raw);

  return {
    key: `company/${companySlug}`,
    companyId: `company/${companySlug}`,
    name: title,
    title,
    domain,
    website,
    phoneNumber:
      normalizeString(snapshot?.phone_number) ??
      pickPhone(raw),
    phone:
      normalizeString(snapshot?.phone_number) ??
      pickPhone(raw),
    address:
      normalizeString(snapshot?.address) ??
      normalizeString(raw?.address) ??
      normalizeString(raw?.address_plain) ??
      null,
    countryCode:
      normalizeString(snapshot?.country_code) ??
      normalizeString(raw?.country_code) ??
      normalizeString(raw?.country) ??
      null,
    country:
      normalizeString(snapshot?.country) ??
      normalizeString(raw?.country) ??
      null,
    lastShipmentDate:
      normalizeString(snapshot?.last_shipment_date) ??
      null,
    estSpendUsd12m:
      normalizeNumber(snapshot?.est_spend) ??
      0,
    totalShipments:
      normalizeNumber(snapshot?.shipments_last_12m) ??
      normalizeNumber(snapshot?.total_shipments) ??
      0,
    routeKpis,
    timeSeries,
    containers,
    topSuppliers: Array.isArray(snapshot?.top_suppliers)
      ? snapshot.top_suppliers
      : [],
    time_series: monthlyVolumes,
    containers_load: Array.isArray(snapshot?.containers_load)
      ? snapshot.containers_load
      : [],
    containers_detail: Array.isArray(snapshot?.containers)
      ? snapshot.containers
      : [],
    top_routes: Array.isArray(snapshot?.top_routes) ? snapshot.top_routes : [],
    most_recent_route: routeKpis.mostRecentRoute
      ? { route: routeKpis.mostRecentRoute }
      : null,
    suppliers_sample: Array.isArray(snapshot?.top_suppliers)
      ? snapshot.top_suppliers
      : [],
    notify_party_table: Array.isArray(snapshot?.notify_parties)
      ? snapshot.notify_parties
      : [],
    recent_bols: Array.isArray(snapshot?.recent_bols)
      ? snapshot.recent_bols
      : [],
    avg_teu_per_shipment: snapshot?.avg_teu_per_shipment ?? null,
    avg_teu_per_month: snapshot?.avg_teu_per_month ?? null,
    totalShippingCost:
      normalizeNumber(raw?.total_shipping_cost) ??
      normalizeNumber(snapshot?.est_spend) ??
      0,
    rawOverview: {
      totalShipmentsAllTime:
        normalizeNumber(raw?.total_shipments) ??
        normalizeNumber(snapshot?.total_shipments) ??
        0,
      carriersPerCountry: raw?.carriers_per_country ?? {},
      dateRange: raw?.date_range ?? null,
      alsoKnownNames: Array.isArray(raw?.also_known_names) ? raw.also_known_names : [],
      hsCodes: raw?.hs_codes ?? [],
    },
  };
}

// Resolve UUID → ImportYeti slug. Callers (e.g. the profile-page
// refresh button) pass `lit_companies.id` (a UUID), but ImportYeti's
// upstream API expects the slug like "eae-usa". Without this lookup
// the URL becomes `/v1.0/company/<uuid>` → 404 "Company not found
// upstream". The cron path is unaffected because the picker hands
// out source_company_key directly.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function resolveCompanyKeyToSlug(supabase: any, companyId: string): Promise<string> {
  if (!UUID_RE.test(companyId)) return companyId;
  try {
    const { data: row } = await supabase
      .from("lit_companies")
      .select("source_company_key")
      .eq("id", companyId)
      .maybeSingle();
    if (row?.source_company_key) {
      console.log("  Resolved UUID → slug:", companyId, "→", row.source_company_key);
      return row.source_company_key;
    }
    console.warn("  UUID lookup returned no source_company_key for", companyId);
  } catch (e) {
    console.warn("  UUID→slug lookup threw:", e instanceof Error ? e.message : String(e));
  }
  return companyId;
}

async function handleCompanyBolsAction(
  supabase: any,
  companyId: string,
  requestId: string,
  userId: string | null = null,
  orgId: string | null = null,
  pageInput: { limit?: unknown; offset?: unknown } = {},
) {
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("📋 COMPANY BOLS REQUEST:", { requestId, companyId });

  const { limit, offset } = bolPage(pageInput);
  const env = buildEnvConfig();
  if (!env.isValid) {
    return jsonResponse({ ok: false, error: "ImportYeti API key not configured", code: "IY_API_KEY_MISSING" }, 500);
  }

  const slugInput = await resolveCompanyKeyToSlug(supabase, companyId);
  const normalizedCompanyKey = normalizeCompanyKey(slugInput);
  console.log("  Normalized slug:", normalizedCompanyKey);

  // Ledger a BOLs cache hit (served without upstream spend).
  const recordBolsCacheHit = () =>
    recordProviderUsage(supabase, {
      provider: PROVIDERS.IMPORTYETI,
      operation: PROVIDER_OPERATIONS.SHIPMENT_HISTORY,
      status: "success",
      cache_hit: true,
      credits_consumed: 0,
      trigger_type: TRIGGER_TYPES.USER,
      source: "importyeti-proxy",
      user_id: userId,
      organization_id: orgId,
      request_id: requestId,
      metadata: { company_slug: normalizedCompanyKey },
    });

  try {
    // Browse materialized documents rather than treating the DMA /bols ID
    // list (fixed 10 IDs per page) as full shipment records.
    const archive = await supabase.from("lit_unified_shipments")
      .select("id, bol_number, bol_date, origin_port, destination_port, origin_country, teu, lcl, shipper_name, carrier_name, hs_code, weight_kg, container_count", { count: "exact" })
      .eq("company_id", normalizedCompanyKey)
      .order("bol_date", { ascending: false }).order("id", { ascending: true })
      .range(offset, offset + limit - 1);
    if (archive.error) throw archive.error;
    if ((archive.count ?? 0) > 0) {
      await recordBolsCacheHit();
      const rows = (archive.data ?? []).map((row: any) => ({ ...row,
        bolNumber: row.bol_number, date: row.bol_date, shipped_on: row.bol_date,
        origin: row.origin_port, destination: row.destination_port, supplier: row.shipper_name,
        teu: row.teu == null ? null : Number(row.teu) }));
      return jsonResponse({ ...bolPageResponse(rows, { total: archive.count }, limit, offset),
        coverage: "stored_documents", total_scope: "stored_documents", source: "lit_unified_shipments" });
    }
    const cached = await getCachedSnapshot(supabase, normalizedCompanyKey);

    if (
      cached?.data?.raw_payload?.data?.recent_bols &&
      Array.isArray(cached.data.raw_payload.data.recent_bols)
    ) {
      console.log(
        "✅ recent_bols from cached raw payload:",
        cached.data.raw_payload.data.recent_bols.length,
      );
      console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
      await recordBolsCacheHit();
      return jsonResponse({
        ok: true,
        rows: cached.data.raw_payload.data.recent_bols.slice(offset, offset + limit),
        total: null,
        sample_size: cached.data.raw_payload.data.recent_bols.length,
        has_more: offset + limit < cached.data.raw_payload.data.recent_bols.length,
        next_offset: offset + limit < cached.data.raw_payload.data.recent_bols.length ? offset + limit : null,
        coverage: "sample",
        source: "snapshot_recent_bols",
        cached_at: cached.data.updated_at,
      });
    }

    if (
      Array.isArray(cached?.data?.raw_payload?.recent_bols)
    ) {
      console.log(
        "✅ recent_bols from cached payload:",
        cached.data.raw_payload.recent_bols.length,
      );
      console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
      await recordBolsCacheHit();
      return jsonResponse({
        ok: true,
        rows: cached.data.raw_payload.recent_bols.slice(offset, offset + limit),
        total: null,
        sample_size: cached.data.raw_payload.recent_bols.length,
        has_more: offset + limit < cached.data.raw_payload.recent_bols.length,
        next_offset: offset + limit < cached.data.raw_payload.recent_bols.length ? offset + limit : null,
        coverage: "sample",
        source: "snapshot_recent_bols",
        cached_at: cached.data.updated_at,
      });
    }

    // Second-level cache: snapshots without recent_bols used to go straight
    // upstream on EVERY call (a paid IY request each time, amplified by the
    // old 1 s ShipmentsPanel refetch loop). Serve from lit_importyeti_cache
    // within the TTL before paying again.
    const bolsCacheKey = `bols:${normalizedCompanyKey}:${limit}:${offset}`;
    try {
      const { data: bolsHit } = await supabase
        .from("lit_importyeti_cache")
        .select("response_data, expires_at, hit_count")
        .eq("cache_key", bolsCacheKey)
        .maybeSingle();
      if (
        bolsHit?.response_data &&
        bolsHit.expires_at &&
        new Date(bolsHit.expires_at).getTime() > Date.now()
      ) {
        console.log("✅ BOLs served from lit_importyeti_cache:", { requestId, bolsCacheKey });
        await supabase
          .from("lit_importyeti_cache")
          .update({
            hit_count: (bolsHit.hit_count ?? 0) + 1,
            last_hit_at: new Date().toISOString(),
          })
          .eq("cache_key", bolsCacheKey);
        await recordBolsCacheHit();
        return jsonResponse({ ...bolsHit.response_data, source: "cache" });
      }
    } catch (cacheErr: any) {
      console.warn("BOLs cache read failed (continuing to upstream):", cacheErr?.message || cacheErr);
    }

    // Kill-switch gate before paid upstream (fail-open inside the helper).
    if (!(await isProviderEnabled(supabase, PROVIDER_FLAGS.IMPORTYETI_ENABLED))) {
      return providerDisabledResponse();
    }

    const upstream = await fetchCompanyBolsUpstream(normalizedCompanyKey, env, limit, offset);
    console.log("✅ BOL rows fetched:", upstream.rows.length);
    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");

    // Ledger the paid upstream BOLs call + mirror the reported balance.
    const bolsCreditsRemaining = extractCreditsRemainingFromPayload(upstream.raw);
    await recordProviderUsage(supabase, {
      provider: PROVIDERS.IMPORTYETI,
      operation: PROVIDER_OPERATIONS.SHIPMENT_HISTORY,
      status: "success",
      credits_consumed: null, // filled from provider_pricing.credit_cost
      cache_hit: false,
      trigger_type: TRIGGER_TYPES.USER,
      source: "importyeti-proxy",
      user_id: userId,
      organization_id: orgId,
      request_id: requestId,
      metadata: { company_slug: normalizedCompanyKey, rows: upstream.rows.length },
    });
    await updateProviderBalance(supabase, PROVIDERS.IMPORTYETI, bolsCreditsRemaining);

    const records = upstream.rows.filter((row: any) => row && typeof row === "object");
    const bolsBody = { ...bolPageResponse(records, upstream.raw, limit, offset),
      ...(records.length < upstream.rows.length ? {
        coverage: "identifiers_only", total: null,
        next_offset: offset + upstream.rows.length,
        has_more: upstream.rows.length > 0,
        message: "The provider returned BOL identifiers. Full shipment documents are not yet stored for this company.",
      } : {}) };

    try {
      await supabase.from("lit_importyeti_cache").upsert(
        {
          cache_key: bolsCacheKey,
          endpoint: "company/bols",
          params_hash: bolsCacheKey,
          request_params: { company_id: normalizedCompanyKey },
          response_data: bolsBody,
          status_code: 200,
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + BOLS_CACHE_TTL_MS).toISOString(),
        },
        { onConflict: "cache_key" },
      );
    } catch (cacheWriteErr: any) {
      console.warn("BOLs cache write failed:", cacheWriteErr?.message || cacheWriteErr);
    }

    return jsonResponse(bolsBody);
  } catch (error: any) {
    console.error("❌ companyBols failed:", { requestId, error: error?.message || error });
    if (isProviderDisabledError(error)) return providerDisabledResponse();
    if (isProviderCreditsError(error)) return providerCreditsResponse();
    return jsonResponse(
      {
        ok: false,
        error: error?.message || "companyBols failed",
        code: "COMPANY_BOLS_FAILED",
      },
      500,
    );
  }
}

async function handleSearchAction(
  supabase: any,
  q: string,
  page: number = 1,
  pageSize: number = 25,
  requestId: string = crypto.randomUUID(),
  userId: string | null = null,
  orgId: string | null = null,
) {
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("🔍 SEARCH REQUEST:", { requestId, q, page, pageSize });

  const env = buildEnvConfig();
  if (!env.isValid) {
    return jsonResponse(
      { ok: false, error: "ImportYeti API key not configured", code: "IY_API_KEY_MISSING" },
      500,
    );
  }

  if (!q || typeof q !== "string" || q.trim().length === 0) {
    return jsonResponse(
      { ok: false, error: "Query (q) is required and must be non-empty", code: "MISSING_QUERY" },
      400,
    );
  }

  const validatedPage = Math.max(1, Number.isFinite(page) ? Number(page) : 1);
  // Cap back down 50 → 25 (2026-08-06). ImportYeti's DMA bills a variable
  // requestCost that scales with the row count we ask for — the limit=50
  // bump is what took a search from ~$0.5–1 to ~$3. 25 rows halves the
  // per-search cost while keeping a rich-enough first page; page 2 is one
  // more (cached) call away.
  const validatedPageSize = Math.max(
    1,
    Math.min(25, Number.isFinite(pageSize) ? Number(pageSize) : 25),
  );
  const offset = (validatedPage - 1) * validatedPageSize;
  const searchTerm = q.trim();

  // Response cache: an identical (q, page, pageSize) within the TTL is
  // served from lit_importyeti_cache and never hits the paid IY endpoint.
  const cacheKey = `search:${searchTerm.toLowerCase()}:${validatedPage}:${validatedPageSize}`;
  try {
    const { data: cacheHit } = await supabase
      .from("lit_importyeti_cache")
      .select("response_data, expires_at, hit_count")
      .eq("cache_key", cacheKey)
      .maybeSingle();
    if (
      cacheHit?.response_data &&
      cacheHit.expires_at &&
      new Date(cacheHit.expires_at).getTime() > Date.now()
    ) {
      console.log("✅ Search served from lit_importyeti_cache:", { requestId, cacheKey });
      await supabase
        .from("lit_importyeti_cache")
        .update({
          hit_count: (cacheHit.hit_count ?? 0) + 1,
          last_hit_at: new Date().toISOString(),
        })
        .eq("cache_key", cacheKey);
      await recordProviderUsage(supabase, {
        provider: PROVIDERS.IMPORTYETI,
        operation: PROVIDER_OPERATIONS.COMPANY_SEARCH,
        status: "success",
        cache_hit: true,
        credits_consumed: 0,
        trigger_type: TRIGGER_TYPES.USER,
        source: "importyeti-proxy",
        user_id: userId,
        organization_id: orgId,
        request_id: requestId,
        metadata: { q: searchTerm.slice(0, 200), page: validatedPage },
      });
      return jsonResponse({ ...cacheHit.response_data, source: "cache" });
    }
  } catch (cacheErr: any) {
    console.warn("Search cache read failed (continuing to upstream):", cacheErr?.message || cacheErr);
  }

  // Tracks WHY the catch block below served the local-index fallback so the
  // response can say so honestly (degraded/degraded_reason) instead of
  // masquerading as a clean "0 results" — see the P0 where quota-exhausted
  // searches for new companies returned "No companies found" for real ones.
  let degradedReason: "daily_quota" | "provider_disabled" | "upstream_error" =
    "upstream_error";
  let degradedQuota: { cap: number; used: number } | null = null;

  try {
    // Kill-switch gate before any paid upstream search. Fail-open lives inside
    // isProviderEnabled. When disabled, degrade to the free local index below
    // (same path as a quota-exhausted search) rather than hard-failing.
    if (!(await isProviderEnabled(supabase, PROVIDER_FLAGS.IMPORTYETI_ENABLED))) {
      console.log("⛔ ImportYeti disabled by flag — serving local index:", { requestId });
      degradedReason = "provider_disabled";
      throw new Error("importyeti_disabled_flag");
    }
    // Cost guard: an uncached search consumes the per-user daily ImportYeti
    // quota (same pool as Pulse refresh). When exhausted, fall through to
    // the free local-index search instead of hard-failing.
    if (userId) {
      // Server-side platform-admin bypass (CLAUDE.md rule #6): members of
      // `platform_admins` skip the per-user daily quota entirely — no check,
      // no increment. The kill-switch above still applies to admins.
      const { isPlatformAdmin } = await isUserAdmin(supabase, userId);
      if (isPlatformAdmin) {
        console.log("🛡️ Platform admin — skipping daily IY quota:", { requestId, userId });
      } else {
        const planTier = await loadPlanTier(supabase, userId);
        const quota = await checkAndIncrementPulseQuota(supabase, userId, planTier);
        if (!quota.ok) {
          console.log("⛔ Daily IY quota exhausted — serving local index:", {
            requestId,
            userId,
            cap: quota.cap,
          });
          degradedReason = "daily_quota";
          degradedQuota = { cap: quota.cap, used: quota.used };
          throw new Error("iy_daily_quota_exhausted");
        }
      }
    }
    const url = new URL(env.searchUrl);
    url.searchParams.set("name", searchTerm);
    // Tell the upstream how many rows we actually want. Without this,
    // ImportYeti's DMA search defaults to ~10 results, which capped the
    // UI at 10 even after we lifted the proxy cap to 50. We mirror the
    // same pattern the bols endpoint uses (limit + offset).
    url.searchParams.set("limit", String(validatedPageSize));
    if (offset > 0) {
      url.searchParams.set("offset", String(offset));
    }

    const iyUrl = url.toString();

    console.log("  METHOD: GET");
    console.log("  URL:", iyUrl);
    console.log("  Auth:", env.apiKeySource || "IY API key");

    const rawPayload = await fetchImportYetiJson(iyUrl, env.apiKey);

    // Ledger the paid upstream search + mirror the reported balance.
    const searchCreditsRemaining = extractCreditsRemainingFromPayload(rawPayload);
    await recordProviderUsage(supabase, {
      provider: PROVIDERS.IMPORTYETI,
      operation: PROVIDER_OPERATIONS.COMPANY_SEARCH,
      status: "success",
      credits_consumed: null, // filled from provider_pricing.credit_cost
      cache_hit: false,
      trigger_type: TRIGGER_TYPES.USER,
      source: "importyeti-proxy",
      user_id: userId,
      organization_id: orgId,
      request_id: requestId,
      metadata: { q: searchTerm.slice(0, 200), page: validatedPage },
    });
    await updateProviderBalance(supabase, PROVIDERS.IMPORTYETI, searchCreditsRemaining);

    const upstreamResults = normalizeSearchResults(rawPayload);
    const normalizedResults = upstreamResults.map(normalizeSearchHit);

    const total =
      normalizeNumber(rawPayload?.total) ??
      normalizeNumber(rawPayload?.pagination?.total) ??
      normalizeNumber(rawPayload?.count) ??
      normalizedResults.length;

    console.log("📊 Upstream search result:", {
      requestId,
      upstream_count: upstreamResults.length,
      normalized_count: normalizedResults.length,
      total,
      page: validatedPage,
      pageSize: validatedPageSize,
      sample_keys: normalizedResults.slice(0, 3).map((row: any) => row.key),
    });

    // Upstream already applied limit+offset, so the payload IS the requested
    // page. The old slice(offset, …) double-applied the offset and returned
    // an empty array for every page ≥ 2 — discarding rows we'd paid for.
    const pagedResults = normalizedResults.slice(0, validatedPageSize);

    for (const row of pagedResults.slice(0, 25)) {
      const companyId = normalizeCompanyKey(row.company_id || row.key || row.title);
      const indexError = await safeUpsertIndex(supabase, {
        company_id: companyId,
        company_name: row.title || row.name || companyId,
        country: row.countryCode || row.country || null,
        city: row.city || row.address || null,
        last_shipment_date: normalizeDateForPg(row.mostRecentShipment),
        total_shipments: row.totalShipments || 0,
        total_teu: row.totalTEU || 0,
        updated_at: new Date().toISOString(),
      });

      if (indexError) {
        console.error("❌ Search result index upsert error:", {
          requestId,
          company_id: companyId,
          error: indexError,
        });
      }
    }

    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");

    const responseBody = {
      ok: true,
      source: "importyeti",
      results: pagedResults,
      page: validatedPage,
      pageSize: validatedPageSize,
      total,
    };

    // Persist the full paid response so repeats of this query are free for
    // the next 7 days.
    try {
      await supabase.from("lit_importyeti_cache").upsert(
        {
          cache_key: cacheKey,
          endpoint: "company/search",
          params_hash: cacheKey,
          request_params: { q: searchTerm, page: validatedPage, pageSize: validatedPageSize },
          response_data: responseBody,
          status_code: 200,
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + SEARCH_CACHE_TTL_MS).toISOString(),
        },
        { onConflict: "cache_key" },
      );
    } catch (cacheWriteErr: any) {
      console.warn("Search cache write failed:", cacheWriteErr?.message || cacheWriteErr);
    }

    return jsonResponse(responseBody);
  } catch (error: any) {
    console.error("❌ Upstream search failed, falling back to local index:", {
      requestId,
      error: error?.message || error,
    });

    const likeQuery = `%${searchTerm}%`;

    const { data: localRows, error: localError } = await supabase
      .from(INDEX_TABLE)
      .select("*")
      .or(`company_name.ilike.${likeQuery},company_id.ilike.${likeQuery},city.ilike.${likeQuery}`)
      .order("total_shipments", { ascending: false })
      .range(offset, offset + validatedPageSize - 1);

    if (localError) {
      console.error("❌ Local index search failed:", {
        requestId,
        error: localError.message,
      });

      return jsonResponse(
        {
          ok: false,
          error: error?.message || "Search failed",
          code: "SEARCH_FAILED",
        },
        500,
      );
    }

    const mappedResults = (localRows || []).map(mapLocalIndexRow);

    const { count } = await supabase
      .from(INDEX_TABLE)
      .select("*", { count: "exact", head: true })
      .or(`company_name.ilike.${likeQuery},company_id.ilike.${likeQuery},city.ilike.${likeQuery}`);

    console.log("📊 Local fallback search result:", {
      requestId,
      results_count: mappedResults.length,
      total: count ?? mappedResults.length,
      page: validatedPage,
      pageSize: validatedPageSize,
    });

    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");

    // Honest degradation: this is NOT live data — tell the caller so the UI
    // can say "showing saved index only" instead of a false "no companies
    // found". `quota` is only present when the reason is daily_quota.
    return jsonResponse({
      ok: true,
      source: "local_index",
      degraded: true,
      degraded_reason: degradedReason,
      ...(degradedQuota ? { quota: degradedQuota } : {}),
      results: mappedResults,
      page: validatedPage,
      pageSize: validatedPageSize,
      total: count ?? mappedResults.length,
    });
  }
}

async function handleCompanyProfileAction(
  supabase: any,
  companyId: string,
  requestId: string,
  userId: string | null,
  orgId: string | null,
  forceRefresh: boolean,
) {
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("📦 COMPANY PROFILE REQUEST:", { requestId, companyId, forceRefresh });

  const env = buildEnvConfig();
  if (!env.isValid) {
    return jsonResponse(
      { ok: false, error: "ImportYeti API key not configured", code: "IY_API_KEY_MISSING" },
      500,
    );
  }

  const slugInput = await resolveCompanyKeyToSlug(supabase, companyId);
  const normalizedCompanyKey = normalizeCompanyKey(slugInput);
  console.log("  Normalized slug:", normalizedCompanyKey);

  // Cached views are free for everyone (no quota burn). Only an explicit
  // refresh OR a true cache miss triggers the paid upstream call.
  if (!forceRefresh) {
    const cached = await getCachedSnapshot(supabase, normalizedCompanyKey);
    if (cached?.data && cached.ageDays < SNAPSHOT_TTL_DAYS) {
      console.log("✅ Using cached snapshot", { requestId });

      const cachedProfile = buildCompanyProfileFromSnapshot(
        cached.data.parsed_summary,
        cached.data.raw_payload,
        normalizedCompanyKey,
      );

      // Served from snapshot cache — no upstream spend. Record cache_hit for
      // the ledger's cache-effectiveness view (credits_consumed forced to 0).
      await recordProviderUsage(supabase, {
        provider: PROVIDERS.IMPORTYETI,
        operation: PROVIDER_OPERATIONS.COMPANY_LOOKUP,
        status: "success",
        cache_hit: true,
        credits_consumed: 0,
        trigger_type: TRIGGER_TYPES.USER,
        source: "importyeti-proxy",
        organization_id: orgId,
        user_id: userId,
        request_id: requestId,
        metadata: { company_slug: normalizedCompanyKey },
      });

      return jsonResponse({
        ok: true,
        source: "cache",
        snapshot: cached.data.parsed_summary,
        companyProfile: cachedProfile,
        raw: cached.data.raw_payload,
        cached_at: cached.data.updated_at,
      });
    }
  }

  // Known-bad slug: don't pay ImportYeti again for a company that 404'd
  // within the TTL. Applies to forced refreshes too — refreshing can't make
  // a nonexistent slug exist.
  if (await hasFreshProfile404(supabase, normalizedCompanyKey)) {
    console.log("⛔ Negative-cache hit — skipping upstream:", { requestId, normalizedCompanyKey });
    return jsonResponse(
      { ok: false, error: "Company not found upstream", code: "COMPANY_NOT_FOUND", negative_cache: true },
      404,
    );
  }

  // Cache miss OR explicit refresh: gate before upstream. Maps to
  // `company_profile_view` feature key (free trial: 10/month).
  if (userId) {
    const { data: gateData, error: gateErr } = await supabase.rpc("check_usage_limit", {
      p_org_id: orgId,
      p_user_id: userId,
      p_feature_key: "company_profile_view",
      p_quantity: 1,
    });
    if (gateErr) {
      console.error("[importyeti-proxy] profile gate rpc failed", gateErr);
    } else if (gateData && gateData.ok === false) {
      // Upgrade-moment email: hitting the profile-view cap is the
      // highest-intent moment in the trial — the user just found accounts
      // worth paying for. send-subscription-email dedups internally, so
      // this fires a real email at most once per user.
      try {
        const { data: u } = await supabase.auth.admin.getUserById(userId);
        const email = u?.user?.email;
        if (email) {
          const fnBase = Deno.env.get("SUPABASE_URL");
          const srk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
          if (fnBase && srk) {
            await fetch(`${fnBase}/functions/v1/send-subscription-email`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${srk}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                recipient_email: email,
                event_type: "trial_limit_reached",
                user_id: userId,
                plan_slug: "free_trial",
                first_name:
                  (u?.user?.user_metadata?.full_name || "").split(" ")[0] ||
                  undefined,
              }),
            });
          }
        }
      } catch (e) {
        console.warn(
          "[importyeti-proxy] limit-reached email trigger failed",
          (e as any)?.message || e,
        );
      }
      return jsonResponse(gateData, 403);
    }
  }

  try {
    // Delegate upstream fetch + parsed-summary build + snapshot upsert to the
    // shared module so the cron refresher (pulse-refresh-tick) writes the
    // exact same shape into lit_importyeti_company_snapshot. The user-JWT
    // gate + quota check above stay in this proxy.
    const profileMeterCtx: MeterCtx = {
      operation: forceRefresh
        ? PROVIDER_OPERATIONS.COMPANY_REFRESH
        : PROVIDER_OPERATIONS.COMPANY_LOOKUP,
      trigger_type: TRIGGER_TYPES.USER,
      source: "importyeti-proxy",
      organization_id: orgId,
      user_id: userId,
      request_id: requestId,
    };
    const fetchResult = await fetchAndUpsertSnapshot(
      supabase,
      normalizedCompanyKey,
      {
        IMPORTYETI_API_KEY: env.apiKey,
        IMPORTYETI_API_BASE: env.dmaBaseUrl,
      },
      profileMeterCtx,
    );

    if (fetchResult.httpStatus === 404 || !fetchResult.parsedSummary) {
      console.error("❌ Company profile upstream 404", {
        requestId,
        company_id: normalizedCompanyKey,
      });
      await writeProfile404(supabase, normalizedCompanyKey);
      return jsonResponse(
        {
          ok: false,
          error: "Company not found upstream",
          code: "COMPANY_NOT_FOUND",
        },
        404,
      );
    }

    const snapshot = fetchResult.parsedSummary as any;
    const rawPayload = fetchResult.rawPayload ?? {};

    const companyProfile = buildCompanyProfileFromSnapshot(
      snapshot,
      rawPayload,
      normalizedCompanyKey,
    );

    console.log("📊 Parsed profile:", {
      requestId,
      shipmentsLast12m: companyProfile.routeKpis?.shipmentsLast12m,
      teuLast12m: companyProfile.routeKpis?.teuLast12m,
      estSpendUsd12m: companyProfile.routeKpis?.estSpendUsd12m,
      timeSeriesPoints: companyProfile.timeSeries?.length,
      topRoutes: companyProfile.routeKpis?.topRoutesLast12m?.length,
      recentBols: companyProfile.recent_bols?.length ?? 0,
    });

    const now = new Date().toISOString();

    console.log("✅ Snapshot saved (via _shared/importyeti_fetch)", {
      requestId,
      company_id: normalizedCompanyKey,
      idempotent_key: normalizedCompanyKey,
    });

    // Re-materialize lit_unified_shipments from the fresh JSONB blob so
    // Pulse LIVE sees this company's BOLs immediately on save (instead of
    // waiting for the next bi-weekly pulse-refresh-tick). Wrapped in
    // try/catch so a materializer failure does NOT fail the user-facing
    // save — the snapshot is already persisted and the cron will retry.
    // NOTE (P0-L 2026-08-12): the shared materializer now leaves
    // ingest_source='history' rows (deep pulls from company-history-ingest)
    // out of its stale sweep; a DB trigger (lit_unified_shipments_history_guard)
    // enforces the same invariant at the data layer. This comment bump also
    // forces the auto-deploy workflow to rebundle this fn with the updated
    // _shared/materialize_bols.ts (the workflow skips _shared-only diffs).
    try {
      const matResult = await rematerializeCompanyBols(
        supabase,
        normalizedCompanyKey,
        snapshot,
      );
      console.log(
        `[importyeti-proxy] rematerialize ${normalizedCompanyKey}: +${matResult.upserted} -${matResult.removed}`,
      );
    } catch (matErr) {
      console.error(
        `[importyeti-proxy] rematerialize failed for ${normalizedCompanyKey}:`,
        (matErr as any)?.message || matErr,
      );
    }

    const indexError = await safeUpsertIndex(supabase, {
      company_id: normalizedCompanyKey,
      company_name: snapshot.title || snapshot.company_name || normalizedCompanyKey,
      country: snapshot.country_code || snapshot.country || null,
      city: snapshot.address || null,
      last_shipment_date: normalizeDateForPg(snapshot.last_shipment_date),
      total_shipments: snapshot.shipments_last_12m || 0,
      total_teu: snapshot.route_kpis?.teuLast12m ?? snapshot.total_teu ?? null,
      updated_at: new Date().toISOString(),
    });

    if (indexError) {
      console.error("❌ Index update error:", { requestId, error: indexError });
    } else {
      console.log("✅ Search index updated", { requestId });
    }

    console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");

    // Consume profile-view quota only on successful upstream fetch.
    // Cache hits returned earlier without consuming. Failures below
    // throw and skip this block.
    if (userId) {
      try {
        await supabase.rpc("consume_usage", {
          p_org_id: orgId,
          p_user_id: userId,
          p_feature_key: "company_profile_view",
          p_quantity: 1,
          p_metadata: { company_id: normalizedCompanyKey, forced: forceRefresh },
        });
      } catch (consumeErr) {
        console.error("[importyeti-proxy] profile consume_usage failed", consumeErr);
      }
    }

    return jsonResponse({
      ok: true,
      source: "fresh",
      snapshot,
      companyProfile,
      raw: rawPayload,
      fetched_at: now,
    });
  } catch (error: any) {
    console.error("❌ Company profile failed:", { requestId, error: error?.message || error });
    if (isProviderDisabledError(error)) return providerDisabledResponse();
    if (isProviderCreditsError(error)) return providerCreditsResponse();
    return jsonResponse(
      {
        ok: false,
        error: error?.message || "Company profile failed",
        code: "COMPANY_PROFILE_FAILED",
      },
      500,
    );
  }
}

// Phase 4 hotfix — admin-gated backfill that re-parses every saved
// `lit_importyeti_company_snapshot.raw_payload` through the corrected
// `buildSnapshotFromCompanyData` and writes back `parsed_summary` plus
// `lit_companies` KPI columns. Zero upstream ImportYeti calls. Used to
// repair the universal MM/DD-vs-DD/MM bug that collapsed every monthly
// bucket Feb–Dec into January.
//
// Auth: super-admin email allowlist (mirrors admin-marketing-api). Body
// `{ action: "reparseAll", limit?: number, only_company_id?: string }`.
const REPARSE_ADMIN_EMAILS = new Set([
  "vraymond@sparkfusiondigital.com",
  "support@logisticintel.com",
]);

async function handleReparseAll(
  supabase: any,
  body: any,
  requestId: string,
  userId: string | null,
): Promise<Response> {
  // Verify caller is allowlisted super-admin.
  if (!userId) {
    return jsonResponse({ ok: false, error: "Unauthorized", code: "UNAUTHORIZED" }, 401);
  }
  let callerEmail: string | null = null;
  try {
    const { data: u } = await supabase.auth.admin.getUserById(userId);
    callerEmail = u?.user?.email ?? null;
  } catch (e) {
    console.warn("[reparseAll] auth.admin lookup failed", e);
  }
  if (!callerEmail || !REPARSE_ADMIN_EMAILS.has(callerEmail.toLowerCase())) {
    return jsonResponse(
      { ok: false, error: "Forbidden — admin only", code: "FORBIDDEN" },
      403,
    );
  }

  const onlyCompanyId =
    typeof body?.only_company_id === "string" && body.only_company_id.trim()
      ? normalizeCompanyKey(body.only_company_id)
      : null;
  const limit =
    typeof body?.limit === "number" && body.limit > 0 ? Math.min(body.limit, 5000) : 5000;

  console.log("🔧 reparseAll begin", { requestId, onlyCompanyId, limit });

  let query = supabase
    .from("lit_importyeti_company_snapshot")
    .select("company_id, raw_payload")
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (onlyCompanyId) query = query.eq("company_id", onlyCompanyId);

  const { data: rows, error: readErr } = await query;
  if (readErr) {
    console.error("[reparseAll] read failed", readErr);
    return jsonResponse(
      { ok: false, error: readErr.message, code: "READ_FAILED" },
      500,
    );
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    return jsonResponse({ ok: true, processed: 0, updated: 0, errors: [] });
  }

  const errors: Array<{ company_id: string; error: string }> = [];
  let updated = 0;
  let companiesUpdated = 0;
  const sample: Array<{
    company_id: string;
    shipments_last_12m: number | null;
    teu_last_12m: number | null;
    monthly_buckets: number;
    last_shipment_date: string | null;
  }> = [];

  for (const row of rows as Array<{ company_id: string; raw_payload: any }>) {
    try {
      const rawData = row?.raw_payload?.data ?? row?.raw_payload ?? {};
      if (!rawData || typeof rawData !== "object") {
        errors.push({ company_id: row.company_id, error: "missing raw_payload.data" });
        continue;
      }

      const reparsed = buildParsedSummary(row.company_id, rawData) as any;
      const now = new Date().toISOString();

      // Read the previous snapshot's last_shipment_date so we can later
      // skip patching lit_companies.most_recent_shipment_date when the
      // underlying date didn't actually move. Touching it every tick
      // made the profile UI display 'Updated today' next to month-old
      // shipment data — the writer's updated_at moved while the data
      // didn't. We read the OLD parsed_summary BEFORE the snapshot
      // update below overwrites it.
      const { data: prevSnap } = await supabase
        .from("lit_importyeti_company_snapshot")
        .select("parsed_summary")
        .eq("company_id", row.company_id)
        .maybeSingle();
      const previousParsedSummary =
        (prevSnap as { parsed_summary?: Record<string, unknown> } | null)
          ?.parsed_summary ?? null;
      const previousLastShipmentDate =
        (previousParsedSummary as any)?.last_shipment_date ?? null;

      const { error: snapErr } = await supabase
        .from("lit_importyeti_company_snapshot")
        .update({ parsed_summary: reparsed, updated_at: now })
        .eq("company_id", row.company_id);

      if (snapErr) {
        errors.push({ company_id: row.company_id, error: snapErr.message });
        continue;
      }
      updated++;
      if (sample.length < 10) {
        const monthlyBuckets =
          reparsed?.monthly_volumes && typeof reparsed.monthly_volumes === "object"
            ? Object.keys(reparsed.monthly_volumes).length
            : 0;
        sample.push({
          company_id: row.company_id,
          shipments_last_12m: reparsed?.shipments_last_12m ?? null,
          teu_last_12m: reparsed?.route_kpis?.teuLast12m ?? null,
          monthly_buckets: monthlyBuckets,
          last_shipment_date: reparsed?.last_shipment_date ?? null,
        });
      }

      // Propagate corrected KPIs into lit_companies so Command Center +
      // dashboard see them without users opening each profile.
      const slug = String(row.company_id);
      const candidates = Array.from(
        new Set([
          slug,
          `company/${slug}`,
          slug.replace(/^company\//, ""),
        ].filter(Boolean)),
      );
      const companyUpdate: Record<string, any> = {
        shipments_12m:
          reparsed?.route_kpis?.shipmentsLast12m ??
          reparsed?.shipments_last_12m ??
          null,
        teu_12m: reparsed?.route_kpis?.teuLast12m ?? reparsed?.total_teu ?? null,
        fcl_shipments_12m: reparsed?.fcl_count ?? null,
        lcl_shipments_12m: reparsed?.lcl_count ?? null,
        est_spend_12m:
          reparsed?.route_kpis?.estSpendUsd12m ?? reparsed?.est_spend ?? null,
        top_route_12m: reparsed?.route_kpis?.topRouteLast12m ?? null,
        recent_route: reparsed?.route_kpis?.mostRecentRoute ?? null,
      };
      // Only patch most_recent_shipment_date when the snapshot's actual
      // last shipment date moved. Touching it every tick made the profile
      // UI display 'Updated today' next to month-old shipment data (the
      // writer's updated_at moved; the data didn't).
      const newLastShipmentDate = reparsed?.last_shipment_date ?? null;
      if (
        newLastShipmentDate &&
        newLastShipmentDate !== previousLastShipmentDate
      ) {
        companyUpdate.most_recent_shipment_date = normalizeDateForPg(
          newLastShipmentDate,
        );
      }
      const cleaned = Object.fromEntries(
        Object.entries(companyUpdate).filter(
          ([, v]) => v !== null && v !== undefined,
        ),
      );
      if (Object.keys(cleaned).length > 0) {
        const { error: companyErr, count } = await supabase
          .from("lit_companies")
          .update(cleaned, { count: "exact" })
          .in("source_company_key", candidates);
        if (companyErr) {
          console.warn(
            "[reparseAll] lit_companies update failed",
            row.company_id,
            companyErr.message,
          );
        } else if ((count ?? 0) > 0) {
          companiesUpdated += count ?? 0;
        }
      }
    } catch (e: any) {
      errors.push({ company_id: row.company_id, error: String(e?.message ?? e) });
    }
  }

  console.log("🔧 reparseAll complete", {
    requestId,
    processed: rows.length,
    snapshots_updated: updated,
    companies_updated: companiesUpdated,
    errors: errors.length,
  });

  return jsonResponse({
    ok: true,
    processed: rows.length,
    snapshots_updated: updated,
    companies_updated: companiesUpdated,
    errors,
    sample,
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  const requestId = crypto.randomUUID();

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !supabaseKey) {
      return jsonResponse(
        { ok: false, error: "Supabase environment not configured", code: "SUPABASE_ENV_MISSING" },
        500,
      );
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse(
        { ok: false, error: "Missing authorization", code: "UNAUTHORIZED" },
        401,
      );
    }

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return jsonResponse(
        { ok: false, error: "Missing authorization", code: "UNAUTHORIZED" },
        401,
      );
    }

    const supabase = createClient(supabaseUrl, supabaseKey);

    let userId: string | null = null;
    try {
      const { data: userData } = await supabase.auth.getUser(token);
      userId = userData?.user?.id ?? null;
    } catch (authError: any) {
      console.error("❌ Auth validation failed:", { requestId, error: authError?.message || authError });
      return jsonResponse(
        { ok: false, error: "Invalid authorization token", code: "UNAUTHORIZED" },
        401,
      );
    }
    if (!userId) {
      return jsonResponse(
        { ok: false, error: "Unauthorized", code: "UNAUTHORIZED" },
        401,
      );
    }

    let body: any = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const { action, company_id, companyKey, q, page, pageSize, refresh, measureOnly } = body ?? {};
    const requestedCompanyId = company_id || companyKey;
    const resolvedAction = action ?? (requestedCompanyId ? "companyProfile" : undefined);
    // Explicit "Refresh Intel" passes refresh:true (or action:"refresh"),
    // which forces an upstream fetch and consumes company_profile_view
    // quota. Implicit page-load profile fetches use the cache and never
    // consume quota.
    const forceRefresh = Boolean(refresh) || resolvedAction === "refresh";

    console.log("➡️ importyeti-proxy request:", {
      requestId,
      method: req.method,
      action: resolvedAction,
      company_id: requestedCompanyId ?? null,
      q: typeof q === "string" ? q : null,
      refresh: forceRefresh,
    });

    // Resolve org_id once; used by both search and profile gates below.
    let orgIdForUsage: string | null = null;
    try {
      const { data: orgRow } = await supabase
        .from("org_members")
        .select("org_id")
        .eq("user_id", userId)
        .order("joined_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      orgIdForUsage = orgRow?.org_id ?? null;
    } catch { /* ignore */ }

    // ── Usage gate (search) ─────────────────────────────────────────────
    // ── database_updated action (Gap 5) ───────────────────────────────
    // Lightweight read of IY's /v1.0/database-updated endpoint. Cached
    // server-side in lit_internal_meta with a 6-hour TTL so the per-session
    // freshness chip on the Premium Intel panel doesn't burn credits.
    if (resolvedAction === "database_updated") {
      try {
        const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
        const { data: cached } = await supabase
          .from("lit_internal_meta")
          .select("meta_value, updated_at")
          .eq("meta_key", "importyeti_database_updated")
          .maybeSingle();
        const cachedAt = cached?.updated_at ? new Date(cached.updated_at).getTime() : 0;
        const isFresh = cached && Date.now() - cachedAt < SIX_HOURS_MS;
        if (isFresh) {
          return jsonResponse({
            ok: true,
            cached: true,
            last_updated: (cached!.meta_value as any)?.last_updated ?? null,
            fetched_at: cached!.updated_at,
          });
        }
        // Refresh from upstream. Endpoint is read-only metadata; doesn't burn
        // PowerQuery credits per IY docs.
        const env = buildEnvConfig();
        if (!env.isValid || !env.apiKey) {
          return jsonResponse(
            { ok: false, error: "ImportYeti not configured", code: "PROXY_NOT_CONFIGURED" },
            503,
          );
        }
        // Kill-switch gate — respect the global ImportYeti pause even for the
        // read-only metadata endpoint (fail-open inside isProviderEnabled).
        if (!(await isProviderEnabled(supabase, PROVIDER_FLAGS.IMPORTYETI_ENABLED))) {
          return providerDisabledResponse();
        }
        const baseRaw = (Deno.env.get("IMPORTYETI_API_BASE") || "https://data.importyeti.com/v1.0").replace(/\/+$/, "");
        const upstreamResp = await fetch(`${baseRaw}/database-updated`, {
          method: "GET",
          headers: { IYApiKey: env.apiKey, Accept: "application/json" },
        });
        let payload: any = {};
        try { payload = await upstreamResp.json(); } catch { payload = {}; }
        // Read-only metadata endpoint — per IY docs it does NOT burn credits, so
        // record it with credits_consumed=0 (operation 'other') for call
        // visibility without inflating cost. Mirror a balance only if reported.
        await recordProviderUsage(supabase, {
          provider: PROVIDERS.IMPORTYETI,
          operation: PROVIDER_OPERATIONS.OTHER,
          status: upstreamResp.ok ? "success" : "error",
          credits_consumed: 0,
          cache_hit: false,
          trigger_type: TRIGGER_TYPES.USER,
          source: "importyeti-proxy",
          user_id: userId,
          organization_id: orgIdForUsage,
          request_id: requestId,
          metadata: { endpoint: "database-updated" },
        });
        await updateProviderBalance(
          supabase,
          PROVIDERS.IMPORTYETI,
          extractCreditsRemainingFromPayload(payload),
        );
        const lastUpdated = normalizeString(
          payload?.last_updated ?? payload?.lastUpdated ?? payload?.updated_at ?? null,
        );
        const metaValue = { last_updated: lastUpdated, raw: payload };
        await supabase
          .from("lit_internal_meta")
          .upsert(
            {
              meta_key: "importyeti_database_updated",
              meta_value: metaValue,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "meta_key" },
          );
        return jsonResponse({
          ok: true,
          cached: false,
          last_updated: lastUpdated,
          fetched_at: new Date().toISOString(),
        });
      } catch (err: any) {
        console.error("[importyeti-proxy] database_updated failed", err);
        return jsonResponse(
          { ok: false, error: err?.message || "database_updated_failed" },
          500,
        );
      }
    }

    // Port prospecting uses the authoritative /values/entry_ports IY list.
    // No guessed port spellings and no domestic/nationwide count fallback.
    if (resolvedAction === "port_options" || resolvedAction === "port_prospects") {
      try {
        const env = buildEnvConfig();
        if (!env.isValid) return jsonResponse({ ok:false, code:"IY_API_KEY_MISSING" }, 503);
        if (!(await isProviderEnabled(supabase, PROVIDER_FLAGS.IMPORTYETI_ENABLED))) {
          return providerDisabledResponse();
        }
        const plan = await loadPlanTier(supabase, userId);
        // Platform admins are allowed to validate a preview even when the
        // owner's own user subscription is not a regular paid-seat record.
        const { isPlatformAdmin } = await isUserAdmin(supabase, userId);
        if (!isPlatformAdmin && !["starter","growth","scale","enterprise"].includes(plan)) {
          return jsonResponse({ ok:false, code:"PLAN_UPGRADE_REQUIRED", message:"Port prospecting requires a paid plan." }, 403);
        }
        const iyGet = async (url: string): Promise<any> => {
          const response = await fetch(url, {
            headers: { IYApiKey: env.apiKey, Accept: "application/json" },
            signal: AbortSignal.timeout(18000),
          });
          const json = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(
            response.status === 403 ? "IY_CREDITS_OR_ACCESS_DENIED" :
            response.status === 401 ? "IY_AUTH_FAILED" :
            "IY_UPSTREAM_" + response.status
          );
          return json;
        };
        const now = Date.now();
        const cacheRead = async (key: string) => {
          const { data } = await supabase.from("lit_importyeti_cache")
            .select("response_data, expires_at").eq("cache_key", key).maybeSingle();
          return data?.expires_at && new Date(data.expires_at).getTime() > now
            ? data.response_data : null;
        };
        const cacheWrite = async (key: string, result: any, ttlMs: number, endpoint: string) => {
          const { error } = await supabase.from("lit_importyeti_cache").upsert({
            cache_key: key, endpoint, params_hash: key,
            request_params: { action: resolvedAction },
            response_data: result, status_code: 200,
            created_at: new Date().toISOString(),
            expires_at: new Date(now + ttlMs).toISOString(),
          }, { onConflict:"cache_key" });
          if (error) console.warn("[port-prospects] cache write", error.message);
        };
        let options = await cacheRead("port-prospects:iy-entry-ports:v1");
        if (!options) {
          options = await loadPortOptions(iyGet);
          await cacheWrite("port-prospects:iy-entry-ports:v1", options, 24*60*60*1000, "values/entry_ports");
        }
        if (resolvedAction === "port_options") {
          return jsonResponse({ ok:true, ports: options, source:"importyeti-values-entry_ports" });
        }
        const params = {
          ports: body?.ports, providerPortNames: body?.providerPortNames,
          months: body?.months, minimumDocuments: body?.minimumDocuments,
          page: body?.page, pageSize: body?.pageSize,
        };
        const requestedPage = Number(params.page ?? 1);
        const requestedSize = Number(params.pageSize ?? 25);
        if (!Number.isInteger(requestedPage) || requestedPage < 1 || requestedPage > 4 ||
            !Number.isInteger(requestedSize) || requestedSize < 1 || requestedSize > 25 ||
            !Array.isArray(params.ports) || params.ports.length < 1 || params.ports.length > 2 ||
            params.months !== 12 || params.minimumDocuments !== 25 ||
            !params.ports.every((p: unknown) => p === "USLAX" || p === "USLGB") ||
            new Set(params.ports).size !== params.ports.length ||
            !params.providerPortNames || typeof params.providerPortNames !== "object" ||
            !params.ports.every((p: string) =>
              typeof params.providerPortNames[p] === "string" &&
              options.some((o: any) => o.id === p && o.candidates.includes(params.providerPortNames[p]))
            )) {
          return jsonResponse({ ok:false, code:"INVALID_PORT_FILTERS" }, 400);
        }
        // A stable ranked top-50 window per port is reused for every UI page.
        // Cache excludes page, preventing inconsistent pagination and repeated IY charges.
        const cacheKey = "port-prospects:v2:" + JSON.stringify({
          ports: params.ports, providerPortNames: params.providerPortNames,
          months: params.months, minimumDocuments: params.minimumDocuments
        });
        const pageResponse = (snapshot: any, cached: boolean) => {
          const { allResults, ...publicFields } = snapshot;
          const ranked = Array.isArray(allResults) ? allResults : [];
          return {
            ...publicFields,
            results: ranked.slice((requestedPage - 1) * requestedSize, requestedPage * requestedSize),
            totalWithinFetchedWindow: ranked.length,
            page: requestedPage,
            pageSize: requestedSize,
            cached,
          };
        };
        const cached = await cacheRead(cacheKey);
        if (cached && Array.isArray(cached.allResults)) return jsonResponse(pageResponse(cached, true));
        // Protect the shared IY wallet before any metered PowerQuery call.
        // database-updated does not guarantee a creditsRemaining field.
        // The balance gauge is maintained by iy-powerquery-sync and other
        // provider calls; fail closed when absent, stale, or under reserve.
        const { data: balanceMeta } = await supabase.from("lit_internal_meta")
          .select("meta_value, updated_at")
          .eq("meta_key", "importyeti_credits_remaining").maybeSingle();
        const recordedBalance = Number(balanceMeta?.meta_value?.credits_remaining);
        const balanceAgeMs = Date.now() - new Date(balanceMeta?.updated_at ?? 0).getTime();
        const requiredCredits = 100 + params.ports.length * 5;
        if (!Number.isFinite(recordedBalance) || !Number.isFinite(balanceAgeMs) ||
            balanceAgeMs < 0 || balanceAgeMs > 24 * 60 * 60 * 1000) {
          return jsonResponse({ ok:false, code:"IY_BALANCE_UNAVAILABLE", message:"Verified ImportYeti balance is unavailable or stale." }, 503);
        }
        if (recordedBalance < requiredCredits) {
          return jsonResponse({ ok:false, code:"IY_CREDIT_FLOOR", message:"Search paused to protect the ImportYeti credit reserve." }, 503);
        }
        // The daily quota is enforced before any paid PowerQuery call.
        if (!isPlatformAdmin) {
          const quota = await checkAndIncrementPulseQuota(supabase, userId, plan);
          if (!quota.ok) return jsonResponse({ ok:false, code:"DAILY_LIMIT_REACHED" }, 429);
        }
        const updatedPayload = await iyGet("https://data.importyeti.com/v1.0/database-updated");
        const updatedAt = normalizeString(
          typeof updatedPayload?.data === "string" ? updatedPayload.data :
          updatedPayload?.data?.last_updated ?? updatedPayload?.data?.lastUpdated ??
          updatedPayload?.last_updated ?? updatedPayload?.lastUpdated ??
          updatedPayload?.updated_at
        );
        // Require a trustworthy date. Do not silently turn stale/unknown IY data
        // into a claim about the current rolling 12 months.
        if (!updatedAt) return jsonResponse({ ok:false, code:"IY_FRESHNESS_UNAVAILABLE" }, 503);
        const result = await searchPortProspects(iyGet, params, options, { providerUpdated: updatedAt });
        await recordProviderUsage(supabase, {
          provider: PROVIDERS.IMPORTYETI, operation: PROVIDER_OPERATIONS.COMPANY_SEARCH,
          status:"success", credits_consumed: result.creditsSpent,
          cache_hit:false, trigger_type:TRIGGER_TYPES.USER,
          source:"importyeti-proxy", user_id:userId,
          organization_id:orgIdForUsage, request_id:requestId,
          metadata: { action:"port_prospects", ports:params.ports, page:params.page },
        });
        await cacheWrite(cacheKey, result, 12*60*60*1000, "powerquery/us-import/companies");
        return jsonResponse(pageResponse(result, false));
      } catch (error: any) {
        console.error("[importyeti-proxy] port search failed", {requestId,error:error?.message});
        const code = String(error?.message ?? "PORT_SEARCH_FAILED");
        return jsonResponse({ ok:false, code, message:"Port-based search is temporarily unavailable. No unfiltered results were returned." },
          code.startsWith("INVALID_") ? 400 : code.includes("CREDITS") ? 503 : 502);
      }
    }

    if (resolvedAction === "search") {
      // Company-LIST search is free as of 2026-08-06: it no longer gates or
      // consumes `company_search` credits. The metered action is the company
      // click (`company_profile_view`). External IY spend is contained inside
      // handleSearchAction via the response cache + per-user daily quota
      // (quota-exhausted searches degrade to the free local index).
      //
      // INSTRUMENTATION (2026-08-14): search is free but still needs to be
      // *measured* — activation was under-counted because free searches
      // stopped writing to lit_usage_ledger on 2026-08-06. consume_usage()
      // only inserts a ledger row; it does NOT gate or charge (the search
      // proceeds regardless), so this is pure measurement, not a limit.
      // Fire-and-forget + try/catch so a ledger hiccup never fails a search.
      //
      // CACHE-HIT MEASUREMENT (2026-08-14): the live search UI
      // (`searchShippers` in frontend/src/lib/api.ts) serves cache hits
      // ENTIRELY client-side from lit_company_index and returns WITHOUT ever
      // reaching this proxy — so the instrumentation below only fired on
      // cache MISSES. That's why `company_search` stopped writing to
      // lit_usage_ledger on 2026-08-06 (cache warmed up → nearly every search
      // is now a hit). The frontend therefore fires a `measureOnly:true`
      // POST on the cache-hit path so the search is still counted. In that
      // mode we log the ledger row and return immediately — no upstream IY
      // fetch, no PowerQuery spend, no local index lookup.
      if (userId && typeof q === "string" && q.trim().length > 0) {
        try {
          await supabase.rpc("consume_usage", {
            p_org_id: orgIdForUsage,
            p_user_id: userId,
            p_feature_key: "company_search",
            p_quantity: 1,
            p_metadata: {
              q: q.trim().slice(0, 200),
              page,
              measurement_only: true,
              served_from: measureOnly ? "cache" : "proxy",
            },
          });
        } catch (usageErr) {
          console.warn("[importyeti-proxy] search consume_usage failed (nonfatal)", usageErr);
        }
      }
      // measureOnly = the frontend already served this search from its client
      // cache and is calling purely to record the ledger row. Do NOT run the
      // paid upstream search path in that case.
      if (measureOnly === true) {
        return jsonResponse({ ok: true, measured: true, results: [], total: 0, meta: { q, page, pageSize, measureOnly: true } });
      }
      return await handleSearchAction(supabase, q, page, pageSize, requestId, userId, orgIdForUsage);
    }

    if (!requestedCompanyId) {
      return jsonResponse(
        { ok: false, error: "company_id is required", code: "MISSING_COMPANY_ID" },
        400,
      );
    }

    if (resolvedAction === "pulse_refresh") {
      return await handlePulseRefreshAction(supabase, requestedCompanyId, userId, requestId);
    }

    if (resolvedAction === "companyBols") {
      return await handleCompanyBolsAction(supabase, requestedCompanyId, requestId, userId, orgIdForUsage, { limit: body?.limit, offset: body?.offset });
    }

    if (resolvedAction === "reparseAll" || resolvedAction === "reparse") {
      // Admin-gated backfill. Re-runs `buildSnapshotFromCompanyData`
      // against every existing snapshot's `raw_payload` and writes the
      // corrected `parsed_summary` back. Also propagates the corrected
      // KPI columns into `lit_companies` so Command Center / dashboard
      // see right numbers without each user clicking Refresh.
      // No upstream ImportYeti calls. No quota burn.
      return await handleReparseAll(supabase, body, requestId, userId);
    }

    if (
      resolvedAction === "company" ||
      resolvedAction === "companyProfile" ||
      resolvedAction === "companySnapshot" ||
      resolvedAction === "refresh"
    ) {
      return await handleCompanyProfileAction(
        supabase,
        requestedCompanyId,
        requestId,
        userId,
        orgIdForUsage,
        forceRefresh,
      );
    }

    return jsonResponse(
      { ok: false, error: `Unknown action: ${resolvedAction}`, code: "UNKNOWN_ACTION" },
      400,
    );
  } catch (error: any) {
    console.error("❌ Fatal error:", { requestId, error: error?.message || error });
    return jsonResponse(
      { ok: false, error: error?.message || "Internal server error", code: "INTERNAL_ERROR" },
      500,
    );
  }
});
