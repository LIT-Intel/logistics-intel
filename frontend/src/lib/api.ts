import { getGatewayBase } from "@/lib/env";
import { evidenceMonth, monthlyVolumeEvidence } from "./monthlyVolumeEvidence";
import {
  CompanyLite,
  ShipmentLite,
  CommandCenterRecord,
} from "@/types/importyeti";
import {
  ImportYetiRawPayload,
  CompanySnapshotResponse,
} from "@/types/importyeti-raw";
import { normalizeIYCompany, normalizeIYShipment } from "@/lib/normalize";
import { supabase } from "@/lib/supabase";
import {
  summarizeOverlayCoverage,
  type OverlayCoverage,
} from "@/lib/explorer/overlayCoverage";

export { summarizeOverlayCoverage, type OverlayCoverage };

// Supabase Edge Functions configuration
const SUPABASE_URL = typeof import.meta !== "undefined"
  ? (import.meta as any).env?.VITE_SUPABASE_URL
  : "";

/**
 * Get authentication headers for Supabase Edge Functions
 * CRITICAL: Always use this for Edge Function calls
 */
async function getAuthHeaders() {
  const { data: { session }, error } = await supabase.auth.getSession();

  if (error || !session?.access_token) {
    throw new Error("No active Supabase session");
  }

  return {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${session.access_token}`,
  };
}
import {
  isDevMode,
  devGetSavedCompanies,
  devSaveCompany,
  devGetCompanyDetail,
  devSearchCompanies,
  devGetCompanyProfile,
  devGetCompanyBols,
  devSearchShippers,
  devEnrichContacts,
  devGetContacts,
  devGetCampaigns,
  devCreateCampaign,
  devAddCompanyToCampaign,
  devGetRfpContext,
  devGenerateRfp,
  devGetFilterOptions,
} from "@/lib/apiDev";

export function getCommandCenterAvailableYears(
  profile: IyCompanyProfile | null | undefined,
): number[] {
  if (!profile) return [];

  const years = new Set<number>();

  if (Array.isArray(profile.timeSeries)) {
    for (const point of profile.timeSeries) {
      const year = Number(point?.year);
      if (Number.isFinite(year) && year > 0) {
        years.add(year);
      }
    }
  }

  if (Array.isArray(profile.recentBols)) {
    for (const bol of profile.recentBols) {
      const rawDate =
        (bol as any)?.bill_of_lading_date ||
        (bol as any)?.bill_of_lading_date_formatted ||
        bol?.date ||
        (bol as any)?.arrival_date ||
        bol?.raw?.bill_of_lading_date ||
        bol?.raw?.arrival_date ||
        null;

      if (!rawDate) continue;

      const parsed = new Date(rawDate);
      if (!Number.isNaN(parsed.getTime())) {
        years.add(parsed.getFullYear());
      }
    }
  }

  return Array.from(years).sort((a, b) => b - a);
}

function monthName(monthIndex: number): string {
  return new Date(2000, monthIndex, 1).toLocaleString("en-US", { month: "short" });
}


function getBolDate(bol?: IyRecentBol | null): Date | null {
  const rawDate =
    bol?.date ||
    bol?.dateObj ||
    (bol?.raw as any)?.bill_of_lading_date ||
    (bol?.raw as any)?.bill_of_lading_date_formatted ||
    (bol?.raw as any)?.arrival_date ||
    null;

  if (!rawDate) return null;
  const parsed = rawDate instanceof Date ? rawDate : new Date(rawDate);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getEntrySpend(bol?: IyRecentBol | null): number {
  const raw = bol?.raw as any;
  return (
    coerceNumber(bol?.shippingCost) ??
    coerceNumber(raw?.shippingCost) ??
    coerceNumber(raw?.shipping_cost) ??
    coerceNumber(raw?.estimated_shipping_cost) ??
    coerceNumber(raw?.estSpendUsd) ??
    0
  );
}

function getEntryCarrier(bol?: IyRecentBol | null): string | null {
  const raw = bol?.raw as any;
  const value =
    raw?.carrier ||
    raw?.carrier_name ||
    raw?.shipping_line ||
    raw?.vessel_operator ||
    raw?.steamship_line ||
    null;
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  if (!cleaned || ["null", "undefined", "unknown", "n/a", "na"].includes(cleaned.toLowerCase())) {
    return null;
  }
  return cleaned;
}

function getEntryProduct(bol?: IyRecentBol | null): string | null {
  const raw = bol?.raw as any;
  const value =
    raw?.product_description ||
    raw?.Product_Description ||
    raw?.product_name ||
    raw?.description ||
    raw?.commodity ||
    null;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function getEntryHsCode(bol?: IyRecentBol | null): string | null {
  const raw = bol?.raw as any;
  const value =
    raw?.hs_code ||
    raw?.hsCode ||
    raw?.HS_Code ||
    raw?.product_hs_code ||
    null;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}



function resolveApiBase() {
  const read = (value: unknown) =>
    typeof value === "string" && value.trim().length ? value.trim() : null;

  let candidate: string | null = null;

  try {
    // Prefer Vite/Next public envs at build/runtime
    if (typeof import.meta !== "undefined") {
      const metaEnv = (import.meta as any)?.env;
      candidate = read(metaEnv?.VITE_API_BASE) ?? read(metaEnv?.NEXT_PUBLIC_API_BASE);
    }
  } catch {
    // ignore import.meta access issues
  }

  if (!candidate && typeof process !== "undefined" && process.env) {
    candidate = read(process.env.NEXT_PUBLIC_API_BASE) ?? read((process.env as any).VITE_API_BASE);
  }

  if (!candidate && typeof window !== "undefined" && (window as any).__API_BASE__) {
    candidate = read((window as any).__API_BASE__);
  }

  return candidate || "/api/lit";
}

// Always call via Vercel proxy from the browser to avoid CORS
export const API_BASE = resolveApiBase();

const SEARCH_GATEWAY_BASE = API_BASE;
const IY_API_BASE = API_BASE;

export function coerceNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const cleaned = value.replace(/,/g, "").trim();
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

// Frontend API key for calling the API Gateway
const LIT_GATEWAY_KEY =
  (typeof import.meta !== "undefined" &&
    ((import.meta as any).env?.VITE_LIT_GATEWAY_KEY ||
      (import.meta as any).env?.NEXT_PUBLIC_LIT_GATEWAY_KEY)) ||
  (typeof window !== "undefined" &&
    (window as any).__LIT_GATEWAY_KEY__) ||
  "";

if (typeof window !== "undefined" && !LIT_GATEWAY_KEY) {
  const FLAG = "__LIT_GATEWAY_KEY_MISSING_LOGGED__";
  if (!(window as any)[FLAG]) {
    (window as any)[FLAG] = true;
    console.warn(
      "[LIT] Gateway key is not configured. Set VITE_LIT_GATEWAY_KEY or NEXT_PUBLIC_LIT_GATEWAY_KEY so /crm/saveCompany calls are authenticated.",
    );
  }
}

function withGatewayKey(url: string): string {
  if (!LIT_GATEWAY_KEY) return url;
  if (url.includes("key=")) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}key=${encodeURIComponent(LIT_GATEWAY_KEY)}`;
}

export type FilterOptions = {
  origins: string[];
  destinations: string[];
  modes: string[];
  hs: string[];
};

export type CompanyHit = {
  company_id: string;
  company_name: string;
  shipments_12m: number | null;
  last_activity?: string | null;
  top_routes?: string[] | null;
  top_carriers?: string[] | null;
  domain?: string | null;
  country_code?: string | null;
  address?: string | null;
  most_recent_shipment?: string | null;
  aliases_count?: number | null;
  addresses_count?: number | null;
  top_suppliers?: string[] | null;
  top_customers?: string[] | null;
};

export interface IyShipperHit {
  key: string;
  companyId: string;
  name: string;
  title: string;
  companyKey?: string | null;
  normalizedName?: string | null;
  domain?: string | null;
  website?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  countryCode?: string | null;
  totalShipments?: number | null;
  shipmentsLast12m?: number | null;
  teusLast12m?: number | null;
  estSpendLast12m?: number | null;
  mostRecentShipment?: string | null;
  primaryRouteSummary?: string | null;
  primaryRoute?: string | null;
  lastShipmentDate?: string | null;
  latestYearShipments?: number | null;
  latestYearTeu?: number | null;
  currentYearShipments?: number | null;
  currentYearTeu?: number | null;
  topContainerLength?: string | null;
  fclShipments12m?: number | null;
  lclShipments12m?: number | null;
  topSuppliers?: string[] | null;
}
export type IySearchMeta = {
  q: string;
  page: number;
  pageSize: number;
  creditsRemaining?: number;
  requestCost?: number;
};

// Why the edge fn served the local-index fallback instead of live data.
export type IySearchDegradedReason =
  | "daily_quota"
  | "provider_disabled"
  | "upstream_error";

export interface IySearchResponse {
  ok: boolean;
  results: IyShipperHit[];
  total: number;
  meta?: IySearchMeta;
  /** True when importyeti-proxy fell back to the saved local index (results
   *  are NOT live). The UI must surface this instead of pretending "0 results
   *  found" for companies we simply haven't indexed yet. */
  degraded?: boolean;
  degraded_reason?: IySearchDegradedReason;
  /** Present when degraded_reason === "daily_quota". */
  quota?: { cap: number; used: number };
}

export type IyRouteTopRoute = {
  route: string;
  shipments: number | null;
  teu?: number | null;
  fclShipments?: number | null;
  lclShipments?: number | null;
};

export interface IyRouteKpis {
  shipmentsLast12m: number | null;
  teuLast12m: number | null;
  estSpendUsd12m: number | null;
  topRouteLast12m: string | null;
  mostRecentRoute: string | null;
  sampleSize: number | null;
  topRoutesLast12m: IyRouteTopRoute[];
}

export interface IyTimeSeriesPoint {
  month: string;
  year: number | null;
  shipments: number | null;
  fclShipments: number | null;
  lclShipments: number | null;
  teu: number | null;
  estSpendUsd: number | null;
  lastShipmentDate: string | null;
}

export interface IyRecentBol {
  bolNumber: string | null;
  date: string | null;
  dateObj: Date | null;
  teu: number | null;
  containersCount: number | null;
  lcl: boolean | null;
  shippingCost: number | null;
  supplier: string | null;
  supplierCountry: string | null;
  company: string | null;
  companyCountry: string | null;
  origin: string | null;
  destination: string | null;
  route: string | null;
  raw: Record<string, any>;
}

export type IyCompanyContainers = {
  fclShipments12m: number | null;
  lclShipments12m: number | null;
};

export interface IyCompanyProfile {
  key: string;
  companyId: string;
  name: string;
  title: string;
  domain: string | null;
  website: string | null;
  phoneNumber: string | null;
  phone: string | null;
  address: string | null;
  countryCode: string | null;
  country?: string | null;
  lastShipmentDate: string | null;
  estSpendUsd12m: number | null;
  estSpendCoveragePct?: number | null;
  estSpendUsd?: number | null;
  totalShipments: number | null;
  totalShipmentsAllTime?: number | null;
  totalTeuAllTime?: number | null;
  latestYearShipments?: number | null;
  latestYearTeu?: number | null;
  currentYearShipments?: number | null;
  currentYearTeu?: number | null;
  topContainerLength?: string | null;
  topContainerCount?: number | null;
  topContainerShipments?: number | null;
  topContainerTeu?: number | null;
  /** Industry label — explicit if `lit_companies.industry` is populated,
   *  otherwise inferred from the dominant HS chapter (Plastics, Machinery,
   *  Electrical Equipment, etc.). Null only when no HS data exists. */
  industry?: string | null;
  routeKpis: IyRouteKpis | null;
  timeSeries: IyTimeSeriesPoint[];
  recentBols: IyRecentBol[];
  containers: IyCompanyContainers | null;
  topSuppliers?: string[] | null;
  monthly_shipments?: Array<Record<string, any>> | null;
  monthly_volumes?: Record<string, any> | null;
  recent_bols?: Array<Record<string, any>> | null;
  monthly_totals?: Array<Record<string, any>> | null;
  yearly_totals?: Array<Record<string, any>> | null;
  container_lengths_breakdown?: Array<Record<string, any>> | null;
  time_series?: Record<string, any>;
  containers_load?: Array<Record<string, any>>;
  top_routes?: Array<Record<string, any>>;
  most_recent_route?: Record<string, any> | null;
  suppliers_sample?: string[];
  /** Full ImportYeti suppliers_table (rich per-supplier objects). */
  suppliers_table?: any[];
  fcl_shipments_all_time?: number | null;
  lcl_shipments_all_time?: number | null;
  fcl_shipments_perc?: number | null;
  lcl_shipments_perc?: number | null;
  // Freightos benchmark rate for company's active lane
  freightosRate?: {
    code: string;
    lane: string;
    ratePerTeu: number;
    currency?: string;
    mode?: string;
    equipment?: string;
  } | null;
  // Monthly activity series for charts and trend analysis
  monthlyActivity?: Array<{
    date: string;
    month: string;
    year: number;
    shipments: number;
    teu: number;
    fcl: number;
    lcl: number;
  }> | null;
  // 12-month TEU volume (convenience field, may duplicate latestYearTeu)
  teu12m?: number | null;
  // Top 3-5 routes for quick reference
  topRoutes?: Array<{
    route: string;
    shipments: number;
    teu: number;
    percentage: number;
  }> | null;
}
export function getFclShipments12m(
  profile?: IyCompanyProfile | null,
): number | null {
  if (!profile) return null;
  const direct =
    (profile as any).fclShipments12m ?? (profile as any).fcl_shipments_12m;
  const fromContainers = profile.containers
    ? (profile.containers.fclShipments12m ??
        (profile.containers as any).fcl_shipments_12m ??
        (profile.containers as any).fcl ??
        null)
    : null;
  const candidate = direct ?? fromContainers;
  return coerceNumber(candidate);
}

export function getLclShipments12m(
  profile?: IyCompanyProfile | null,
): number | null {
  if (!profile) return null;
  const direct =
    (profile as any).lclShipments12m ?? (profile as any).lcl_shipments_12m;
  const fromContainers = profile.containers
    ? (profile.containers.lclShipments12m ??
        (profile.containers as any).lcl_shipments_12m ??
        (profile.containers as any).lcl ??
        null)
    : null;
  const candidate = direct ?? fromContainers;
  return coerceNumber(candidate);
}

export interface IyBolDetail {
  bol_number: string;
  company_name: string;
  company_country_code?: string | null;
  company_main_phone_number?: string | null;
  company_website?: string | null;
  arrival_date?: string | null;
  entry_port?: string | null;
  exit_port?: string | null;
  origin_port?: string | null;
  destination_port?: string | null;
  total_teu?: number | null;
  container_teu?: number | null;
  container_count?: number | null;
  company_teu_3m?: number | null;
  company_teu_6m?: number | null;
  company_teu_12m?: number | null;
  company_contact_info?: {
    emails?: string[];
    phone_numbers?: string[];
  };
  notify_party_contact_info?: {
    emails?: string[];
    phone_numbers?: string[];
  };
  shipping_rate?: {
    route?: string | null;
    origin_port?: string | null;
    destination_port?: string | null;
  };
}

export interface IyCompanyContact {
  phone?: string;
  email?: string;
  website?: string;
  domain?: string;
}

export type IyShipmentTypeBreakdown = {
  fcl_shipments?: number;
  lcl_shipments?: number;
};

export type IyMonthlyShipment = {
  month: string;
  shipments: number;
  teu?: number;
  fcl_shipments?: number;
  lcl_shipments?: number;
};

export type IyTopLane = {
  origin_port?: string;
  origin_country_code?: string;
  dest_port?: string;
  dest_country_code?: string;
  shipments_12m?: number;
  teu_12m?: number;
};

export type IyCompanyStats = {
  ok: boolean;
  companySlug?: string;
  range?: string;
  shipmentTypeBreakdown?: IyShipmentTypeBreakdown;
  monthlyShipments?: IyMonthlyShipment[];
  topLanes?: IyTopLane[];
  routes?: Array<{
    origin_country_code?: string;
    dest_country_code?: string;
    shipments_12m?: number;
    teu_12m?: number;
  }>;
};

export function extractCompanySlug(key: string): string {
  if (!key) return "";
  return key.replace(/^company\//i, "");
}

function inferDomainFromSlug(
  companyKeyOrSlug: string | null | undefined,
): string | null {
  if (!companyKeyOrSlug) return null;
  const raw = companyKeyOrSlug.toString().trim().toLowerCase();
  if (!raw) return null;
  const withoutPrefix = raw.replace(/^company\//, "");
  const core = withoutPrefix.split(/[^a-z0-9]+/)[0];
  if (!core) return null;
  return `${core}.com`;
}

export type SearchResponse<T> = {
  ok: boolean;
  total: number;
  rows: T[];
  results?: T[];
};

export type CompanySearchInput = Partial<{
  q: string;
  origin: string[];
  dest: string[];
  hs: string[];
  mode: string[];
  limit: number;
  offset: number;
}>;

const BASE = "";

export async function getCampaigns(base = API_BASE) {
  if (isDevMode()) {
    return devGetCampaigns();
  }

  const root = (base || "").replace(/\/$/, "");
  try {
    const r = await fetch(`${root}/public/campaigns`, {
      method: "GET",
      headers: { accept: "application/json" },
    });
    if (!r.ok) throw new Error(`bad status ${r.status}`);
    return await r.json();
  } catch (error) {
    console.warn("[api] getCampaigns falling back to mock", error);
    return [];
  }
}

export type SearchPayload = {
  q: string | null;
  origin?: string[];
  dest?: string[];
  hs?: string[];
  limit?: number;
  offset?: number;
};

function normalizeQ(q: unknown) {
  return (q ?? "").toString().trim();
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const pathname = (() => {
      try {
        return new URL(url).pathname;
      } catch {
        return url;
      }
    })();
    throw new Error(`${pathname} ${res.status}: ${text || res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export async function searchCompaniesProxy(payload: SearchPayload) {
  const body = {
    q: payload.q ?? null,
    origin: Array.isArray(payload.origin) ? payload.origin : [],
    dest: Array.isArray(payload.dest) ? payload.dest : [],
    hs: Array.isArray(payload.hs) ? payload.hs : [],
    limit: Number(payload.limit ?? 12),
    offset: Number(payload.offset ?? 0),
  } as const;
  const r = await fetch(`${SEARCH_GATEWAY_BASE}/public/searchCompanies`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      q: body.q,
      origin: null,
      dest: null,
      hs: null,
      limit: body.limit,
      offset: body.offset,
    }),
  });
  if (!r.ok) throw new Error(`searchCompanies ${r.status}`);
  return r.json();
}

export async function getCompanyShipmentsProxy(params: {
  company_id?: string;
  company_name?: string;
  origin?: string[];
  dest?: string[];
  hs?: string[];
  limit?: number;
  offset?: number;
}) {
  const qp = new URLSearchParams();
  if (params.company_id) qp.set("company_id", params.company_id);
  if (params.company_name) qp.set("company_name", params.company_name);
  if (params.origin?.length) qp.set("origin", params.origin.join(","));
  if (params.dest?.length) qp.set("dest", params.dest.join(","));
  if (params.hs?.length) qp.set("hs", params.hs.join(","));
  qp.set("limit", String(params.limit ?? 20));
  qp.set("offset", String(params.offset ?? 0));
  const r = await fetch(
    `${API_BASE}/public/getCompanyShipments?${qp.toString()}`,
  );
  if (!r.ok) throw new Error(`getCompanyShipments ${r.status}`);
  return r.json();
}

export async function getFilterOptions(
  signal?: AbortSignal,
): Promise<FilterOptions> {
  if (isDevMode()) {
    return devGetFilterOptions();
  }

  return getFilterOptionsOnce(async (innerSignal) => {
    const res = await fetch(`${API_BASE}/public/getFilterOptions`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: innerSignal ?? signal,
    });
    if (!res.ok) {
      throw new Error(`filters ${res.status}`);
    }
    const data = await res.json().catch(() => ({}));
    const normalize = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.filter((item): item is string => typeof item === "string")
        : [];
    const normalizedModes = normalize(data?.modes).map((mode) =>
      mode.toLowerCase(),
    );
    return {
      origins: normalize(data?.origins),
      destinations: normalize(data?.destinations),
      modes: normalizedModes,
      hs: normalize(data?.hs),
    };
  }, signal);
}

// Back-compat names expected by some pages
export const searchCompaniesProxyCompat = searchCompaniesProxy;
export const getCompanyShipmentsProxyCompat = getCompanyShipmentsProxy;

// Gateway base (env override â default)
const GW = "/api/lit";

async function j<T>(p: Promise<Response>): Promise<T> {
  const r = await p;
  if (!r.ok) {
    const text = await r.text().catch(() => String(r.status));
    throw new Error(text || String(r.status));
  }
  return r.json() as Promise<T>;
}

// Widgets compatibility endpoints
export async function calcTariff(input: {
  hsCode?: string;
  origin?: string;
  destination?: string;
  valueUsd?: number;
}) {
  const res = await fetch(`${GW}/widgets/tariff/calc`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(input || {}),
  });
  if (!res.ok) throw new Error(`calcTariff ${res.status}`);
  return res.json();
}

export async function generateQuote(input: {
  companyId?: string | number;
  lanes: Array<{ origin: string; destination: string; mode: string }>;
  notes?: string;
}) {
  const res = await fetch(`${GW}/widgets/quote/generate`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(input || {}),
  });
  if (!res.ok) throw new Error(`generateQuote ${res.status}`);
  return res.json();
}

// Typed helpers for unified search and shipments
export type CompanySearchItem = {
  company_id: string | null;
  company_name: string;
  shipments: number;
  lastShipmentDate: string | null;
  modes?: string[];
  hsTop?: Array<{ v: string; c: number }>;
  originsTop?: Array<{ v: string; c: number }>;
  destsTop?: Array<{ v: string; c: number }>;
  carriersTop?: Array<{ v: string; c: number }>;
};

export type ShipmentRow = {
  shipped_on: string;
  mode: "ocean" | "air";
  origin: string;
  destination: string;
  carrier: string | null;
  value_usd: string | number | null;
  weight_kg: string | number | null;
};

// Company item + KPI extractor tolerant to snake/camel
export type CompanyItem = {
  company_id: string | null;
  company_name: string;
  shipments_12m?: number;
  shipments12m?: number;
  shipments?: number;
  last_activity?: string | null;
  lastActivity?: string | null;
  lastShipmentDate?: string | null;
  origins_top?: string[];
  originsTop?: string[];
  dests_top?: string[];
  destsTop?: string[];
  carriers_top?: string[];
  carriersTop?: string[];
};

export function kpiFrom(item: CompanyItem) {
  const shipments12m = Number(
    item.shipments12m ?? item.shipments_12m ?? item.shipments ?? 0,
  );
  const rawLast: any =
    (item as any).lastActivity ??
    (item as any).last_activity ??
    (item as any).lastShipmentDate;
  const lastActivity =
    rawLast && typeof rawLast === "object" && "value" in rawLast
      ? (rawLast.value ?? null)
      : (rawLast ?? null);
  const originsTop = item.originsTop ?? item.origins_top ?? [];
  const destsTop = item.destsTop ?? item.dests_top ?? [];
  const carriersTop = item.carriersTop ?? item.carriers_top ?? [];
  return { shipments12m, lastActivity, originsTop, destsTop, carriersTop };
}

// Legacy-compatible wrapper that accepts arrays or CSV
export async function postSearchCompanies(payload: any) {
  const res = await fetch(`${SEARCH_GATEWAY_BASE}/public/searchCompanies`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      q: payload?.q ?? null,
      origin: payload?.origin ?? null,
      dest: payload?.dest ?? null,
      hs: payload?.hs ?? null,
      limit: payload?.limit ?? 20,
      offset: payload?.offset ?? 0,
    }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`postSearchCompanies failed: ${res.status} ${t}`);
  }
  return res.json(); // { items, total }
}

function normalizeCompanyHit(entry: any): CompanyHit {
  const ensureArray = (value: unknown): string[] =>
    Array.isArray(value)
      ? value
          .map((item: unknown) => {
            if (typeof item === "string") return item;

            if (item && typeof item === "object") {
              if ("route" in item && typeof (item as any).route === "string") {
                return (item as any).route as string;
              }

              if ("value" in item && typeof (item as any).value === "string") {
                return (item as any).value as string;
              }

              if (
                "carrier" in item &&
                typeof (item as any).carrier === "string"
              ) {
                return (item as any).carrier as string;
              }
            }

            return null;
          })
          .filter(
            (item): item is string =>
              typeof item === "string" && item.length > 0,
          )
      : [];

  const companyId = (entry as any)?.company_id ?? (entry as any)?.id ?? "";
  const companyName =
    (entry as any)?.company_name ??
    (entry as any)?.name ??
    (entry as any)?.company ??
    "";
  const domain =
    (entry as any)?.domain ??
    (entry as any)?.website ??
    deriveDomainCandidate((entry as any)?.website) ??
    null;

  const countryCode =
    (entry as any)?.country_code ??
    (entry as any)?.countryCode ??
    (entry as any)?.origin_country_code ??
    null;

  const address =
    (entry as any)?.address ??
    (entry as any)?.full_address ??
    (entry as any)?.location ??
    null;

  const shipments12m =
    (entry as any)?.shipments_12m ??
    (entry as any)?.shipmentsLast12Months ??
    (entry as any)?.shipments ??
    null;

  const mostRecentShipment =
    (entry as any)?.most_recent_shipment ??
    (entry as any)?.lastShipmentDate ??
    null;

  const aliasesCount =
    typeof (entry as any)?.aliases_count === "number"
      ? (entry as any).aliases_count
      : null;

  const addressesCount =
    typeof (entry as any)?.addresses_count === "number"
      ? (entry as any).addresses_count
      : null;

  const topSuppliers = ensureArray(
    (entry as any)?.top_suppliers ?? (entry as any)?.suppliers,
  );
  const topCustomers = ensureArray(
    (entry as any)?.top_customers ?? (entry as any)?.customers,
  );

  return {
    company_id: companyId,
    company_name: companyName,
    domain,
    country_code: countryCode,
    address,
    shipments_12m: shipments12m,
    most_recent_shipment: mostRecentShipment,
    aliases_count: aliasesCount,
    addresses_count: addressesCount,
    top_suppliers: topSuppliers.length ? topSuppliers : null,
    top_customers: topCustomers.length ? topCustomers : null,
  };
}

export async function searchCompanies(
  input: CompanySearchInput = {},
  signal?: AbortSignal,
): Promise<SearchResponse<CompanyHit>> {
  const limitCandidate = Number(input.limit);
  const offsetCandidate = Number(input.offset);
  const limit = Math.max(
    1,
    Math.min(100, Number.isFinite(limitCandidate) ? limitCandidate : 25),
  );
  const offset = Math.max(
    0,
    Number.isFinite(offsetCandidate) ? offsetCandidate : 0,
  );

  const payload = {
    q: typeof input.q === "string" ? input.q.trim() : "",
    origin: Array.isArray(input.origin) ? input.origin : [],
    dest: Array.isArray(input.dest) ? input.dest : [],
    hs: Array.isArray(input.hs) ? input.hs : [],
    mode: Array.isArray(input.mode) ? input.mode : [],
    limit,
    offset,
  };

  const response = await fetch(`${API_BASE}/public/searchCompanies`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    // Carry the HTTP status (and, for 403, the parsed limit body) so callers
    // can distinguish a plan-limit gate (403 LIMIT_EXCEEDED) from a backend
    // outage (5xx) instead of collapsing everything into one generic message.
    const err: any = new Error(`search_${response.status}`);
    err.status = response.status;
    if (response.status === 403) {
      err.body = await response.json().catch(() => null);
    }
    throw err;
  }

  const data = await response.json().catch(() => ({}));
  const rawRows = Array.isArray((data as any)?.rows)
    ? (data as any).rows
    : Array.isArray((data as any)?.results)
      ? (data as any).results
      : [];

  const rows = rawRows.map(normalizeCompanyHit);
  const total =
    typeof (data as any)?.total === "number"
      ? (data as any).total
      : null;

  return {
    ok: Boolean((data as any)?.ok ?? true),
    rows,
    results: rows,
    total,
  };
}

async function postIyJson<T>(path: string, body: any): Promise<T> {
  const resp = await fetch(`${IY_API_BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw { status: resp.status, ...json };
  }
  return json as T;
}

export type IySearchRow = {
  company_id: string | null;
  name: string | null;
  role: string | null;
  country: string | null;
  address: string | null;
  website: string | null;
  phone: string | null;
  total_shipments: number | null;
  most_recent_shipment: string | null;
  aliases_count: number | null;
  addresses_count: number | null;
  top_suppliers?: string[] | null;
  top_customers?: string[] | null;
};

const IY_COMPANY_KEY_PREFIX = "company/";

export function normalizeCompanyIdToSlug(input: string): string {
  if (!input) return "";
  const trimmed = input.trim();
  const stripped = trimmed.startsWith(IY_COMPANY_KEY_PREFIX)
    ? trimmed.slice(IY_COMPANY_KEY_PREFIX.length)
    : trimmed;
  const lowercased = stripped.toLowerCase();
  const replaced = lowercased.replace(/[\s_.]+/g, "-");
  const cleaned = replaced.replace(/[^a-z0-9-]/g, "");
  const collapsed = cleaned.replace(/-{2,}/g, "-");
  const trimmed_edges = collapsed.replace(/^-+|-+$/g, "");
  return trimmed_edges || "unknown";
}

export function ensureCompanyKey(value: string) {
  const slug = normalizeCompanyIdToSlug(value);
  // Empty input must yield an EMPTY key, never the bare "company/" prefix.
  // "company/" is truthy, so every `if (!companyKey) throw` guard downstream
  // was silently bypassed and empty-identity rows were persisted with
  // source_company_key = "company/" (P0 2026-09-10: un-healable saved
  // companies + placeholder "Company"/company.com profiles; all keyless
  // saves dedup-collided onto the single "company/" row).
  if (!slug) return "";
  return slug.startsWith(IY_COMPANY_KEY_PREFIX)
    ? slug
    : `${IY_COMPANY_KEY_PREFIX}${slug}`;
}

function deriveDomainCandidate(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(trimmed)) {
    return trimmed
      .replace(/^https?:\/\//i, "")
      .replace(/^www\./i, "")
      .toLowerCase();
  }

  try {
    const url = new URL(
      trimmed.startsWith("http") ? trimmed : `https://${trimmed}`,
    );
    const host = url.hostname.replace(/^www\./i, "").toLowerCase();
    return host || undefined;
  } catch {
    return undefined;
  }
}

function normalizeMonthLabel(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}`;
  }
  return null;
}

function getCurrentYear(): number {
  return new Date().getFullYear();
}

function buildYearMetricsFromSnapshot(entry: any) {
  const monthlyTotals = Array.isArray(entry?.monthly_totals) ? entry.monthly_totals : [];
  const yearlyTotals = Array.isArray(entry?.yearly_totals) ? entry.yearly_totals : [];
  const currentYear = getCurrentYear();

  let latestYear: number | null = null;
  let latestYearShipments: number | null = null;
  let latestYearTeu: number | null = null;
  let currentYearShipments: number | null = null;
  let currentYearTeu: number | null = null;

  if (yearlyTotals.length > 0) {
    const sorted = [...yearlyTotals]
      .map((row: any) => ({
        year: coerceNumber(row?.year),
        shipments: coerceNumber(row?.shipments) ?? 0,
        teu: coerceNumber(row?.teu) ?? 0,
      }))
      .filter((row) => row.year != null)
      .sort((a, b) => Number(b.year) - Number(a.year));

    if (sorted.length > 0) {
      latestYear = sorted[0].year;
      latestYearShipments = sorted[0].shipments;
      latestYearTeu = sorted[0].teu;
    }

    const currentRow = sorted.find((row) => Number(row.year) === currentYear);
    if (currentRow) {
      currentYearShipments = currentRow.shipments;
      currentYearTeu = currentRow.teu;
    }
  }

  if (monthlyTotals.length > 0) {
    const byYear = new Map<number, { shipments: number; teu: number }>();
    for (const row of monthlyTotals) {
      const year = coerceNumber((row as any)?.year);
      if (year == null) continue;
      const current = byYear.get(year) || { shipments: 0, teu: 0 };
      current.shipments += coerceNumber((row as any)?.shipments) ?? 0;
      current.teu += coerceNumber((row as any)?.teu) ?? 0;
      byYear.set(year, current);
    }

    const years = [...byYear.keys()].sort((a, b) => b - a);
    if (years.length > 0) {
      latestYear = years[0];
      latestYearShipments = byYear.get(years[0])?.shipments ?? latestYearShipments;
      latestYearTeu = byYear.get(years[0])?.teu ?? latestYearTeu;
    }
    if (byYear.has(currentYear)) {
      currentYearShipments = byYear.get(currentYear)?.shipments ?? currentYearShipments;
      currentYearTeu = byYear.get(currentYear)?.teu ?? currentYearTeu;
    }
  }

  return {
    latestYear,
    latestYearShipments,
    latestYearTeu,
    currentYearShipments,
    currentYearTeu,
  };
}

function estimateSpendFromBenchmark(params: {
  shipmentsLast12m?: number | null;
  teuLast12m?: number | null;
  routeKpis?: any;
  profileData?: any;
}): number | null {
  const teu =
    coerceNumber(params.teuLast12m) ??
    coerceNumber(params.routeKpis?.teuLast12m) ??
    coerceNumber(params.profileData?.teu_last_12m) ??
    null;

  const shipments =
    coerceNumber(params.shipmentsLast12m) ??
    coerceNumber(params.routeKpis?.shipmentsLast12m) ??
    coerceNumber(params.profileData?.shipments_last_12m) ??
    null;

  if (teu != null && teu > 0) {
    const benchmarkUsdPerTeu = 3100;
    return Math.round(teu * benchmarkUsdPerTeu);
  }

  if (shipments != null && shipments > 0) {
    const benchmarkUsdPerShipment = 1850;
    return Math.round(shipments * benchmarkUsdPerShipment);
  }

  return null;
}

function normalizeIyShipperHit(entry: any): IyShipperHit {
  const normalizeString = (value: unknown): string | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
  };
  const normalizeNumber = (value: unknown): number | null => {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  };

  const fallbackName =
    normalizeString(entry?.name) ??
    normalizeString(entry?.title) ??
    normalizeString(entry?.company_name) ??
    "ImportYeti shipper";

  const fallbackKey = ensureCompanyKey(
    (fallbackName || "shipper")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "shipper",
  );

  const idCandidates = [
    entry?.companyId,
    entry?.company_id,
    entry?.key,
    entry?.id,
    entry?.slug,
  ];
  let companyId = fallbackKey;
  for (const candidate of idCandidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      companyId = ensureCompanyKey(candidate);
      break;
    }
  }

  const normalizedName =
    normalizeString(entry?.normalizedName) ??
    normalizeString(entry?.normalized_name) ??
    null;

  const website =
    normalizeString(entry?.website) ??
    normalizeString(entry?.company_website) ??
    null;
  const domain =
    normalizeString(entry?.domain) ??
    deriveDomainCandidate(website ?? undefined) ??
    deriveDomainCandidate(entry?.company_website) ??
    null;
  const phone =
    normalizeString(entry?.phone) ??
    normalizeString(entry?.phoneNumber) ??
    normalizeString(entry?.company_main_phone_number) ??
    null;

  const addressParts = [
    normalizeString(entry?.address),
    normalizeString(entry?.address_line_1),
    normalizeString(entry?.address_line_2),
  ].filter((part): part is string => Boolean(part));
  const address = addressParts.length ? addressParts.join(", ") : null;

  const city = normalizeString(entry?.city);
  const state =
    normalizeString(entry?.state) ?? normalizeString(entry?.province) ?? null;
  const postalCode =
    normalizeString(entry?.postalCode) ??
    normalizeString(entry?.postal_code) ??
    null;
  const country =
    normalizeString(entry?.country) ??
    normalizeString(entry?.country_name) ??
    null;
  const countryCode =
    normalizeString(entry?.countryCode) ??
    normalizeString(entry?.country_code) ??
    null;

  const shipmentsLast12m =
    normalizeNumber(entry?.shipmentsLast12m) ??
    normalizeNumber(entry?.shipments_12m) ??
    normalizeNumber(entry?.shipments12m) ??
    normalizeNumber(entry?.shipments_last_12m) ??
    normalizeNumber(entry?.shipments) ??
    null;

  const totalShipments =
    normalizeNumber(entry?.totalShipments) ??
    normalizeNumber(entry?.shipments_total) ??
    normalizeNumber(entry?.total_shipments_all_time) ??
    normalizeNumber(entry?.total_shipments) ??
    shipmentsLast12m;

  const teusLast12m =
    normalizeNumber(entry?.teusLast12m) ??
    normalizeNumber(entry?.teuLast12m) ??
    normalizeNumber(entry?.teu_last_12m) ??
    normalizeNumber(entry?.total_teus) ??
    normalizeNumber(entry?.teu_12m) ??
    null;

  const routeKpis = entry?.routeKpis ?? entry?.route_kpis ?? null;

  const spendCoveragePct =
    normalizeNumber(entry?.estSpendCoveragePct) ??
    normalizeNumber(entry?.est_spend_coverage_pct) ??
    normalizeNumber(entry?.spend_coverage_pct) ??
    null;

  const rawSpend =
    normalizeNumber(entry?.estSpendLast12m) ??
    normalizeNumber(entry?.estimated_spend_12m) ??
    normalizeNumber(entry?.est_spend_12m) ??
    normalizeNumber(entry?.estSpendUsd12m) ??
    normalizeNumber(routeKpis?.estSpendUsd12m) ??
    null;

  const benchmarkSpend = estimateSpendFromBenchmark({
    shipmentsLast12m,
    teuLast12m: teusLast12m,
    routeKpis,
    profileData: entry,
  });

  const estSpendLast12m =
    rawSpend != null && rawSpend > 0 && (spendCoveragePct == null || spendCoveragePct >= 60)
      ? rawSpend
      : benchmarkSpend;

  const primaryRouteSummary =
    normalizeString(entry?.primaryRouteSummary) ??
    normalizeString(entry?.top_route_12m) ??
    normalizeString(entry?.topRouteLast12m) ??
    normalizeString(routeKpis?.topRouteLast12m) ??
    null;

  const lastShipmentDate =
    normalizeString(entry?.lastShipmentDate) ??
    normalizeString(entry?.mostRecentShipment) ??
    normalizeString(entry?.last_activity) ??
    normalizeString(entry?.last_shipment_date) ??
    null;

  const mostRecentShipment =
    normalizeString(entry?.mostRecentShipment) ??
    normalizeString(entry?.lastShipmentDate) ??
    normalizeString(entry?.last_activity) ??
    normalizeString(entry?.last_shipment_date) ??
    null;

  const primaryRoute =
    normalizeString(entry?.primaryRoute) ??
    normalizeString(entry?.primary_route) ??
    primaryRouteSummary;

  const companyKey = companyId || fallbackKey;
  const yearMetrics = buildYearMetricsFromSnapshot(entry);

  return {
    key: companyId,
    companyId,
    name: fallbackName ?? "ImportYeti shipper",
    title:
      normalizeString(entry?.title) ??
      normalizeString(entry?.name) ??
      fallbackName ??
      "ImportYeti shipper",
    normalizedName,
    domain,
    website,
    phone,
    address,
    city,
    state,
    postalCode,
    country,
    countryCode,
    totalShipments,
    shipmentsLast12m,
    teusLast12m,
    estSpendLast12m,
    primaryRouteSummary,
    primaryRoute: primaryRoute ?? null,
    lastShipmentDate,
    mostRecentShipment,
    latestYearShipments: yearMetrics.latestYearShipments,
    latestYearTeu: yearMetrics.latestYearTeu,
    currentYearShipments: yearMetrics.currentYearShipments,
    currentYearTeu: yearMetrics.currentYearTeu,
    topContainerLength:
      normalizeString(entry?.top_container_length) ??
      normalizeString(entry?.topContainerLength) ??
      null,
    fclShipments12m:
      normalizeNumber(entry?.fcl_count_12m) ??
      normalizeNumber(entry?.fcl_count) ??
      normalizeNumber(entry?.fclShipments12m) ??
      null,
    lclShipments12m:
      normalizeNumber(entry?.lcl_count_12m) ??
      normalizeNumber(entry?.lcl_count) ??
      normalizeNumber(entry?.lclShipments12m) ??
      null,
    topSuppliers:
      Array.isArray(entry?.topSuppliers) || Array.isArray(entry?.top_suppliers)
        ? (entry?.topSuppliers ?? entry?.top_suppliers)?.filter(
            (item: unknown): item is string =>
              typeof item === "string" && item.trim().length,
          ) ?? null
        : null,
    companyKey,
  };
}
function resolveIySearchArray(raw: any): any[] {
  // Edge function returns { ok: true, rows: [...] }
  if (Array.isArray(raw?.rows)) return raw.rows;
  // ImportYeti API returns { data: [...] }
  if (Array.isArray(raw?.data)) return raw.data;
  // Fallback to other common shapes
  if (Array.isArray(raw?.results)) return raw.results;
  if (Array.isArray(raw?.items)) return raw.items;
  // Direct array
  if (Array.isArray(raw)) return raw;
  return [];
}

function buildIySearchMeta(
  rawMeta: any,
  fallback: { q: string; page: number; pageSize: number },
): IySearchMeta {
  const toNumber = (value: unknown, defaultValue: number) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : defaultValue;
  };
  return {
    q: typeof rawMeta?.q === "string" ? rawMeta.q : fallback.q,
    page: toNumber(rawMeta?.page, fallback.page),
    pageSize: toNumber(rawMeta?.pageSize, fallback.pageSize),
    creditsRemaining:
      typeof rawMeta?.creditsRemaining === "number"
        ? rawMeta.creditsRemaining
        : undefined,
    requestCost:
      typeof rawMeta?.requestCost === "number"
        ? rawMeta.requestCost
        : undefined,
  };
}

function coerceIySearchResponse(
  raw: any,
  fallback: { q: string; page: number; pageSize: number },
) {
  // Handle edge function response shape: { ok: true, rows: [...], page, pageSize, total }
  const items = resolveIySearchArray(raw);
  const rows = items.map(normalizeIyShipperHit);

  // Resolve total from various possible locations
  const totalCandidate =
    raw?.total ?? raw?.meta?.total ?? raw?.data?.total ?? rows.length;
  const total = Number.isFinite(Number(totalCandidate))
    ? Number(totalCandidate)
    : rows.length;

  // Build metadata
  const meta = buildIySearchMeta(raw?.meta ?? {}, fallback);

  return {
    ok: Boolean(raw?.ok ?? true),
    results: rows,
    total,
    meta,
  };
}
  
export async function iyCompanyBols(
  params: {
    company_id: string;
    limit?: number;
    offset?: number;
    start_date?: string;
    end_date?: string;
  },
  signal?: AbortSignal,
) {
  const companySlug = normalizeCompanyIdToSlug(params.company_id);
  if (!companySlug) {
    throw new Error("iyCompanyBols requires company_id");
  }

  const limit =
    typeof params.limit === "number" && Number.isFinite(params.limit)
      ? params.limit
      : 100;
  const offset =
    typeof params.offset === "number" && Number.isFinite(params.offset)
      ? params.offset
      : 0;

  const body: any = {
    action: "companyBols",
    company_id: companySlug,
    limit,
    offset,
  };

  if (params.start_date) {
    body.start_date = params.start_date;
  }
  if (params.end_date) {
    body.end_date = params.end_date;
  }

  const { data: responseData, error } = await supabase.functions.invoke(
    "importyeti-proxy",
    {
      body,
    }
  );

  if (error) {
    console.error("ImportYeti companyBols error:", error);
    throw new Error(`companyBols failed: ${error.message || "Unknown error"}`);
  }

  const parsed = responseData;
  const data = typeof parsed === "object" && parsed !== null ? parsed : {};
  const rows = Array.isArray((data as any)?.rows)
    ? (data as any).rows
    : Array.isArray(parsed)
      ? (parsed as any[])
      : [];
  const total =
    typeof (data as any)?.total === "number"
      ? (data as any).total
      : rows.length;

  return { ok: Boolean((data as any)?.ok ?? true), data, rows, total };
}

export interface CompanySnapshot {
  company_id: string;
  company_name: string;
  country?: string;
  city?: string;
  website?: string;
  total_shipments: number | null;
  total_teu: number;
  est_spend: number | null;
  fcl_count: number;
  lcl_count: number;
  last_shipment_date: string | null;
  trend: 'up' | 'flat' | 'down';
  top_ports: Array<{ port: string; count: number }>;
  monthly_volumes: Record<string, { fcl: number; lcl: number }>;
  shipments_last_12m: number;
}

export async function fetchCompanySnapshot(
  companyKey: string,
  signal?: AbortSignal
): Promise<CompanySnapshotResponse | null> {
  const companySlug = normalizeCompanyIdToSlug(companyKey);
  if (!companySlug) {
    console.error("[fetchCompanySnapshot] Invalid company key:", companyKey);
    return null;
  }

  console.log("[fetchCompanySnapshot] Fetching snapshot for:", companySlug);

  try {
    const { data: responseData, error } = await supabase.functions.invoke(
      "importyeti-proxy",
      {
        body: {
          action: "company",
          company_id: companySlug,
        },
      }
    );

    if (error) {
      console.error("[fetchCompanySnapshot] Error:", error);
      throw new Error(`Snapshot fetch failed: ${error.message || "Unknown error"}`);
    }

    console.log("[fetchCompanySnapshot] Response:", {
      ok: responseData?.ok,
      source: responseData?.source,
      hasSnapshot: !!responseData?.snapshot,
      hasRaw: !!responseData?.raw
    });

    if (!responseData || !responseData.ok || (!responseData.snapshot && !responseData.company)) {
      console.warn("[fetchCompanySnapshot] No snapshot data");
      return null;
    }

    console.log("ââââââââââ RAW PAYLOAD INSPECTION ââââââââââ");
    console.log("[RAW PAYLOAD] Full structure:", responseData.raw);
    console.log("[RAW PAYLOAD] Top-level keys:", Object.keys(responseData.raw || {}));

    if (responseData.raw?.data) {
      console.log("[RAW PAYLOAD] Data keys:", Object.keys(responseData.raw.data));
      console.log("[RAW PAYLOAD] Total shipments:", responseData.raw.data.total_shipments);
      console.log("[RAW PAYLOAD] Recent BOLs count:", responseData.raw.data.recent_bols?.length);
      console.log("[RAW PAYLOAD] Sample BOL:", responseData.raw.data.recent_bols?.[0]);
      console.log("[RAW PAYLOAD] AVG TEU per month:", responseData.raw.data.avg_teu_per_month);
      console.log("[RAW PAYLOAD] Total shipping cost:", responseData.raw.data.total_shipping_cost);
      console.log("[RAW PAYLOAD] Company info:", {
        name: responseData.raw.data.name,
        title: responseData.raw.data.title,
        website: responseData.raw.data.website,
        phone: responseData.raw.data.phone,
        country: responseData.raw.data.country,
        address: responseData.raw.data.address_plain
      });
    } else {
      console.log("[RAW PAYLOAD] Direct keys (no nested data):", Object.keys(responseData.raw || {}));
    }
    console.log("ââââââââââââââââââââââââââââââââââââââââââ");

    return {
      ok: responseData.ok,
      source: responseData.snapshotMeta?.source ?? responseData.source,
      snapshot: responseData.snapshot,
      company: responseData.company ?? null,
      analytics: responseData.analytics ?? null,
      preview: responseData.preview ?? null,
      snapshotMeta: responseData.snapshotMeta ?? null,
      recentBolsPreview: responseData.preview?.recentBolsPreview ?? responseData.recentBolsPreview ?? [],
    };
  } catch (error) {
    console.error("[fetchCompanySnapshot] Fatal error:", error);
    return null;
  }
}

export async function iyCompanyStats(
  params: { company: string; range?: string },
  signal?: AbortSignal,
): Promise<IyCompanyStats | null> {
  const company = (params.company ?? "").trim();
  if (!company) return null;
  const search = new URLSearchParams({ company });
  if (params.range) search.set("range", params.range);
  try {
    return await fetchJson<IyCompanyStats>(
      `/api/importyeti/companyStats?${search.toString()}`,
      {
        method: "POST",
        headers: { accept: "application/json" },
        signal,
      },
    );
  } catch (error) {
    console.warn("iyCompanyStats failed", error);
    return null;
  }
}

function normalizeTopSuppliers(raw: any): string[] | null {
  const candidates = raw?.suppliers_sample ?? raw?.top_suppliers;
  if (!Array.isArray(candidates)) return null;
  const values = candidates
    .map((entry: any) => {
      if (typeof entry === "string") return entry.trim();
      if (entry && typeof entry === "object") {
        const name =
          entry.name ??
          entry.supplier_name ??
          entry.company ??
          entry.title ??
          "";
        return typeof name === "string" ? name.trim() : "";
      }
      return "";
    })
    .filter((value: string) => Boolean(value));
  return values.length ? values : null;
}

function normalizeContainers(raw: any): IyCompanyContainers | null {
  // Snapshot stores TWO related but distinct fields:
  //   - `fcl_count` / `lcl_count` at the top level → trailing-12m totals
  //   - `containers_load[].shipments` → ALL-TIME totals (despite the name)
  // The CDP page's FCL/LCL pills + Imports-by-mode chart want 12m, so we
  // prefer the top-level counts and only fall back to containers_load when
  // they're missing.
  const fcl12m =
    coerceNumber(raw?.fcl_count) ??
    coerceNumber(raw?.fcl_shipments_12m) ??
    coerceNumber(raw?.fclShipments12m);
  const lcl12m =
    coerceNumber(raw?.lcl_count) ??
    coerceNumber(raw?.lcl_shipments_12m) ??
    coerceNumber(raw?.lclShipments12m);
  if (fcl12m != null || lcl12m != null) {
    return {
      fclShipments12m: fcl12m,
      lclShipments12m: lcl12m,
    };
  }
  const loads = Array.isArray(raw?.containers_load)
    ? raw.containers_load
    : Array.isArray(raw?.containersLoad)
      ? raw.containersLoad
      : null;
  if (!loads) return null;
  const fcl = loads.find(
    (entry: any) =>
      typeof entry?.load_type === "string" && entry.load_type.toUpperCase() === "FCL",
  );
  const lcl = loads.find(
    (entry: any) =>
      typeof entry?.load_type === "string" && entry.load_type.toUpperCase() === "LCL",
  );
  return {
    fclShipments12m: coerceNumber(fcl?.shipments) ?? coerceNumber(fcl?.shipments_12m),
    lclShipments12m: coerceNumber(lcl?.shipments) ?? coerceNumber(lcl?.shipments_12m),
  };
}

/**
 * Build a `containerProfile` from the rich `containers` array the
 * importyeti-proxy stores in lit_importyeti_company_snapshot. Each entry
 * looks like { type, length, group, count, shipments, shipments_12m, teu,
 * yoy, weight }. We bucket by length, sum 12m shipments + TEU, and pick
 * the dominant length so CDPDetailsPanel and CDPSupplyChain stop showing
 * "—" for the dominant container row.
 */
function deriveContainerProfileFromSnapshot(raw: any): {
  byLength: Array<{
    length: string;
    shipments: number;
    shipments_12m: number;
    teu: number;
  }>;
  containerTypes: Array<{
    isoCode: string;
    group: string | null;
    length: string | null;
    count: number;
    shipments: number;
    shipments_12m: number;
    teu: number;
  }>;
  dominantContainer: { length: string | null; type: string | null } | null;
  topContainerLength: string | null;
} | null {
  const containers = Array.isArray(raw?.containers) ? raw.containers : null;
  if (!containers || containers.length === 0) return null;
  const byLengthMap = new Map<
    string,
    { length: string; shipments: number; shipments_12m: number; teu: number }
  >();
  const containerTypes: Array<{
    isoCode: string;
    group: string | null;
    length: string | null;
    count: number;
    shipments: number;
    shipments_12m: number;
    teu: number;
  }> = [];
  for (const entry of containers) {
    const length =
      typeof entry?.length === "string" && entry.length ? entry.length : null;
    const ships12m = Number(entry?.shipments_12m) || 0;
    const shipsAll = Number(entry?.shipments) || 0;
    const teu = Number(entry?.teu) || 0;
    if (length) {
      const cur = byLengthMap.get(length) || {
        length,
        shipments: 0,
        shipments_12m: 0,
        teu: 0,
      };
      cur.shipments += shipsAll;
      cur.shipments_12m += ships12m;
      cur.teu += teu;
      byLengthMap.set(length, cur);
    }
    const isoCode =
      typeof entry?.type === "string" && entry.type ? entry.type : null;
    if (isoCode) {
      containerTypes.push({
        isoCode,
        group: typeof entry?.group === "string" ? entry.group : null,
        length,
        count: Number(entry?.count) || 0,
        shipments: shipsAll,
        shipments_12m: ships12m,
        teu,
      });
    }
  }
  const byLength = Array.from(byLengthMap.values()).sort(
    (a, b) =>
      (b.shipments_12m || b.shipments) - (a.shipments_12m || a.shipments),
  );
  const topByLength = byLength[0] ?? null;
  // Dominant container type — prefer 12m winner, fall back to all-time.
  const sortedTypes = [...containerTypes].sort(
    (a, b) =>
      (b.shipments_12m || b.shipments) - (a.shipments_12m || a.shipments),
  );
  const dominantType = sortedTypes[0] ?? null;
  return {
    byLength,
    containerTypes: sortedTypes,
    dominantContainer: dominantType
      ? { length: dominantType.length, type: dominantType.isoCode }
      : topByLength
        ? { length: topByLength.length, type: null }
        : null,
    topContainerLength: topByLength?.length ?? dominantType?.length ?? null,
  };
}
  
function normalizeTimeSeries(raw: any): IyTimeSeriesPoint[] {
  const normalizeMonthLabel = (value: unknown): string | null => {
    if (typeof value !== "string" || !value.trim()) return null;
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}$/.test(trimmed)) return trimmed;
    const sourceMonth = evidenceMonth(trimmed);
    if (sourceMonth) return sourceMonth;
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}`;
    }
    return null;
  };

  const toPoint = (monthKey: string, value: any): IyTimeSeriesPoint => {
    const fcl =
      coerceNumber(value?.fcl_shipments) ??
      coerceNumber(value?.fclShipments) ??
      coerceNumber(value?.fcl_count) ??
      coerceNumber(value?.fcl) ??
      null;
    const lcl =
      coerceNumber(value?.lcl_shipments) ??
      coerceNumber(value?.lclShipments) ??
      coerceNumber(value?.lcl_count) ??
      coerceNumber(value?.lcl) ??
      null;
    const shipments =
      coerceNumber(value?.shipments) ??
      coerceNumber(value?.total_shipments) ??
      ((fcl != null || lcl != null) ? ((fcl ?? 0) + (lcl ?? 0)) : null);

    return {
      month: monthKey,
      year: coerceNumber(monthKey.slice(0, 4)),
      shipments,
      fclShipments: fcl,
      lclShipments: lcl,
      teu:
        coerceNumber(value?.teu) ??
        coerceNumber(value?.TEU) ??
        coerceNumber(value?.total_teu) ??
        null,
      estSpendUsd:
        coerceNumber(value?.est_spend_usd) ??
        coerceNumber(value?.estSpendUsd) ??
        coerceNumber(value?.shipping_cost) ??
        coerceNumber(value?.est_spend) ??
        null,
      lastShipmentDate:
        typeof value?.last_shipment_date === "string"
          ? value.last_shipment_date
          : typeof value?.lastShipmentDate === "string"
            ? value.lastShipmentDate
            : null,
    };
  };

  const monthlyShipments = Array.isArray(raw?.monthly_shipments) ? raw.monthly_shipments : null;
  if (monthlyShipments && monthlyShipments.length > 0) {
    return monthlyShipments
      .map((entry: any) => {
        const monthKey = normalizeMonthLabel(entry?.month ?? entry?.period ?? entry?.date);
        if (!monthKey) return null;
        return toPoint(monthKey, entry);
      })
      .filter((value): value is IyTimeSeriesPoint => Boolean(value))
      .sort((a, b) => a.month.localeCompare(b.month));
  }

  const monthlyVolumes = raw?.monthly_volumes;
  if (monthlyVolumes && typeof monthlyVolumes === "object" && !Array.isArray(monthlyVolumes)) {
    return Object.entries(monthlyVolumes)
      .map(([key, value]) => {
        const monthKey = normalizeMonthLabel(key);
        if (!monthKey || !value || typeof value !== "object") return null;
        return toPoint(monthKey, value);
      })
      .filter((value): value is IyTimeSeriesPoint => Boolean(value))
      .sort((a, b) => a.month.localeCompare(b.month));
  }

  if (raw?.time_series && typeof raw.time_series === "object" && !Array.isArray(raw.time_series)) {
    return Object.entries(raw.time_series)
      .map(([key, value]) => {
        const monthKey = normalizeMonthLabel(key);
        if (!monthKey || !value || typeof value !== "object") return null;
        return toPoint(monthKey, value);
      })
      .filter((value): value is IyTimeSeriesPoint => Boolean(value))
      .sort((a, b) => a.month.localeCompare(b.month));
  }

  const timeSeriesArray = Array.isArray(raw?.timeSeries)
    ? raw.timeSeries
    : Array.isArray(raw?.time_series)
      ? raw.time_series
      : [];

  return timeSeriesArray
    .map((entry: any) => {
      const monthKey = normalizeMonthLabel(entry?.month ?? entry?.period ?? entry?.date ?? entry?.label);
      if (!monthKey) return null;
      return toPoint(monthKey, entry);
    })
    .filter((value): value is IyTimeSeriesPoint => Boolean(value))
    .sort((a, b) => a.month.localeCompare(b.month));
}

function parseBolDateValue(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const ddmmyyyy = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (ddmmyyyy) {
    const [, dd, mm, yyyy] = ddmmyyyy;
    const parsed = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function normalizeRecentBols(raw: any): IyRecentBol[] {
  const source = Array.isArray(raw?.recent_bols)
    ? raw.recent_bols
    : Array.isArray(raw?.recentBols)
      ? raw.recentBols
      : [];

  return source
    .map((entry: any) => {
      const dateRaw =
        typeof entry?.date_formatted === "string"
          ? entry.date_formatted
          : typeof entry?.date === "string"
            ? entry.date
            : typeof entry?.arrival_date === "string"
              ? entry.arrival_date
              : null;
      const dateObj = parseBolDateValue(dateRaw);

      // ImportYeti's raw BOL payload uses PascalCase (Country, HS_Code,
      // Shipper_Name, Notify_Party_Name, Master_Bill_of_Lading,
      // Product_Description, Weight_in_KG, Bill_of_Lading) plus a few
      // snake_case helpers (supplier_address_country, supplier_address_location,
      // company_address_country, country_code, supplier_address_country_code).
      // Downstream readers in CDPDetailsPanel / CDPSupplyChain expect
      // snake_case so we surface canonical fields here.
      const supplierName =
        routeValueToText(entry?.supplier) ??
        routeValueToText(entry?.supplier_name) ??
        routeValueToText(entry?.Shipper_Name) ??
        routeValueToText(entry?.shipper_basename) ??
        null;
      const supplierCountry =
        routeValueToText(entry?.supplier_address_country) ??
        routeValueToText(entry?.supplier_country) ??
        routeValueToText(entry?.shipper_country) ??
        routeValueToText(entry?.Country) ??
        null;
      const supplierCountryCode =
        routeValueToText(entry?.supplier_address_country_code) ??
        routeValueToText(entry?.country_code) ??
        null;
      const supplierLocation =
        routeValueToText(entry?.supplier_address_location) ??
        routeValueToText(entry?.supplier_location) ??
        null;
      const consigneeName =
        routeValueToText(entry?.company) ??
        routeValueToText(entry?.company_name) ??
        routeValueToText(entry?.Consignee_Name) ??
        routeValueToText(entry?.consignee_basename) ??
        null;
      const consigneeCountry =
        routeValueToText(entry?.company_address_country) ??
        routeValueToText(entry?.company_country) ??
        routeValueToText(entry?.destination_country) ??
        null;
      const consigneeCountryCode =
        routeValueToText(entry?.company_address_country_code) ??
        routeValueToText(entry?.destination_country_code) ??
        null;
      const consigneeLocation =
        routeValueToText(entry?.company_address_location) ??
        routeValueToText(entry?.company_location) ??
        null;
      const notifyParty =
        routeValueToText(entry?.notify_party) ??
        routeValueToText(entry?.notify_party_name) ??
        routeValueToText(entry?.Notify_Party_Name) ??
        null;
      const hsCode =
        (typeof entry?.hs_code === "string" && entry.hs_code) ||
        (typeof entry?.hsCode === "string" && entry.hsCode) ||
        (typeof entry?.HS_Code === "string" && entry.HS_Code) ||
        (typeof entry?.hts_code === "string" && entry.hts_code) ||
        (typeof entry?.commodity_code === "string" && entry.commodity_code) ||
        null;
      const productDescription =
        (typeof entry?.product_description === "string" && entry.product_description) ||
        (typeof entry?.Product_Description === "string" && entry.Product_Description) ||
        (typeof entry?.description === "string" && entry.description) ||
        (typeof entry?.commodity === "string" && entry.commodity) ||
        null;
      const masterBol =
        (typeof entry?.master_bill_of_lading_number === "string" &&
          entry.master_bill_of_lading_number) ||
        (typeof entry?.Master_Bill_of_Lading === "string" &&
          entry.Master_Bill_of_Lading) ||
        (typeof entry?.mbl === "string" && entry.mbl) ||
        null;
      const houseBol =
        (typeof entry?.house_bill_of_lading === "string" && entry.house_bill_of_lading) ||
        (typeof entry?.Bill_of_Lading === "string" && entry.Bill_of_Lading) ||
        (typeof entry?.bol_number === "string" && entry.bol_number) ||
        (typeof entry?.bol === "string" && entry.bol) ||
        null;
      const weightKg =
        coerceNumber(entry?.weight_kg) ??
        coerceNumber(entry?.Weight_in_KG) ??
        null;
      // SCAC = first 4 chars of master bill of lading. ImportYeti doesn't
      // ship a normalized carrier name; the SCAC is the closest signal we
      // can derive without a SCAC→carrier mapping table.
      const scac = (() => {
        if (typeof masterBol !== "string") return null;
        const prefix = masterBol.slice(0, 4).toUpperCase();
        return /^[A-Z]{4}$/.test(prefix) ? prefix : null;
      })();

      const origin =
        supplierLocation ??
        supplierCountry ??
        routeValueToText(entry?.origin) ??
        routeValueToText(entry?.origin_port) ??
        routeValueToText(entry?.shipper_country) ??
        routeValueToText(entry?.supplier_country) ??
        routeValueToText(entry?.origin_country) ??
        null;
      const destination =
        consigneeLocation ??
        consigneeCountry ??
        routeValueToText(entry?.destination) ??
        routeValueToText(entry?.destination_port) ??
        routeValueToText(entry?.company_country) ??
        routeValueToText(entry?.destination_country) ??
        null;
      const route =
        buildRouteLabel({
          route: entry?.route,
          origin,
          destination,
          origin_country: origin,
          destination_country: destination,
        }) ?? null;
      return {
        bolNumber: houseBol,
        date: dateRaw,
        dateObj,
        teu:
          coerceNumber(entry?.TEU) ??
          coerceNumber(entry?.teu) ??
          coerceNumber(entry?.total_teu) ??
          null,
        containersCount:
          coerceNumber(entry?.containers_count) ??
          coerceNumber(entry?.container_count) ??
          null,
        lcl:
          typeof entry?.lcl === "boolean"
            ? entry.lcl
            : typeof entry?.lcl === "string"
              ? entry.lcl.toLowerCase() === "true"
              : null,
        shippingCost:
          coerceNumber(entry?.shipping_cost) ??
          coerceNumber(entry?.est_spend_usd) ??
          null,
        supplier: supplierName,
        // alias surfaces so downstream `bol.shipper_name`, `bol.supplier_name`
        // case-insensitive readers all hit.
        supplier_name: supplierName,
        shipper_name: supplierName,
        supplierCountry,
        supplier_country: supplierCountry,
        shipper_country: supplierCountry,
        supplier_country_code: supplierCountryCode,
        origin_country: supplierCountry,
        company: consigneeName,
        company_name: consigneeName,
        companyCountry: consigneeCountry,
        company_country: consigneeCountry,
        company_country_code: consigneeCountryCode,
        notify_party: notifyParty,
        notify_party_name: notifyParty,
        hs_code: hsCode,
        hsCode,
        product_description: productDescription,
        description: productDescription,
        commodity: productDescription,
        master_bill_of_lading_number: masterBol,
        mbl: masterBol,
        master_bill_prefix: scac,
        mbl_prefix: scac,
        scac,
        carrier_name: scac,
        weight_kg: weightKg,
        origin,
        destination,
        route,
        raw: entry && typeof entry === "object" ? entry : {},
      } as any;
    })
    .filter((entry: IyRecentBol) => Boolean(entry.date || entry.route || entry.bolNumber));
}

function routeValueToText(value: any): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.toLowerCase() === "unknown") return null;
    return trimmed;
  }

  if (!value || typeof value !== "object") return null;

  const nestedDirect =
    routeValueToText(value?.label) ??
    routeValueToText(value?.name) ??
    routeValueToText(value?.value) ??
    routeValueToText(value?.display) ??
    routeValueToText(value?.location) ??
    routeValueToText(value?.city_name) ??
    routeValueToText(value?.port_name) ??
    routeValueToText(value?.port) ??
    routeValueToText(value?.city) ??
    routeValueToText(value?.state) ??
    routeValueToText(value?.province) ??
    routeValueToText(value?.country) ??
    routeValueToText(value?.country_name) ??
    routeValueToText(value?.countryCode) ??
    routeValueToText(value?.country_code);

  if (nestedDirect) return nestedDirect;

  const parts = [
    routeValueToText(value?.city ?? value?.origin_city ?? value?.destination_city),
    routeValueToText(value?.state ?? value?.origin_state ?? value?.destination_state),
    routeValueToText(value?.country ?? value?.country_name ?? value?.origin_country ?? value?.destination_country),
  ].filter((part, index, arr): part is string => Boolean(part) && arr.indexOf(part) === index);

  return parts.length ? parts.join(", ") : null;
}

function buildRouteSide(entry: any, side: "origin" | "destination"): string | null {
  const alt = side === "origin" ? "dest" : "origin";

  const direct =
    routeValueToText(entry?.[side]) ??
    routeValueToText(entry?.[`${side}_label`]) ??
    routeValueToText(entry?.[`${side}Label`]) ??
    routeValueToText(entry?.[`${side}_name`]) ??
    routeValueToText(entry?.[`${side}Name`]) ??
    routeValueToText(entry?.[`${side}_location`]) ??
    routeValueToText(entry?.[`${side}Location`]) ??
    routeValueToText(entry?.[`${side}_address`]) ??
    routeValueToText(entry?.[`${side}Address`]) ??
    routeValueToText(entry?.[`${side}_port`]) ??
    routeValueToText(entry?.[`${side}Port`]) ??
    routeValueToText(entry?.[`${side}_port_name`]) ??
    routeValueToText(entry?.[`${side}PortName`]) ??
    routeValueToText(entry?.[`${side}_city`]) ??
    routeValueToText(entry?.[`${side}City`]) ??
    routeValueToText(entry?.[`${side}_state`]) ??
    routeValueToText(entry?.[`${side}State`]) ??
    routeValueToText(entry?.[`${side}_province`]) ??
    routeValueToText(entry?.[`${side}Province`]) ??
    routeValueToText(entry?.[`${side}_country`]) ??
    routeValueToText(entry?.[`${side}Country`]) ??
    routeValueToText(entry?.[`${side}_country_name`]) ??
    routeValueToText(entry?.[`${side}CountryName`]) ??
    routeValueToText(entry?.[`${side}_country_code`]) ??
    routeValueToText(entry?.[`${side}CountryCode`]);

  if (direct) return direct;

  const city =
    routeValueToText(entry?.[`${side}_city`]) ??
    routeValueToText(entry?.[`${side}City`]);
  const state =
    routeValueToText(entry?.[`${side}_state`]) ??
    routeValueToText(entry?.[`${side}State`]) ??
    routeValueToText(entry?.[`${side}_province`]) ??
    routeValueToText(entry?.[`${side}Province`]);
  const country =
    routeValueToText(entry?.[`${side}_country`]) ??
    routeValueToText(entry?.[`${side}Country`]) ??
    routeValueToText(entry?.[`${side}_country_name`]) ??
    routeValueToText(entry?.[`${side}CountryName`]) ??
    routeValueToText(entry?.[`${side}_country_code`]) ??
    routeValueToText(entry?.[`${side}CountryCode`]);

  const parts = [city, state, country].filter(
    (part, index, arr): part is string => Boolean(part) && arr.indexOf(part) === index,
  );

  if (parts.length) return parts.join(", ");

  return (
    routeValueToText(entry?.[`${alt}_to_${side}`]) ??
    routeValueToText(entry?.[`${side}_from_${alt}`]) ??
    null
  );
}

function buildRouteLabel(entry: any): string | null {
  const explicitRoute =
    routeValueToText(entry?.route) ??
    routeValueToText(entry?.lane) ??
    routeValueToText(entry?.routeLabel) ??
    routeValueToText(entry?.route_label);

  if (explicitRoute && explicitRoute.includes("â")) return explicitRoute;

  const origin = buildRouteSide(entry, "origin");
  const destination = buildRouteSide(entry, "destination");

  if (origin && destination) return `${origin} â ${destination}`;
  if (explicitRoute) return explicitRoute;
  return null;
}

function normalizeTopRoutes(raw: any): IyRouteTopRoute[] {
  const source =
    raw?.routeKpis?.topRoutesLast12m ??
    raw?.top_routes ??
    raw?.topRoutes ??
    raw?.top_lanes ??
    [];
  if (!Array.isArray(source)) return [];
  return source
    .map((entry: any) => {
      const route = buildRouteLabel(entry);
      const shipments =
        coerceNumber(
          entry?.shipments ??
            entry?.total_shipments ??
            entry?.shipments_12m ??
            entry?.shipments12m ??
            entry?.count,
        ) ?? null;
      if (!route && shipments == null) return null;
      return {
        route: route || "Unknown â Unknown",
        shipments,
        teu: coerceNumber(entry?.teu ?? entry?.teu_12m) ?? null,
        fclShipments:
          coerceNumber(
            entry?.fclShipments ??
              entry?.fcl_shipments ??
              entry?.shipments_fcl ??
              entry?.fcl,
          ) ?? null,
        lclShipments:
          coerceNumber(
            entry?.lclShipments ??
              entry?.lcl_shipments ??
              entry?.shipments_lcl ??
              entry?.lcl,
          ) ?? null,
      };
    })
    .filter((value): value is IyRouteTopRoute => Boolean(value))
    .sort((a, b) => (b.shipments ?? 0) - (a.shipments ?? 0));
}

/**
 * The snapshot's `total_teu` and `routeKpis.teuLast12m` are sometimes
 * computed against a tiny sample (50 BOLs) and come back surprisingly low
 * (Superior Essex shows total_teu=9 against 44 12m shipments). When the
 * page would otherwise display a tiny TEU number that contradicts the
 * shipment count, prefer a derived value built from richer signals:
 *   1) sum of TEU across topRoutesLast12m entries
 *   2) avg_teu_per_month.12m × 12
 *   3) the original raw value (so we don't fabricate)
 */
function deriveTeuLast12m(
  raw: any,
  rawTeu: number | null,
  shipments12m: number | null,
  topRoutes: IyRouteTopRoute[],
): number | null {
  const candidates: Array<number | null> = [];
  candidates.push(rawTeu);
  const routeSum = topRoutes.reduce(
    (sum, r) => sum + (Number(r.teu) || 0),
    0,
  );
  if (routeSum > 0) candidates.push(routeSum);
  const avgPerMonth = (() => {
    const obj = raw?.avg_teu_per_month;
    if (!obj || typeof obj !== "object") return null;
    const v = Number((obj as any)["12m"] ?? (obj as any).twelve_m);
    return Number.isFinite(v) && v > 0 ? v * 12 : null;
  })();
  if (avgPerMonth) candidates.push(avgPerMonth);
  const avgPerShipment = (() => {
    const obj = raw?.avg_teu_per_shipment;
    if (!obj || typeof obj !== "object" || !shipments12m) return null;
    const v = Number((obj as any)["12m"] ?? (obj as any).twelve_m);
    return Number.isFinite(v) && v > 0 ? v * shipments12m : null;
  })();
  if (avgPerShipment) candidates.push(avgPerShipment);
  // Pick the largest credible value — the parser is biased low, never high.
  const numeric = candidates.filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0,
  );
  if (numeric.length === 0) return rawTeu ?? null;
  return Math.round(Math.max(...numeric));
}

function normalizeRouteKpis(raw: any): IyRouteKpis | null {
  if (raw?.routeKpis && typeof raw.routeKpis === "object") {
    const rawTopRoutes = Array.isArray(raw.routeKpis.topRoutesLast12m)
      ? raw.routeKpis.topRoutesLast12m
      : [];

    const normalizedTopRoutes = normalizeTopRoutes({
      routeKpis: { topRoutesLast12m: rawTopRoutes },
    });

    const topRoute =
      normalizedTopRoutes[0]?.route ??
      raw.routeKpis.topRouteLast12m ??
      null;

    const mostRecentRoute =
      raw.routeKpis.mostRecentRoute ??
      topRoute ??
      null;

    const shipments12m =
      coerceNumber(
        raw.routeKpis.shipmentsLast12m ??
          raw.routeKpis.shipments_last_12m ??
          raw.shipments_last_12m ??
          raw.shipments_12m,
      ) ?? null;
    const rawTeu12m =
      coerceNumber(
        raw.routeKpis.teuLast12m ??
          raw.routeKpis.teu_last_12m ??
          raw.teu_12m ??
          raw.teu12m,
      ) ?? null;
    const teuLast12m = deriveTeuLast12m(
      raw,
      rawTeu12m,
      shipments12m,
      normalizedTopRoutes,
    );

    return {
      shipmentsLast12m: shipments12m,
      teuLast12m,
      estSpendUsd12m:
        coerceNumber(
          raw.routeKpis.estSpendUsd12m ??
            raw.routeKpis.est_spend_usd ??
            raw.routeKpis.estSpend ??
            raw.est_spend_usd ??
            raw.estimated_spend_12m,
        ) ?? null,
      topRouteLast12m: topRoute,
      mostRecentRoute,
      sampleSize: coerceNumber(raw.routeKpis.sampleSize) ?? null,
      topRoutesLast12m: normalizedTopRoutes,
    };
  }

  const topRoutes = normalizeTopRoutes(raw);
  if (
    !topRoutes.length &&
    !raw?.total_shipments &&
    !raw?.shipments_12m &&
    !raw?.shipments_last_12m &&
    !raw?.teu_12m
  ) {
    return null;
  }

  const fallbackShipments12m =
    coerceNumber(
      raw.shipments_12m ?? raw.shipments_last_12m ?? raw.total_shipments,
    ) ?? null;
  const fallbackRawTeu =
    coerceNumber(raw.teu_12m ?? raw.teu12m ?? raw.total_teu) ?? null;
  return {
    shipmentsLast12m: fallbackShipments12m,
    teuLast12m: deriveTeuLast12m(
      raw,
      fallbackRawTeu,
      fallbackShipments12m,
      topRoutes,
    ),
    estSpendUsd12m:
      coerceNumber(
        raw.estSpendUsd12m ??
          raw.est_spend_usd ??
          raw.estimated_spend_12m ??
          raw.est_spend,
      ) ?? null,
    topRouteLast12m: topRoutes[0]?.route ?? null,
    mostRecentRoute:
      raw?.most_recent_route?.route ??
      raw?.most_recent_route?.label ??
      topRoutes[0]?.route ??
      null,
    sampleSize: coerceNumber(raw.sample_size ?? raw.sampleSize) ?? null,
    topRoutesLast12m: topRoutes,
  };
}

// Coarse mapping from HS chapter (first 2 digits of HS code) to a
// human-readable industry label. Sourced from the WCO HS-2022 chapter
// list. Only the chapters most common in containerized US imports are
// labeled — anything outside the map returns null so we never guess.
const HS_CHAPTER_INDUSTRY: Record<string, string> = {
  "08": "Agriculture (Fruit & Nuts)",
  "09": "Agriculture (Coffee, Tea, Spices)",
  "16": "Food & Beverage",
  "20": "Food & Beverage",
  "21": "Food & Beverage",
  "22": "Beverages",
  "27": "Energy & Petrochemicals",
  "29": "Chemicals",
  "30": "Pharmaceuticals",
  "33": "Beauty & Personal Care",
  "34": "Soap & Cleaning Products",
  "38": "Chemicals",
  "39": "Plastics",
  "40": "Rubber",
  "42": "Leather Goods",
  "44": "Wood Products",
  "48": "Paper & Pulp",
  "49": "Print & Publishing",
  "52": "Textiles (Cotton)",
  "54": "Textiles (Synthetics)",
  "61": "Apparel (Knit)",
  "62": "Apparel (Woven)",
  "63": "Home Textiles",
  "64": "Footwear",
  "68": "Building Materials",
  "69": "Ceramics",
  "70": "Glass",
  "72": "Metals (Iron & Steel)",
  "73": "Metals (Steel Articles)",
  "74": "Metals (Copper)",
  "76": "Metals (Aluminum)",
  "82": "Tools & Hardware",
  "83": "Hardware",
  "84": "Industrial Machinery",
  "85": "Electrical Equipment",
  "87": "Automotive",
  "90": "Medical & Optical Instruments",
  "94": "Furniture & Lighting",
  "95": "Toys & Sporting Goods",
  "96": "Consumer Goods",
};

function inferIndustryFromHs(profileData: any, recentBols: any[]): string | null {
  // Prefer an explicit hs_profile object when the proxy supplies one.
  const hsObj = profileData?.hs_profile;
  let primaryHs: string | null = null;
  if (hsObj && typeof hsObj === "object") {
    const top = hsObj.topHsChapter || (Array.isArray(hsObj.topChapters) ? hsObj.topChapters[0] : null);
    const code = top?.hsCode || top?.hs_code || top?.code || top?.chapter;
    if (typeof code === "string") primaryHs = code;
  }
  if (!primaryHs) {
    // Fall back to the most-frequent HS code across recent BOLs. We've
    // already canonicalized recentBols[].hs_code in normalizeRecentBols
    // so this works regardless of PascalCase upstream.
    const counts = new Map<string, number>();
    for (const bol of recentBols) {
      const code = (bol as any)?.hs_code;
      if (typeof code !== "string" || !code) continue;
      counts.set(code, (counts.get(code) || 0) + 1);
    }
    if (counts.size > 0) {
      const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
      primaryHs = sorted[0][0];
    }
  }
  if (!primaryHs) return null;
  const chapter = String(primaryHs).slice(0, 2);
  return HS_CHAPTER_INDUSTRY[chapter] ?? null;
}

function normalizeCompanyProfile(
  rawProfile: any,
  companyKey: string,
): IyCompanyProfile {
  const profileData = rawProfile?.data ?? rawProfile ?? {};
  const companyId = ensureCompanyKey(
    profileData.company_id ?? profileData.companyKey ?? companyKey,
  );
  const profileKey = ensureCompanyKey(profileData.key ?? companyId);

  const routeKpis = normalizeRouteKpis(profileData);
  const timeSeries = normalizeTimeSeries(profileData);
  const recentBols = normalizeRecentBols(profileData);
  const containers = normalizeContainers(profileData);
  const topSuppliers = normalizeTopSuppliers(profileData);
  const yearMetrics = buildYearMetricsFromSnapshot(profileData);
  // Build a rich container profile from the snapshot's `containers`
  // array. Snapshot stores 30+ container types with length / shipments_12m
  // / teu — but the legacy normalizer never surfaced it, so the right rail
  // and supply-chain Container Profile card stayed empty.
  const derivedContainerProfile = deriveContainerProfileFromSnapshot(profileData);
  // Derive industry from the dominant HS chapter when explicit firmographic
  // industry is missing. Fed by either an explicit hs_profile object or the
  // most-frequent BOL HS code. Coarse but useful — Plastics, Machinery,
  // Electronics, etc. populate without requiring a Lusha/Apollo enrichment.
  const explicitIndustry =
    (typeof profileData.industry === "string" && profileData.industry) ||
    null;
  const inferredIndustry = explicitIndustry
    ? null
    : inferIndustryFromHs(profileData, recentBols);

  const websiteValue = typeof profileData.website === "string" ? profileData.website : null;
  const domainValue =
    profileData.domain ??
    (websiteValue
      ? (() => {
          try {
            const parsed = new URL(
              websiteValue.startsWith("http") ? websiteValue : `https://${websiteValue}`,
            );
            return parsed.hostname.replace(/^www\./i, "");
          } catch {
            return null;
          }
        })()
      : null);

  const phoneCandidate =
    profileData.phoneNumber ??
    profileData.phone ??
    profileData.phone_number ??
    profileData.company_phone ??
    null;

  const spendCoveragePct =
    coerceNumber(
      profileData.est_spend_coverage_pct ??
      profileData.spend_coverage_pct ??
      profileData.coverage_pct
    ) ?? null;

  const rawSpend12m =
    coerceNumber(
      profileData.est_spend_usd_12m ??
      profileData.est_spend_12m ??
      profileData.est_spend_usd ??
      profileData.estimated_spend_12m ??
      profileData.spend_12m
    ) ?? null;

  const benchmarkSpend12m = estimateSpendFromBenchmark({
    shipmentsLast12m:
      coerceNumber(profileData.shipments_last_12m) ??
      coerceNumber(profileData.shipments_12m) ??
      routeKpis?.shipmentsLast12m ??
      null,
    teuLast12m:
      coerceNumber(profileData.teu_last_12m) ??
      coerceNumber(profileData.teu_12m) ??
      routeKpis?.teuLast12m ??
      null,
    routeKpis,
    profileData,
  });

  const finalSpend12m =
    rawSpend12m != null && rawSpend12m > 0 && (spendCoveragePct == null || spendCoveragePct >= 60)
      ? rawSpend12m
      : benchmarkSpend12m;

  return {
    key: profileKey,
    companyId,
    name:
      typeof profileData.name === "string"
        ? profileData.name
        : typeof profileData.title === "string"
          ? profileData.title
          : profileKey,
    title:
      typeof profileData.title === "string"
        ? profileData.title
        : typeof profileData.name === "string"
          ? profileData.name
          : profileKey,
    domain: domainValue,
    website: websiteValue,
    phoneNumber: typeof phoneCandidate === "string" ? phoneCandidate : null,
    phone:
      typeof phoneCandidate === "string"
        ? phoneCandidate
        : profileData.phone ??
            profileData.phone_number ??
            profileData.company_phone ??
            null,
    address: profileData.address ?? profileData.company_address ?? null,
    countryCode:
      profileData.country_code ??
      profileData.countryCode ??
      profileData.country ??
      null,
    country:
      profileData.country ??
      null,
    lastShipmentDate:
      profileData.last_shipment_date ??
      profileData.lastShipment ??
      profileData.lastShipmentDate ??
      null,
    estSpendUsd12m: finalSpend12m,
    estSpendCoveragePct: spendCoveragePct,
    estSpendUsd:
      coerceNumber(
        profileData.est_spend_all_time ??
          profileData.total_shipping_cost_all_time ??
          profileData.est_spend_usd ??
          profileData.est_spend ??
          profileData.totalShippingCost,
      ) ?? null,
    estSpendAllTime: coerceNumber(profileData.est_spend_all_time) ?? null,
    totalShipments:
      coerceNumber(profileData.shipments_last_12m ?? profileData.shipments_12m ?? profileData.total_shipments) ?? null,
    totalShipmentsAllTime:
      coerceNumber(profileData.total_shipments_all_time ?? profileData.total_shipments) ?? null,
    totalTeuAllTime:
      coerceNumber(profileData.total_teu_all_time ?? profileData.total_teu) ?? null,
    latestYearShipments: yearMetrics.latestYearShipments,
    latestYearTeu: yearMetrics.latestYearTeu,
    currentYearShipments: yearMetrics.currentYearShipments,
    currentYearTeu: yearMetrics.currentYearTeu,
    topContainerLength:
      profileData.top_container_length ??
      profileData.topContainerLength ??
      derivedContainerProfile?.topContainerLength ??
      null,
    topContainerCount:
      coerceNumber(profileData.top_container_count ?? profileData.topContainerCount) ?? null,
    topContainerShipments:
      coerceNumber(profileData.top_container_shipments ?? profileData.topContainerShipments) ?? null,
    topContainerTeu:
      coerceNumber(profileData.top_container_teu ?? profileData.topContainerTeu) ?? null,
    industry: explicitIndustry ?? inferredIndustry ?? null,
    routeKpis,
    timeSeries,
    recentBols,
    containers,
    topSuppliers,
    // v200 passthrough for CDPDetailsPanel + CDPSupplyChain rich panels
    topCarriers: Array.isArray((profileData as any).carrier_mix?.carriers)
      ? (profileData as any).carrier_mix.carriers
      : (Array.isArray((profileData as any).top_carriers) ? (profileData as any).top_carriers : null),
    topForwarders: Array.isArray((profileData as any).service_provider_mix?.forwarders)
      ? (profileData as any).service_provider_mix.forwarders
      : (Array.isArray((profileData as any).top_forwarders) ? (profileData as any).top_forwarders : null),
    topModes: (() => {
      const cp = (profileData as any).container_profile;
      if (!cp) return null;
      const fcl = cp.fcl?.shipmentShare ?? null;
      const lcl = cp.lcl?.shipmentShare ?? null;
      const out: Array<{ mode: string; count?: number }> = [];
      if (fcl != null) out.push({ mode: `FCL ${Math.round(fcl)}%`, count: cp.fcl?.shipments ?? undefined });
      if (lcl != null) out.push({ mode: `LCL ${Math.round(lcl)}%`, count: cp.lcl?.shipments ?? undefined });
      return out.length ? out : null;
    })(),
    hsProfile: (profileData as any).hs_profile ?? null,
    containerProfile:
      (profileData as any).container_profile ??
      (derivedContainerProfile
        ? {
            byLength: derivedContainerProfile.byLength.map((b) => ({
              length: b.length,
              shipments: b.shipments_12m || b.shipments,
              teu: b.teu,
            })),
            containerTypes: derivedContainerProfile.containerTypes.map((t) => ({
              isoCode: t.isoCode,
              type: t.isoCode,
              group: t.group,
              length: t.length,
              shipments: t.shipments_12m || t.shipments,
              count: t.count,
              teu: t.teu,
            })),
            dominantContainer: derivedContainerProfile.dominantContainer,
            fcl: containers ? { shipments: containers.fclShipments12m ?? 0 } : null,
            lcl: containers ? { shipments: containers.lclShipments12m ?? 0 } : null,
          }
        : null),
    serviceProviderMix: (profileData as any).service_provider_mix ?? null,
    carrierMix: (profileData as any).carrier_mix ?? null,
    monthly_shipments: Array.isArray(profileData.monthly_shipments) ? profileData.monthly_shipments : undefined,
    time_series: profileData.time_series,
    monthly_volumes: profileData.monthly_volumes,
    recent_bols: Array.isArray(profileData.recent_bols) ? profileData.recent_bols : undefined,
    monthly_totals: Array.isArray(profileData.monthly_totals) ? profileData.monthly_totals : undefined,
    yearly_totals: Array.isArray(profileData.yearly_totals) ? profileData.yearly_totals : undefined,
    container_lengths_breakdown: Array.isArray(profileData.container_lengths_breakdown) ? profileData.container_lengths_breakdown : undefined,
    containers_load: profileData.containers_load,
    top_routes: profileData.top_routes,
    most_recent_route: profileData.most_recent_route,
    suppliers_sample: profileData.suppliers_sample,
    // Full ImportYeti suppliers_table (rich per-supplier detail: address, TEU,
    // share %, HS chapters, monthly history, other buyers). Preserved verbatim
    // so the Suppliers tab can surface real detail instead of name-only rows.
    suppliers_table:
      (Array.isArray(profileData.suppliers_table) && profileData.suppliers_table) ||
      (Array.isArray(profileData?.raw_payload?.data?.suppliers_table) &&
        profileData.raw_payload.data.suppliers_table) ||
      (Array.isArray(profileData?.raw?.data?.suppliers_table) &&
        profileData.raw.data.suppliers_table) ||
      undefined,
    fcl_shipments_all_time: coerceNumber(profileData.fcl_shipments_all_time),
    lcl_shipments_all_time: coerceNumber(profileData.lcl_shipments_all_time),
    fcl_shipments_perc: coerceNumber(profileData.fcl_shipments_perc),
    lcl_shipments_perc: coerceNumber(profileData.lcl_shipments_perc),
  };
}
/**
 * Phase 2.1: Public export for normalizing ImportYeti snapshot data into IyCompanyProfile.
 * Accepts raw snapshot data and ensures all KPI fields are properly populated.
 * Returns normalized profile with routeKpis, timeSeries, containers, and all other fields.
 */
export function normalizeIyCompanyProfile(
  rawSnapshot: any,
  companyKey?: string,
): IyCompanyProfile {
  const snapshot = rawSnapshot?.snapshot ?? rawSnapshot;
  const companyId = ensureCompanyKey(
    snapshot?.company_id ??
      snapshot?.companyId ??
      snapshot?.key ??
      companyKey ??
      "unknown"
  );

  const totalShipmentsAllTime =
    snapshot?.containers_count ??
    snapshot?.total_shipments ??
    snapshot?.totalShipments ??
    0;

  const shipmentsLast12m =
    snapshot?.shipments_last_12m ??
    snapshot?.shipments_12m ??
    snapshot?.shipments12m ??
    0;

  const totalTeuAllTime =
    snapshot?.total_teu ??
    snapshot?.teu_total ??
    snapshot?.teuAllTime ??
    0;

  const teuLast12m =
    snapshot?.teu_12m ??
    snapshot?.teuLast12m ??
    totalTeuAllTime;

  const estSpendUsd12m =
    snapshot?.est_spend ??
    snapshot?.est_spend_usd ??
    snapshot?.estimated_spend_12m ??
    0;

  const mergedData = {
    ...snapshot,
    monthly_shipments: Array.isArray(snapshot?.monthly_shipments) ? snapshot.monthly_shipments : undefined,
    monthly_volumes: snapshot?.monthly_volumes,
    recent_bols: Array.isArray(snapshot?.recent_bols) ? snapshot.recent_bols : undefined,
    time_series: snapshot?.time_series ?? snapshot?.monthly_volumes,
    // Preserve the provider's all-time split; trailing-year counts have a
    // different scope and must not be substituted into this field.
    containers_load: snapshot?.containers_load,
    company_id: companyId,
    key: companyId,

    // Preserve ALL-TIME totals for summary/header cards
    total_shipments: totalShipmentsAllTime,
    containers_count: totalShipmentsAllTime,
    total_teu: totalTeuAllTime,

    // Keep 12m KPI values separate
    shipments_12m: shipmentsLast12m,
    shipments_last_12m: shipmentsLast12m,
    teu_12m: teuLast12m,
    est_spend_usd: estSpendUsd12m,
    est_spend_usd_12m: estSpendUsd12m,
    est_spend_coverage_pct:
      snapshot?.est_spend_coverage_pct ??
      snapshot?.spend_coverage_pct ??
      null,
    last_shipment_date: snapshot?.last_shipment_date,

    routeKpis: snapshot?.routeKpis ?? snapshot?.route_kpis_12m ?? {
      shipmentsLast12m,
      teuLast12m,
      estSpendUsd12m,
      topRouteLast12m:
        snapshot?.route_kpis?.topRouteLast12m ??
        snapshot?.route_kpis?.top_route_last_12m ??
        snapshot?.top_routes?.[0]?.route ??
        null,
      mostRecentRoute:
        snapshot?.route_kpis?.mostRecentRoute ??
        snapshot?.most_recent_route?.route ??
        null,
      sampleSize:
        snapshot?.route_kpis?.sampleSize ??
        snapshot?.recent_bols?.length ??
        null,
      topRoutesLast12m:
        snapshot?.route_kpis?.topRoutesLast12m ??
        snapshot?.top_routes ??
        [],
    },
  };

  return normalizeCompanyProfile(mergedData, companyId);
}

async function requestIyCompanyProfile({
  companyKey,
  query,
  userGoal,
  forceRefresh,
}: {
  companyKey: string;
  query?: string;
  userGoal?: string;
  /**
   * When true, asks importyeti-proxy to bypass its 30-day snapshot
   * cache and pull fresh upstream data. Required by the manual
   * "Refresh Intel" button. Burns one company_profile_view quota
   * credit per call (admins bypass server-side). Defaults to false so
   * cache-driven page loads stay free.
   */
  forceRefresh?: boolean;
}): Promise<{ companyProfile: IyCompanyProfile; enrichment: any | null }> {
  const normalizedSlug = normalizeCompanyIdToSlug(companyKey);
  if (!normalizedSlug) {
    throw new Error("getIyCompanyProfile: company key is required");
  }

  if (isDevMode()) {
    return devGetCompanyProfile(normalizedSlug);
  }

  let data: any = null;
  let error: any = null;

  // Single call only. The old "fallback" retry with action:"company" hit the
  // EXACT same server handler (companyProfile/company both route to
  // handleCompanyProfileAction), so any 404/error — e.g. an Explorer row
  // whose slug was guessed from the company name and doesn't exist on
  // ImportYeti — fired a second identical upstream request: double the paid
  // IY spend and double the latency for the same failure.
  const primaryCall = await supabase.functions.invoke(
    "importyeti-proxy",
    {
      body: {
        action: forceRefresh ? "refresh" : "companyProfile",
        company_id: normalizedSlug,
        refresh: forceRefresh ? true : undefined,
      },
    }
  );

  data = primaryCall.data;
  error = primaryCall.error;

  if (error) {
    console.error("ImportYeti companyProfile error:", error);
    // supabase-js wraps non-2xx in FunctionsHttpError whose `.context`
    // is the underlying Response. Pull the structured body so callers
    // can route LIMIT_EXCEEDED to the upgrade modal and 5xx to a retry
    // toast — not the generic "Edge Function returned a non-2xx status
    // code" message that supabase-js attaches to `error.message`.
    let code: string | null = null;
    let bodyMsg: string | null = null;
    let gateBody: any = null;
    try {
      if (data && typeof data === "object") {
        code = (data as any)?.code || null;
        bodyMsg = (data as any)?.message || (data as any)?.error || null;
        gateBody = data;
      }
      if (!code) {
        const ctx: any = (error as any)?.context;
        // `.context` is sometimes the Response itself, sometimes
        // `{ response: Response }`. Support both.
        const responseCandidate =
          typeof ctx?.clone === "function" ? ctx : ctx?.response;
        const cloned = responseCandidate?.clone?.();
        if (cloned) {
          const body = await cloned.json().catch(() => null);
          if (body && typeof body === "object") {
            code = body?.code || code;
            bodyMsg = body?.message || body?.error || bodyMsg;
            gateBody = body;
          }
        }
      }
    } catch {
      /* non-JSON body — fall through */
    }

    if (code === "LIMIT_EXCEEDED") {
      const thrown: any = new Error(
        bodyMsg ||
          "Monthly profile refresh limit reached. Upgrade to refresh more frequently.",
      );
      thrown.code = "LIMIT_EXCEEDED";
      // Attach the structured gate payload under both `gate` (existing
      // callers like CompanyProfileV2.handleManualRefreshClick) and
      // `limit` (the canonical UpgradeRequiredInline shape).
      thrown.gate = gateBody;
      thrown.limit = gateBody;
      throw thrown;
    }

    const status = Number(
      (error as any)?.context?.status ??
        (error as any)?.context?.response?.status ??
        0,
    );
    if (status >= 500) {
      const thrown: any = new Error(
        "Refresh temporarily unavailable. Try again in a few minutes.",
      );
      thrown.code = "TEMPORARY";
      thrown.gate = gateBody;
      throw thrown;
    }

    const thrown: any = new Error(
      `getIyCompanyProfile failed: ${bodyMsg || error.message || "Unknown error"}`,
    );
    thrown.code = code;
    thrown.gate = gateBody;
    throw thrown;
  }

  if (!data || !(data.companyProfile || data.company)) {
    throw new Error("getIyCompanyProfile returned no profile");
  }

  // Support both old companyProfile shape and new canonical shape (via compat snapshot field)
  const profileSource = data.companyProfile ?? data.snapshot;
  const companyProfile = normalizeCompanyProfile(profileSource, normalizedSlug);

  return {
    companyProfile,
    enrichment: data?.enrichment ?? null,
  };
}

// Search pre-warm and CompanyProfileV2 can mount concurrently for the same
// shipper. Coalesce their identical cache-driven requests, then remove the
// entry on completion so later visits can check fresher cached data.
// Explicit paid refreshes are never deduplicated.
const pendingIyProfiles = new Map<string, Promise<{ companyProfile: IyCompanyProfile; enrichment: any | null }>>();

export function getIyCompanyProfile(input: {
  companyKey: string;
  query?: string;
  userGoal?: string;
  forceRefresh?: boolean;
}): Promise<{ companyProfile: IyCompanyProfile; enrichment: any | null }> {
  const key = normalizeCompanyIdToSlug(input.companyKey);
  if (!key) return Promise.reject(new Error("getIyCompanyProfile: company key is required"));
  if (input.forceRefresh || input.query || input.userGoal) return requestIyCompanyProfile(input);
  const pending = pendingIyProfiles.get(key);
  if (pending) return pending;
  const run = requestIyCompanyProfile(input).finally(() => {
    if (pendingIyProfiles.get(key) === run) pendingIyProfiles.delete(key);
  });
  pendingIyProfiles.set(key, run);
  return run;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cache-first Company Search
// ─────────────────────────────────────────────────────────────────────────────
//
// Every live ImportYeti Company-Search call bills a `company_search` credit.
// But the proxy already writes up to 25 hits of every search into
// lit_company_index (free), and lit_company_search_results holds richer KPIs
// for previously-viewed companies. So a repeat search for a name we've seen
// before can be served entirely from Supabase — ZERO IY credits.
//
// Strategy: searchShippers() FIRST queries the cache by name (ILIKE). If we
// get a usable match, we return it WITHOUT touching the proxy. We only fall
// through to the paid live call on a cache MISS or an explicit
// `forceRefresh: true` ("Refresh from ImportYeti" affordance in the UI).

// Build an IyShipperHit from a lit_company_index row (+ optional KPI overlay
// from lit_company_search_results), matching the shape the proxy returns so
// downstream normalization (normalizeCompanySearchResults / overlay) is
// unchanged.
function cacheRowToHit(idx: any, kpi: any | null): IyShipperHit {
  const slug = normalizeCompanyIdToSlug(idx.company_id || idx.company_name || "");
  const name = kpi?.company_name || idx.company_name || slug;
  const website = kpi?.website ?? idx.website ?? null;
  const countryCode = kpi?.country_code ?? idx.country ?? null;
  return {
    key: `company/${slug}`,
    companyId: slug,
    companyKey: slug,
    name,
    title: name,
    domain: website ? String(website).replace(/^https?:\/\//i, "") : null,
    website: website ? `https://${String(website).replace(/^https?:\/\//i, "")}` : null,
    address: kpi?.city ?? idx.city ?? null,
    city: kpi?.city ?? idx.city ?? null,
    state: null,
    country: countryCode === "US" ? "United States" : countryCode === "CA" ? "Canada" : (countryCode ?? null),
    countryCode: countryCode ?? null,
    totalShipments: coerceNumber(kpi?.total_shipments) ?? coerceNumber(idx.total_shipments) ?? 0,
    shipmentsLast12m: coerceNumber(kpi?.latest_year_shipments) ?? coerceNumber(idx.latest_year_shipments) ?? null,
    teusLast12m: coerceNumber(kpi?.latest_year_teu) ?? coerceNumber(idx.latest_year_teu) ?? coerceNumber(idx.total_teu) ?? null,
    mostRecentShipment: kpi?.last_shipment_date ?? idx.last_shipment_date ?? null,
    lastShipmentDate: kpi?.last_shipment_date ?? idx.last_shipment_date ?? null,
    latestYearShipments: coerceNumber(kpi?.latest_year_shipments) ?? coerceNumber(idx.latest_year_shipments) ?? null,
    latestYearTeu: coerceNumber(kpi?.latest_year_teu) ?? coerceNumber(idx.latest_year_teu) ?? null,
    currentYearShipments: coerceNumber(kpi?.latest_year_shipments) ?? coerceNumber(idx.latest_year_shipments) ?? null,
    currentYearTeu: coerceNumber(kpi?.latest_year_teu) ?? coerceNumber(idx.latest_year_teu) ?? null,
    topContainerLength: kpi?.top_container_length ?? idx.top_container_length ?? null,
    fclShipments12m: coerceNumber(kpi?.fcl_shipments) ?? coerceNumber(idx.fcl_shipments) ?? null,
    lclShipments12m: coerceNumber(kpi?.lcl_shipments) ?? coerceNumber(idx.lcl_shipments) ?? null,
    topSuppliers: [],
  };
}

// Query the Supabase cache for a name. Returns null on miss so the caller
// falls through to the paid live call. Never throws — a cache error is a miss.
async function searchShippersFromCache(
  q: string,
  page: number,
  pageSize: number,
): Promise<IySearchResponse | null> {
  try {
    const like = `%${q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
    const from = (page - 1) * pageSize;
    const { data: idxRows, error: idxErr } = await supabase
      .from("lit_company_index")
      .select(
        "company_id, company_name, country, city, last_shipment_date, total_shipments, total_teu, " +
        "latest_year, latest_year_shipments, latest_year_teu, top_container_length, " +
        "fcl_shipments, lcl_shipments, website, country_code",
      )
      .or(`company_name.ilike.${like},company_id.ilike.${like}`)
      .order("total_shipments", { ascending: false, nullsFirst: false })
      .range(from, from + pageSize - 1);

    if (idxErr || !Array.isArray(idxRows) || idxRows.length === 0) return null;

    // Overlay richer KPIs from lit_company_search_results by slug.
    const slugs = Array.from(
      new Set(idxRows.map((r: any) => normalizeCompanyIdToSlug(r.company_id || r.company_name || "")).filter(Boolean)),
    );
    let kpiMap = new Map<string, any>();
    if (slugs.length > 0) {
      const { data: kpiRows } = await supabase
        .from("lit_company_search_results")
        .select("*")
        .in("company_id", slugs);
      kpiMap = new Map(
        (Array.isArray(kpiRows) ? kpiRows : []).map((r: any) => [
          normalizeCompanyIdToSlug(r.company_id),
          r,
        ]),
      );
    }

    const results = idxRows.map((r: any) =>
      cacheRowToHit(r, kpiMap.get(normalizeCompanyIdToSlug(r.company_id || r.company_name || "")) ?? null),
    );

    // Total = count of matches in the cache (best-effort; head count).
    let total = results.length;
    try {
      const { count } = await supabase
        .from("lit_company_index")
        .select("company_id", { count: "exact", head: true })
        .or(`company_name.ilike.${like},company_id.ilike.${like}`);
      if (typeof count === "number") total = count;
    } catch { /* keep page-length total */ }

    return {
      ok: true,
      results,
      total,
      meta: { q, page, pageSize },
    };
  } catch (err) {
    console.warn("[searchShippers] cache lookup failed (will try live):", err);
    return null;
  }
}

// Records a `company_search` ledger row for a search that was served from the
// client-side cache (and therefore never hit importyeti-proxy's search path).
// consume_usage is service-role only, so the write has to go through an edge
// function — we reuse importyeti-proxy's existing search instrumentation via
// the `measureOnly` flag, which logs the ledger row and returns WITHOUT any
// paid ImportYeti upstream call. Best-effort: callers fire-and-forget this.
async function logCompanySearchMeasurement(q: string, page: number): Promise<void> {
  const headers = await getAuthHeaders();
  await fetch(`${SUPABASE_URL}/functions/v1/importyeti-proxy`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "search",
      q,
      page,
      pageSize: 1,
      measureOnly: true,
    }),
  });
}

export async function searchShippers(
  params: { q: string; page?: number; pageSize?: number; forceRefresh?: boolean },
  signal?: AbortSignal,
): Promise<IySearchResponse> {
  const q = typeof params.q === "string" ? params.q.trim() : "";
  const page = Math.max(
    1,
    Number.isFinite(Number(params.page)) ? Number(params.page) : 1,
  );
  const pageSize = Math.max(
    1,
    Math.min(
      100,
      Number.isFinite(Number(params.pageSize)) ? Number(params.pageSize) : 25,
    ),
  );
  const forceRefresh = params.forceRefresh === true;

  if (!q) {
    return {
      ok: true,
      results: [],
      total: 0,
      meta: { q, page, pageSize },
    };
  }

  if (isDevMode()) {
    return devSearchShippers({ q, page, pageSize });
  }

  // Cache-first: serve previously-searched companies from Supabase with ZERO
  // ImportYeti credits. Only a cache miss OR an explicit refresh hits the
  // paid live endpoint below.
  if (!forceRefresh) {
    const cached = await searchShippersFromCache(q, page, pageSize);
    if (cached && cached.results.length > 0) {
      // METERING (2026-08-14): cache hits are served entirely client-side and
      // never reach importyeti-proxy, so the search would go UNCOUNTED — this
      // is exactly why `company_search` stopped writing to lit_usage_ledger on
      // 2026-08-06 once the cache warmed up. Fire a measureOnly ledger write so
      // the search is still recorded (feeds the Searches meter + admin "last
      // company search"). Search is free, so this only LOGS — the proxy skips
      // the paid upstream path when measureOnly is set. Fire-and-forget: never
      // awaited, never blocks or fails the search on a metering hiccup.
      void logCompanySearchMeasurement(q, page).catch(() => undefined);
      return { ...cached, meta: { ...cached.meta, q, page, pageSize, cache: true } as any };
    }
  }

  const headers = await getAuthHeaders();

  const res = await fetch(
    `${SUPABASE_URL}/functions/v1/importyeti-proxy`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "search",
        q,
        page,
        pageSize,
      }),
      signal,
    }
  );

  const data = await res.json().catch(() => null);

  // Surface LIMIT_EXCEEDED so callers can route to the upgrade modal
  // instead of swallowing it into a generic "Search failed" toast.
  if (res.status === 403 && data?.code === "LIMIT_EXCEEDED") {
    const err: any = new Error(data.message || "Search limit reached");
    err.code = "LIMIT_EXCEEDED";
    err.limitExceeded = data;
    throw err;
  }

  const error = !res.ok
    ? { message: data?.error || `HTTP ${res.status}` }
    : null;

  if (error) {
    console.error("ImportYeti search error:", error);
    throw new Error(`Search failed: ${error.message || "Unknown error"}`);
  }

  const base = coerceIySearchResponse(data, { q, page, pageSize });

  // Honest-degradation passthrough: coerceIySearchResponse strips fields it
  // doesn't know about, so re-attach the edge fn's degraded metadata (local
  // index fallback due to quota / kill-switch / upstream error) explicitly.
  const degradedFields: Partial<IySearchResponse> =
    data?.degraded === true
      ? {
          degraded: true,
          degraded_reason: (data?.degraded_reason ??
            "upstream_error") as IySearchDegradedReason,
          ...(data?.quota &&
          Number.isFinite(Number(data.quota.cap)) &&
          Number.isFinite(Number(data.quota.used))
            ? { quota: { cap: Number(data.quota.cap), used: Number(data.quota.used) } }
            : {}),
        }
      : {};

  const companyIds = Array.from(
    new Set(
      base.results
        .map((hit: any) =>
          normalizeCompanyIdToSlug(
            hit.companyId || hit.companyKey || hit.key || ""
          )
        )
        .filter(Boolean)
    )
  );

  if (companyIds.length > 0) {
    const { data: kpiRows, error: kpiError } = await supabase
      .from("lit_company_search_results")
      .select("*")
      .in("company_id", companyIds);

    if (kpiError) {
      console.warn("KPI overlay failed:", kpiError);
      return {
        ...base,
        ...degradedFields,
        results: base.results,
      };
    }

    const kpiMap = new Map(
      (Array.isArray(kpiRows) ? kpiRows : []).map((row: any) => [
        normalizeCompanyIdToSlug(row.company_id),
        row,
      ])
    );

    // A3: stamp a real Origin → Destination onto each hit from the snapshot's
    // route_kpis.topRouteLast12m. Cheap index-backed batch query on the same
    // slugs; companies without a snapshot stay null and render "—" (no fake).
    let laneMap = new Map<string, string | null>();
    try {
      const { data: laneRows } = await supabase
        .from("lit_importyeti_company_snapshot")
        .select("company_id, parsed_summary")
        .in("company_id", companyIds);
      laneMap = new Map(
        (Array.isArray(laneRows) ? laneRows : []).map((r: any) => [
          normalizeCompanyIdToSlug(r.company_id),
          r?.parsed_summary?.route_kpis?.topRouteLast12m ?? null,
        ])
      );
    } catch (laneErr) {
      console.warn("lane overlay failed (non-fatal):", laneErr);
    }

    const mergedResults = base.results.map((hit: any) => {
      const slug = normalizeCompanyIdToSlug(
        hit.companyId || hit.companyKey || hit.key || ""
      );
      const kpiRow = kpiMap.get(slug);
      const primaryRouteSummary =
        laneMap.get(slug) ?? hit.primaryRouteSummary ?? null;

      if (!kpiRow) return { ...hit, primaryRouteSummary };

      return {
        ...hit,
        primaryRouteSummary,
        totalShipments:
          coerceNumber(kpiRow.total_shipments) ?? hit.totalShipments,
        shipmentsLast12m:
          coerceNumber(kpiRow.latest_year_shipments) ?? hit.shipmentsLast12m,
        teusLast12m:
          coerceNumber(kpiRow.latest_year_teu) ?? hit.teusLast12m,
        lastShipmentDate: kpiRow.last_shipment_date ?? hit.lastShipmentDate,
        mostRecentShipment:
          kpiRow.last_shipment_date ?? hit.mostRecentShipment,
        latestYearShipments:
          coerceNumber(kpiRow.latest_year_shipments) ?? hit.latestYearShipments,
        latestYearTeu:
          coerceNumber(kpiRow.latest_year_teu) ?? hit.latestYearTeu,
        currentYearShipments:
          coerceNumber(kpiRow.latest_year_shipments) ?? hit.currentYearShipments,
        currentYearTeu:
          coerceNumber(kpiRow.latest_year_teu) ?? hit.currentYearTeu,
        topContainerLength: kpiRow.top_container_length ?? hit.topContainerLength,
        fclShipments12m:
          coerceNumber(kpiRow.fcl_shipments) ?? hit.fclShipments12m,
        lclShipments12m:
          coerceNumber(kpiRow.lcl_shipments) ?? hit.lclShipments12m,
        country: kpiRow.country ?? hit.country,
        countryCode: kpiRow.country_code ?? hit.countryCode,
        website:
          kpiRow.website && kpiRow.website.trim()
            ? `https://${String(kpiRow.website).replace(/^https?:\/\//i, "")}`
            : hit.website,
        domain: kpiRow.website ?? hit.domain,
        address: kpiRow.city ?? hit.address,
        city: kpiRow.city ?? hit.city,
        name: kpiRow.company_name ? kpiRow.company_name : hit.name,
        title: kpiRow.company_name ? kpiRow.company_name : hit.title,
      };
    });

    return {
      ...base,
      ...degradedFields,
      results: mergedResults,
    };
  }

  return {
    ...base,
    ...degradedFields,
    results: base.results,
  };
}

export const searchIyShippers = searchShippers;

function mapIyRowsToShipments(rows: any[]): ShipmentLite[] {
  return rows.map((row) => {
    const normalized = normalizeIYShipment(row);
    return {
      ...normalized,
      origin_port: row?.origin_port ?? row?.origin ?? row?.Origin_Port ?? null,
      destination_port:
        row?.destination_port ??
        row?.destination ??
        row?.Destination_Port ??
        null,
      origin_country_code:
        row?.origin_country_code ??
        row?.origin_country ??
        row?.Origin_Country_Code ??
        null,
      dest_country_code:
        row?.dest_country_code ??
        row?.dest_country ??
        row?.Destination_Country_Code ??
        null,
      mode: row?.mode ?? row?.transport_mode ?? row?.Mode ?? null,
    };
  });
}

export function deriveContactFromBol(bol: IyBolDetail): IyCompanyContact {
  const phone =
    bol.company_main_phone_number ??
    bol.company_contact_info?.phone_numbers?.[0] ??
    bol.notify_party_contact_info?.phone_numbers?.[0];
  const email =
    bol.company_contact_info?.emails?.[0] ??
    bol.notify_party_contact_info?.emails?.[0];

  let website = bol.company_website ?? undefined;
  if (website) {
    website = website.trim();
    if (!website) {
      website = undefined;
    }
  }
  if (!website && email && email.includes("@")) {
    const [, domainPart] = email.split("@");
    if (domainPart) {
      website = `https://${domainPart.toLowerCase()}`;
    }
  }

  let domain: string | undefined;
  const domainSource = website ?? email;
  if (domainSource) {
    try {
      if (domainSource.includes("@")) {
        const [, host] = domainSource.split("@");
        if (host) {
          domain = host.toLowerCase();
        }
      } else {
        const url = /^https?:\/\//i.test(domainSource)
          ? domainSource
          : `https://${domainSource}`;
        const next = new URL(url).hostname.replace(/^www\./i, "");
        domain = next || undefined;
      }
    } catch {
      // ignore parse errors
    }
  }

  return {
    phone: phone ?? undefined,
    email: email ?? undefined,
    website,
    domain,
  };
}

export type IyCompanyBolsResult = {
  shipments: ShipmentLite[];
  total: number;
  ok: boolean;
  error?: unknown;
};

export async function iyFetchCompanyBols(
  params: { companyKey: string; limit: number; offset: number },
  signal?: AbortSignal,
): Promise<IyCompanyBolsResult> {
  try {
    const payload = await iyCompanyBols(
      {
        company_id: params.companyKey,
        limit: params.limit,
        offset: params.offset,
      },
      signal,
    );
    const shipments = Array.isArray(payload?.rows)
      ? mapIyRowsToShipments(payload.rows)
      : [];
    const total =
      typeof payload?.total === "number" ? payload.total : shipments.length;
    const ok = Boolean((payload as any)?.ok ?? true);
    return { shipments, total, ok };
  } catch (error) {
    console.error("iyFetchCompanyBols", error);
    return { shipments: [], total: 0, ok: false, error };
  }
}

export async function getIyBolDetail(
  bolNumber: string,
  signal?: AbortSignal,
): Promise<IyBolDetail | null> {
  if (!bolNumber) return null;
  const search = encodeURIComponent(bolNumber);
  const res = await fetchJson<{ ok: boolean; bol?: IyBolDetail }>(
    `${API_BASE}/public/iy/bol?number=${search}`,
    {
      method: "GET",
      headers: { accept: "application/json" },
      signal,
    },
  );

  if (!res || !res.bol) {
    return null;
  }

  return res.bol;
}

export async function getIyBolDetails(
  bolNumbers: string[],
  options?: { limit?: number; concurrency?: number; signal?: AbortSignal },
): Promise<IyBolDetail[]> {
  if (!Array.isArray(bolNumbers) || bolNumbers.length === 0) {
    return [];
  }
  const limit = Math.max(
    1,
    Math.min(options?.limit ?? bolNumbers.length, bolNumbers.length),
  );
  const concurrency = Math.max(1, options?.concurrency ?? 5);
  const numbers = bolNumbers
    .filter(
      (value): value is string =>
        typeof value === "string" && value.trim().length > 0,
    )
    .slice(0, limit);
  const results: IyBolDetail[] = [];

  for (let i = 0; i < numbers.length; i += concurrency) {
    if (options?.signal?.aborted) break;
    const batch = numbers.slice(i, i + concurrency);
    const settled = await Promise.allSettled(
      batch.map((bolNum) => getIyBolDetail(bolNum, options?.signal)),
    );
    for (const outcome of settled) {
      if (options?.signal?.aborted) break;
      if (outcome.status === "fulfilled" && outcome.value) {
        results.push(outcome.value);
      }
    }
  }

  return results;
}

function buildRouteFromShipment(row: ShipmentLite): string | null {
  const origin =
    row.origin_port || row.origin_country_code || row.shipper_name || null;
  const destination =
    row.destination_port || row.dest_country_code || row.consignee_name || null;
  if (origin && destination) return `${origin} â ${destination}`;
  if (origin) return origin;
  if (destination) return destination;
  return null;
}

export function computeIyRouteKpisFromShipments(
  rows: ShipmentLite[],
): IyRouteKpis {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      topRouteLast12m: null,
      mostRecentRoute: null,
      sampleSize: 0,
      shipmentsLast12m: 0,
      teuLast12m: 0,
      estSpendUsd12m: null,
      topRoutesLast12m: [],
    };
  }
  const now = new Date();
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - 12);
  const cutoffTime = cutoff.getTime();

  const routeStats = new Map<string, { count: number; teu: number }>();
  let mostRecentRoute: string | null = null;
  let mostRecentTime = 0;
  let shipmentsLast12m = 0;
  let teuLast12m = 0;

  for (const row of rows) {
    const route = buildRouteFromShipment(row);
    const ts = row.date ? new Date(row.date).getTime() : NaN;
    if (!Number.isNaN(ts) && ts > mostRecentTime && route) {
      mostRecentTime = ts;
      mostRecentRoute = route;
    }
    if (!Number.isNaN(ts) && ts >= cutoffTime) {
      shipmentsLast12m += 1;
      const teuContribution = Number.isFinite(Number(row.teu))
        ? Number(row.teu)
        : 0;
      teuLast12m += teuContribution;
      if (route) {
        const current = routeStats.get(route) ?? { count: 0, teu: 0 };
        current.count += 1;
        current.teu += teuContribution;
        routeStats.set(route, current);
      }
    }
  }

  const topRoutes = Array.from(routeStats.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .map(([route, stats]) => ({
      route,
      shipments: stats.count,
      teu: stats.teu || null,
    }));

  return {
    topRouteLast12m: topRoutes[0]?.route ?? null,
    mostRecentRoute,
    sampleSize: rows.length,
    shipmentsLast12m,
    teuLast12m,
    estSpendUsd12m: null,
    topRoutesLast12m: topRoutes,
  };
}

export async function getIyRouteKpisForCompany(
  params: { companyKey: string; limit?: number; offset?: number },
  signal?: AbortSignal,
): Promise<IyRouteKpis | null> {
  const companyKey = ensureCompanyKey(params.companyKey);
  if (!companyKey) {
    return null;
  }
  const limitCandidate = Number(params.limit);
  const offsetCandidate = Number(params.offset);
  const limit = Math.max(
    25,
    Math.min(500, Number.isFinite(limitCandidate) ? limitCandidate : 200),
  );
  const offset = Math.max(
    0,
    Number.isFinite(offsetCandidate) ? offsetCandidate : 0,
  );
  try {
    const result = await iyFetchCompanyBols(
      { companyKey, limit, offset },
      signal,
    );
    if (!result.ok || result.shipments.length === 0) {
      console.warn("getIyRouteKpisForCompany: no shipments available", {
        companyKey,
        ok: result.ok,
        total: result.total,
      });
      return null;
    }
    const kpis = computeIyRouteKpisFromShipments(result.shipments);
    const firstBol = result.shipments[0];
    if (firstBol?.bol) {
      try {
        await getIyBolDetail(firstBol.bol, signal);
      } catch (lookupError) {
        console.warn(
          "getIyRouteKpisForCompany contact lookup failed",
          lookupError,
        );
      }
    }
    return kpis;
  } catch (error) {
    console.error("getIyRouteKpisForCompany", error);
    return null;
  }
}

export const getIyRouteKpis = getIyRouteKpisForCompany;

const LIT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;

/**
 * Resolves the canonical `lit_companies.id` UUID for a saved company.
 *
 * Phase B.7: contact save broke when the page was reached via deep link
 * (`/company/:slug`) because `record.company.id` was never hydrated.
 * Returns null when nothing resolves to a UUID.
 */
export async function resolveLitCompanyUuid(input: {
  record?: any;
  rawProfile?: any;
  sourceCompanyKey?: string | null;
}): Promise<string | null> {
  const direct =
    input?.record?.company?.id ||
    input?.rawProfile?.id ||
    null;
  if (direct && LIT_UUID_RE.test(String(direct))) return String(direct);

  const slug =
    input?.sourceCompanyKey ||
    input?.record?.company?.company_id ||
    input?.record?.company?.source_company_key ||
    input?.rawProfile?.company_id ||
    input?.rawProfile?.source_company_key ||
    null;
  if (!slug) return null;

  const { data, error } = await supabase
    .from("lit_companies")
    .select("id")
    .eq("source_company_key", String(slug))
    .maybeSingle();
  if (error || !data?.id) return null;
  return String(data.id);
}

export async function getSavedCompanyDetail(
  companyKey: string,
  signal?: AbortSignal,
  options?: { forceRefresh?: boolean },
): Promise<{ profile: IyCompanyProfile; routeKpis: IyRouteKpis | null }> {
  const normalizedKey = ensureCompanyKey(companyKey);
  if (!normalizedKey) {
    throw new Error("getSavedCompanyDetail requires a valid company key");
  }

  const [profileResult, routeKpis] = await Promise.all([
    getIyCompanyProfile({
      companyKey: normalizedKey,
      forceRefresh: options?.forceRefresh,
    }),
    getIyRouteKpisForCompany({ companyKey: normalizedKey }, signal),
  ]);

  return {
    profile: profileResult.companyProfile,
    routeKpis,
  };
}

/**
 * Phase B.15 — cached-first company profile read.
 *
 * Reads ONLY the cached snapshot stored in `lit_importyeti_company_snapshot`
 * (system of record, populated by the importyeti-proxy Edge Function). Never
 * triggers a fresh ImportYeti fetch — the caller is responsible for deciding
 * whether to follow up with `getSavedCompanyDetail` based on `isStale`.
 *
 * Schema source: supabase/migrations/20260119195457_create_importyeti_snapshot_tables.sql
 *   - lit_importyeti_company_snapshot (company_id, raw_payload jsonb,
 *     parsed_summary jsonb, updated_at)
 *
 * The snapshot's `parsed_summary` jsonb is reshaped through
 * `normalizeIyCompanyProfile`, which already handles every flavour of cached
 * snapshot the proxy has emitted across phases.
 *
 * Returns null fields when no cache row exists — callers must treat that as
 * "no data yet" and decide whether to surface an error or fall back to a
 * shell render from localStorage.
 */
export async function getSavedCompanyShellOnly(
  companyKey: string,
): Promise<{
  profile: IyCompanyProfile | null;
  routeKpis: IyRouteKpis | null;
  snapshotUpdatedAt: string | null;
  isStale: boolean;
}> {
  const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
  const normalizedSlug = normalizeCompanyIdToSlug(companyKey);
  if (!normalizedSlug) {
    return {
      profile: null,
      routeKpis: null,
      snapshotUpdatedAt: null,
      isStale: true,
    };
  }

  // CompanyProfileV2 may pass either a slug ("amazon-logistics") or a UUID
  // (UUIDs flow in from Command Center navigation). The snapshot table is
  // keyed by SLUG ("amazon-logistics"), never by UUID — so when the input
  // is a UUID we must first resolve the slug via lit_companies, otherwise
  // the snapshot lookup misses every time and the page falls back to the
  // lit_companies shell with empty timeSeries → buildYearScopedProfile
  // returns all-zero routeKpis → header + Supply Chain KPI cards render
  // "—". Without this resolution step only `marketSpendBreakdown` renders
  // because it reads the base profile, not the year-scoped one.
  const SHELL_UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let snapshotSlug: string = normalizedSlug;
  if (SHELL_UUID_RE.test(normalizedSlug)) {
    try {
      const { data: companyRow } = await supabase
        .from("lit_companies")
        .select("source_company_key")
        .eq("id", normalizedSlug)
        .maybeSingle();
      const sck = (companyRow as any)?.source_company_key as string | null;
      if (sck) {
        // source_company_key is stored as "company/<slug>"; the snapshot
        // table uses the bare slug. Normalize through the same helper so
        // edge cases (trailing slashes, casing) collapse identically.
        snapshotSlug = normalizeCompanyIdToSlug(sck);
      }
    } catch (slugErr) {
      console.warn(
        "getSavedCompanyShellOnly: UUID→slug resolve failed",
        slugErr,
      );
    }
  }

  // System of record — `lit_importyeti_company_snapshot` keys on the slug
  // form (e.g. "samsung-electronics"), not the prefixed key form. The
  // importyeti-proxy writes the same slug shape on each refresh.
  let snapshotUpdatedAt: string | null = null;
  let parsedProfile: IyCompanyProfile | null = null;
  let parsedRouteKpis: IyRouteKpis | null = null;

  try {
    const { data: snapshotRow, error: snapshotErr } = await supabase
      .from("lit_importyeti_company_snapshot")
      .select("company_id, parsed_summary, raw_payload, updated_at")
      .eq("company_id", snapshotSlug)
      .maybeSingle();

    if (snapshotErr) {
      console.warn("getSavedCompanyShellOnly snapshot lookup failed:", snapshotErr);
    } else if (snapshotRow) {
      snapshotUpdatedAt =
        typeof snapshotRow.updated_at === "string"
          ? snapshotRow.updated_at
          : null;

      const baseSnapshot =
        snapshotRow.parsed_summary ?? snapshotRow.raw_payload ?? null;
      // parsed_summary keeps only a reduced top_suppliers list; the FULL
      // suppliers_table (rich per-supplier address / TEU / HS / monthly
      // history / other-buyers) lives in raw_payload. Graft it onto the
      // snapshot so the Suppliers tab renders complete detail instead of
      // name-only rows.
      const richSuppliersTable =
        (snapshotRow as any)?.raw_payload?.data?.suppliers_table ??
        (snapshotRow as any)?.raw_payload?.suppliers_table ??
        null;
      let cachedSnapshot =
        baseSnapshot &&
        Array.isArray(richSuppliersTable) &&
        !(baseSnapshot as any).suppliers_table
          ? { ...(baseSnapshot as any), suppliers_table: richSuppliersTable }
          : baseSnapshot;
      // Repair historical inferred splits at read time from the original source.
      // No paid provider refresh or destructive snapshot rewrite is needed.
      const sourceRaw = (snapshotRow as any)?.raw_payload?.data ?? (snapshotRow as any)?.raw_payload;
      if (cachedSnapshot && sourceRaw?.time_series) {
        cachedSnapshot = { ...cachedSnapshot, monthly_shipments: undefined,
          monthly_volumes: monthlyVolumeEvidence(sourceRaw.time_series, sourceRaw.recent_bols) };
      }
      if (cachedSnapshot && typeof cachedSnapshot === "object") {
        try {
          parsedProfile = normalizeIyCompanyProfile(
            cachedSnapshot,
            snapshotSlug,
          );
          parsedRouteKpis = parsedProfile?.routeKpis ?? null;
        } catch (normErr) {
          console.warn(
            "getSavedCompanyShellOnly: failed to normalize cached snapshot",
            normErr,
          );
        }
      }
    }
  } catch (err) {
    console.warn("getSavedCompanyShellOnly: snapshot table query threw", err);
  }

  // Fallback path — no snapshot row yet (fresh save before the upstream
  // returned, or upstream gated by quota). Build a minimal profile from
  // `lit_companies` so the page can render saved KPIs (shipments, teu,
  // est_spend, top_route, last_shipment) plus header chrome (name,
  // domain, logo) instead of throwing a hard error. The full snapshot-
  // only fields (recent_bols, top_container_length, containers detail,
  // top_routes objects) stay empty until the snapshot lands; the main
  // useEffect's needsRefresh path will retry the upstream and fill them
  // in on a subsequent successful fetch.
  if (!parsedProfile) {
    try {
      // The route param can arrive as either a slug ("rivian-automotive"),
      // the prefixed form ("company/rivian-automotive"), or a raw UUID.
      // The save flow stores prefixed keys in lit_companies.source_company_key,
      // but Profile-page navigation uses bare slugs in the URL. Try both
      // shapes via .in() so the fallback resolves either way. Postgres
      // rejects non-UUID strings on the id column so the UUID branch is
      // separate.
      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          normalizedSlug,
        );
      const baseSelect = supabase
        .from("lit_companies")
        .select(
          "id, source_company_key, name, domain, website, address_line1, city, state, country_code, shipments_12m, teu_12m, fcl_shipments_12m, lcl_shipments_12m, est_spend_12m, most_recent_shipment_date, top_route_12m, recent_route",
        );
      let row: any = null;
      if (isUuid) {
        const { data } = await baseSelect.eq("id", normalizedSlug).maybeSingle();
        row = data;
      } else {
        // Most rows are stored prefixed; check both forms in one round
        // trip. .limit(1) avoids the maybeSingle "multiple rows" error
        // if both happen to exist.
        const candidates = [normalizedSlug, `company/${normalizedSlug}`];
        const { data: rows } = await baseSelect
          .in("source_company_key", candidates)
          .limit(1);
        row = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
      }
      if (row) {
        const shipments = Number(row.shipments_12m) || 0;
        const teu = Number(row.teu_12m);
        const fcl = Number(row.fcl_shipments_12m);
        const lcl = Number(row.lcl_shipments_12m);
        const estSpend = Number(row.est_spend_12m);
        parsedProfile = {
          key: `company/${row.source_company_key || normalizedSlug}`,
          companyId: `company/${row.source_company_key || normalizedSlug}`,
          name: row.name || normalizedSlug,
          title: row.name || normalizedSlug,
          domain: row.domain || null,
          website: row.website || null,
          address: row.address_line1 || null,
          countryCode: row.country_code || null,
          country: null,
          phoneNumber: null,
          phone: null,
          lastShipmentDate: row.most_recent_shipment_date || null,
          estSpendUsd12m: Number.isFinite(estSpend) ? estSpend : 0,
          totalShipments: shipments,
          totalShippingCost: Number.isFinite(estSpend) ? estSpend : 0,
          routeKpis: {
            shipmentsLast12m: shipments,
            teuLast12m: Number.isFinite(teu) ? teu : 0,
            estSpendUsd12m: Number.isFinite(estSpend) ? estSpend : 0,
            topRouteLast12m: row.top_route_12m || null,
            mostRecentRoute: row.recent_route || null,
            sampleSize: 0,
            topRoutesLast12m: [],
          },
          timeSeries: [],
          containers: {
            fclShipments12m: Number.isFinite(fcl) ? fcl : 0,
            lclShipments12m: Number.isFinite(lcl) ? lcl : 0,
          },
          topSuppliers: [],
          time_series: {},
          containers_load: [],
          containers_detail: [],
          top_routes: row.top_route_12m
            ? [{ route: row.top_route_12m, shipments, teu: null, fclShipments: null, lclShipments: null }]
            : [],
          most_recent_route: row.recent_route ? { route: row.recent_route } : null,
          suppliers_sample: [],
          notify_party_table: [],
          recent_bols: [],
          avg_teu_per_shipment: null,
          avg_teu_per_month: null,
          rawOverview: {
            totalShipmentsAllTime: shipments,
            carriersPerCountry: {},
            dateRange: null,
            alsoKnownNames: [],
            hsCodes: [],
          },
        } as unknown as IyCompanyProfile;
        parsedRouteKpis = parsedProfile.routeKpis ?? null;
      }
    } catch (rowErr) {
      console.warn(
        "getSavedCompanyShellOnly: lit_companies fallback failed",
        rowErr,
      );
    }
  }

  // Mark stale whenever the snapshot itself is missing/old, regardless
  // of whether we filled in a lit_companies fallback. This keeps the
  // main useEffect's needsRefresh check honest so we still try to
  // fetch fresh intel — we just no longer hard-error on failure
  // because the page now has a usable shell to render.
  const isStale =
    !snapshotUpdatedAt ||
    Date.now() - new Date(snapshotUpdatedAt).getTime() > STALE_AFTER_MS;

  return {
    profile: parsedProfile,
    routeKpis: parsedRouteKpis,
    snapshotUpdatedAt,
    isStale,
  };
}


function deriveYearRouteHints(points: IyTimeSeriesPoint[]): {
  topRouteLast12m: string | null;
  mostRecentRoute: string | null;
} {
  return {
    topRouteLast12m: null,
    mostRecentRoute: null,
  };
}

export function buildYearScopedProfile(
  profile: IyCompanyProfile | null,
  year: number,
): IyCompanyProfile | null {
  if (!profile) return null;
  const scopedSeries = Array.isArray(profile.timeSeries)
    ? profile.timeSeries.filter((point) => Number(point?.year) === Number(year))
    : [];

  if (!scopedSeries.length) {
    return {
      ...profile,
      routeKpis: {
        shipmentsLast12m: 0,
        teuLast12m: 0,
        estSpendUsd12m: 0,
        topRouteLast12m: profile.routeKpis?.topRouteLast12m ?? null,
        mostRecentRoute: profile.routeKpis?.mostRecentRoute ?? null,
        sampleSize: 0,
        topRoutesLast12m: [],
      },
      containers: {
        fclShipments12m: 0,
        lclShipments12m: 0,
      },
      estSpendUsd12m: 0,
      totalShipments: 0,
      timeSeries: [],
    };
  }

  const shipments = scopedSeries.reduce((sum, point) => sum + (Number(point?.shipments) || 0), 0);
  const teu = scopedSeries.reduce((sum, point) => sum + (Number(point?.teu) || 0), 0);
  const estSpend = scopedSeries.reduce((sum, point) => sum + (Number(point?.estSpendUsd) || 0), 0);
  const fcl = scopedSeries.reduce((sum, point) => sum + (Number(point?.fclShipments) || 0), 0);
  const lcl = scopedSeries.reduce((sum, point) => sum + (Number(point?.lclShipments) || 0), 0);
  const mostRecentPoint = [...scopedSeries]
    .filter((point) => point?.lastShipmentDate)
    .sort((a, b) => String(b.lastShipmentDate).localeCompare(String(a.lastShipmentDate)))[0] ?? null;
  const routeHints = deriveYearRouteHints(scopedSeries);

  return {
    ...profile,
    estSpendUsd12m: estSpend,
    totalShipments: shipments,
    lastShipmentDate: mostRecentPoint?.lastShipmentDate ?? profile.lastShipmentDate ?? null,
    routeKpis: {
      shipmentsLast12m: shipments,
      teuLast12m: teu,
      estSpendUsd12m: estSpend,
      topRouteLast12m: routeHints.topRouteLast12m ?? profile.routeKpis?.topRouteLast12m ?? null,
      mostRecentRoute: routeHints.mostRecentRoute ?? profile.routeKpis?.mostRecentRoute ?? null,
      sampleSize: shipments,
      topRoutesLast12m: profile.routeKpis?.topRoutesLast12m ?? [],
    },
    containers: {
      fclShipments12m: fcl,
      lclShipments12m: lcl,
    },
    timeSeries: scopedSeries,
  };
}


export async function listSavedCompanies(
  stage = "prospect",
): Promise<CommandCenterRecord[]> {
  if (isDevMode()) {
    const result = await devGetSavedCompanies(stage);
    return result.rows.map((row: any) => ({
      company: {
        company_id: row.company_id,
        name: row.company_name,
        source: row.source,
        address: row.company_data?.address || null,
        country_code:
          row.company_data?.countryCode ||
          row.company_data?.country_code ||
          null,
        kpis: {
          shipments_12m:
            row.company_data?.shipmentsLast12m ||
            row.company_data?.shipments_12m ||
            row.company_data?.totalShipments ||
            0,
          teu_12m: row.company_data?.teuLast12m || row.company_data?.teu_12m || null,
          fcl_shipments_12m: row.company_data?.fclShipments12m || row.company_data?.fcl_shipments_12m || null,
          lcl_shipments_12m: row.company_data?.lclShipments12m || row.company_data?.lcl_shipments_12m || null,
          est_spend_12m: row.company_data?.estSpend12m || row.company_data?.est_spend_12m || null,
          top_route_12m: row.company_data?.topRoute12m || row.company_data?.top_route_12m || null,
          recent_route: row.company_data?.recentRoute || row.company_data?.recent_route || null,
          last_activity:
            row.company_data?.lastShipmentDate ||
            row.company_data?.most_recent_shipment_date ||
            row.company_data?.mostRecentShipment ||
            null,
        },
        extras: {
          top_suppliers: row.company_data?.topSuppliers || [],
        },
      },
      created_at: row.created_at,
    }));
  }

  const fallback = await getSavedCompanies();
  return Array.isArray(fallback?.rows) ? fallback.rows : [];
}

export function buildSearchParams(raw: Record<string, any>) {
  const cleaned: Record<string, any> = {};
  for (const [key, value] of Object.entries(raw || {})) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    cleaned[key] = value;
  }
  return cleaned;
}

export async function getCompanyShipments(
  company_id: string,
  opts?: { limit?: number; offset?: number },
) {
  const limitCandidate = Number(opts?.limit);
  const offsetCandidate = Number(opts?.offset);
  const limit = Math.max(
    1,
    Math.min(100, Number.isFinite(limitCandidate) ? limitCandidate : 25),
  );
  const offset = Math.max(
    0,
    Number.isFinite(offsetCandidate) ? offsetCandidate : 0,
  );

  const params = new URLSearchParams({
    company_id,
    limit: String(limit),
    offset: String(offset),
  });

  const response = await fetch(
    `${API_BASE}/public/getCompanyShipments?${params.toString()}`,
  );
  if (!response.ok) {
    throw new Error(`shipments ${response.status}`);
  }
  return response.json();
}

// New helpers per patch: getCompanyDetails, getCompanyShipments (unified signature)
export async function getCompanyDetails(params: {
  company_id?: string;
  fallback_name?: string;
}) {
  const q = new URLSearchParams();
  if (params.company_id) q.set("company_id", params.company_id);
  const url = `/api/lit/public/getCompanyDetails?${q.toString()}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`getCompanyDetails ${r.status}`);
  return r.json();
}

export async function getCompanyShipmentsUnified(params: {
  company_id?: string;
  company_name?: string;
  origin?: string;
  dest?: string;
  hs?: string;
  limit?: number;
  offset?: number;
}) {
  const q = new URLSearchParams();
  if (params.company_id) q.set("company_id", params.company_id);
  if (params.company_name) q.set("company_name", params.company_name);
  if (params.origin) q.set("origin", params.origin);
  if (params.dest) q.set("dest", params.dest);
  if (params.hs) q.set("hs", params.hs);
  q.set("limit", String(params.limit ?? 50));
  q.set("offset", String(params.offset ?? 0));
  const url = `/api/lit/public/getCompanyShipments?${q.toString()}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`getCompanyShipments ${r.status}`);
  const data = await r.json();
  return {
    rows: Array.isArray((data as any)?.rows) ? (data as any).rows : [],
    total: Number((data as any)?.meta?.total ?? (data as any)?.total ?? 0),
  };
}

// Fast KPI endpoint (proxy-first, fallback to Gateway)
export async function getCompanyKpis(
  params: { company_id?: string; company_name?: string },
  signal?: AbortSignal,
) {
  const qp = new URLSearchParams();
  if (params.company_id) qp.set("company_id", params.company_id);
  if (!params.company_id && params.company_name)
    qp.set("company_name", params.company_name);
  const url = `/api/lit/public/getCompanyKpis?${qp.toString()}`;
  try {
    const r = await fetch(url, {
      method: "GET",
      headers: { accept: "application/json" },
      signal,
    });
    const ct = r.headers.get("content-type") || "";
    if (!r.ok || !ct.includes("application/json"))
      throw new Error(String(r.status));
    return await r.json();
  } catch {
    // Fallback to Gateway
    const base = getGatewayBase();
    const u = `${base}/public/getCompanyKpis?${qp.toString()}`;
    const g = await fetch(u, {
      method: "GET",
      headers: { accept: "application/json" },
      signal,
    });
    if (!g.ok) return null;
    return await g.json().catch(() => null);
  }
}

// Saved companies list (for future UI)
export async function getSavedCompanies(signal?: AbortSignal) {
  try {
    const { data: user } = await supabase.auth.getUser();
    if (!user?.user) {
      return { rows: [] };
    }

    const { data, error } = await supabase
      .from('lit_saved_companies')
      .select(`
        *,
        lit_companies (
          id,
          source_company_key,
          name,
          domain,
          website,
          address_line1,
          city,
          state,
          country_code,
          shipments_12m,
          teu_12m,
          fcl_shipments_12m,
          lcl_shipments_12m,
          est_spend_12m,
          most_recent_shipment_date,
          top_route_12m,
          recent_route
        )
      `)
      .eq('user_id', user.user.id)
      .order('last_viewed_at', { ascending: false });

    if (error) {
      console.error('getSavedCompanies error:', error);
      return { rows: [] };
    }


    const rows = (data || []).map((item: any) => ({
      // Phase C fix: surface the canonical lit_companies UUID + saved row
      // id so consumers needing FK writes (e.g. Campaign Builder ->
      // attachCompaniesToCampaign) can use the real primary key. Existing
      // callers that read `company_id` (the source_company_key slug) keep
      // working unchanged.
      saved_id: item.id,
      company: {
        id: item.lit_companies?.id ?? null,
        company_id: item.lit_companies?.source_company_key || item.lit_companies?.id,
        name: item.lit_companies?.name || 'Unknown Company',
        domain: item.lit_companies?.domain,
        website: item.lit_companies?.website || null,
        address: item.lit_companies?.address_line1 || `${item.lit_companies?.city || ''}, ${item.lit_companies?.state || ''}`.trim(),
        // Structured location fields — surfaced individually (beyond the
        // composite `address` string) so the Command Center can offer
        // city/state filters without parsing the address back apart.
        city: item.lit_companies?.city ?? null,
        state: item.lit_companies?.state ?? null,
        country_code: item.lit_companies?.country_code,
        kpis: {
          shipments_12m:    item.lit_companies?.shipments_12m    ?? 0,
          teu_12m:          item.lit_companies?.teu_12m           ?? null,
          fcl_shipments_12m: item.lit_companies?.fcl_shipments_12m ?? null,
          lcl_shipments_12m: item.lit_companies?.lcl_shipments_12m ?? null,
          // Was hardcoded to null even though est_spend_12m is selected
          // from lit_companies above. Reading the column now so the
          // Command Center list and downstream consumers (dashboard
          // KPIs, Pulse Coach) get a real value when one is available.
          est_spend_12m:    item.lit_companies?.est_spend_12m      ?? null,
          top_route_12m:    item.lit_companies?.top_route_12m    || null,
          recent_route:     item.lit_companies?.recent_route      || null,
          last_activity:    item.lit_companies?.most_recent_shipment_date ?? null,
        },
      },
      shipments: [],
      saved_at: item.created_at,
      stage: item.stage,
    }));


    return { rows };
  } catch (error) {
    console.error('getSavedCompanies error:', error);
    return { rows: [] };
  }
}

// KPI overlay for search result cards — reads from lit_company_search_results
export async function fetchSearchKpiOverlay(
  companyKeys: string[],
): Promise<Record<string, any>> {
  if (!companyKeys.length) return {};
  const { data, error } = await supabase
    .from('lit_company_search_results')
    .select('*')
    .in('company_id', companyKeys);
  if (error || !data) return {};
  const map: Record<string, any> = {};
  for (const row of data) {
    if (row.company_id) map[row.company_id] = row;
  }
  return map;
}

/**
 * Metadata overlay for Company Search results.
 *
 * Day-5 PRD pivot Polish 3: enriches IyShipperHit rows with the same
 * column set Pulse Explorer shows (industry / vertical / revenue /
 * opportunity score). Reads lit_companies + lit_company_directory
 * by source_company_key for the result set the user just searched
 * and returns a key->metadata map so the normaliser merges cheap.
 *
 * Non-blocking: when a table read errors (e.g. RLS hiccup, missing
 * column, missing table) it falls through silently and the search
 * still renders, just without the extra columns. Never throws.
 */
export async function fetchSearchMetadataOverlay(
  companyKeys: string[],
  nameByKey?: Record<string, string | null | undefined>,
): Promise<Record<string, {
  industry?: string | null;
  vertical?: string | null;
  revenue?: number | string | null;
  opportunity_composite_score?: number | null;
  teu?: number | null;
  shipments?: number | null;
  top_lane?: string | null;
  last_shipment?: string | null;
  is_saved?: boolean;
}>> {
  if (!companyKeys.length) return {};

  // Key-shape mismatch fix (Polish 4): ImportYeti returns keys like
  // "company/the-home-depot" while save-company writes slug-only
  // ("the-home-depot") to lit_companies.source_company_key. The
  // overlay's previous `.in(source_company_key, companyKeys)` matched
  // zero rows because of the prefix. We now query BOTH variants
  // ("company/<slug>" and "<slug>") and map every result back to the
  // INPUT key the caller passed, so industry/vertical/revenue/opp_score
  // populate regardless of which storage shape the row uses.
  const variants = new Set<string>();
  const variantToOriginal: Record<string, string> = {};
  for (const k of companyKeys) {
    if (!k) continue;
    const slug = normalizeCompanyIdToSlug(k);
    const prefixed = `company/${slug}`;
    variants.add(k);
    variants.add(slug);
    variants.add(prefixed);
    variantToOriginal[k] = k;
    variantToOriginal[slug] = k;
    variantToOriginal[prefixed] = k;
  }
  const lookupKeys = Array.from(variants).filter(Boolean);

  const out: Record<string, any> = {};
  // Merge rule: first non-null value wins, nulls never clobber. The same
  // original key can match several rows (slug + "company/<slug>" duplicates
  // both exist in lit_companies), and a sparser duplicate must not blank a
  // field an earlier row already filled.
  const mapEntry = (rowKey: string | null | undefined, patch: Record<string, unknown>) => {
    if (!rowKey) return;
    const original = variantToOriginal[rowKey] ?? rowKey;
    const next = { ...(out[original] ?? {}) };
    for (const [k, v] of Object.entries(patch)) {
      if (v == null) continue;
      if (next[k] == null) next[k] = v;
    }
    out[original] = next;
  };

  // Numeric coercion for cached KPI fields — numerics arrive as numbers
  // or numeric strings depending on the source column type.
  const toFiniteNumber = (v: unknown): number | null => {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  try {
    const { data } = await supabase
      .from('lit_companies')
      .select('source_company_key, industry, revenue, teu_12m, shipments_12m, top_route_12m, recent_route, most_recent_shipment_date')
      .in('source_company_key', lookupKeys);
    for (const r of data ?? []) {
      mapEntry(r?.source_company_key, {
        industry: r?.industry ?? null,
        revenue: r?.revenue ?? null,
        teu: toFiniteNumber(r?.teu_12m),
        shipments: toFiniteNumber(r?.shipments_12m),
        top_lane: r?.top_route_12m ?? r?.recent_route ?? null,
        last_shipment: r?.most_recent_shipment_date ?? null,
      });
    }
  } catch { /* fall through */ }
  try {
    const { data } = await supabase
      .from('lit_company_directory')
      .select('source_company_key, vertical, opportunity_composite_score')
      .in('source_company_key', lookupKeys);
    for (const r of data ?? []) {
      mapEntry(r?.source_company_key, {
        vertical: r?.vertical ?? null,
        opportunity_composite_score:
          typeof r?.opportunity_composite_score === 'number'
            ? r.opportunity_composite_score
            : null,
      });
    }
  } catch { /* directory table optional */ }
  // is_saved flag — drives the "Open profile for full details" inline
  // helper on rows whose enrichment is empty. A saved company that
  // still has no industry/revenue means we genuinely don't have that
  // metadata; an unsaved company is just waiting for the first profile
  // open to backfill via getIyCompanyProfile.
  try {
    const { data } = await supabase
      .from('lit_saved_companies')
      .select('source_company_key')
      .in('source_company_key', lookupKeys);
    for (const r of data ?? []) {
      mapEntry(r?.source_company_key, { is_saved: true });
    }
  } catch { /* saved-companies lookup optional */ }

  // 30-day profile snapshot cache (lit_importyeti_company_snapshot) —
  // free reads, keyed by slug in company_id. Any company that has EVER
  // been opened has its full profile cached here, so TEU 12M / shipments
  // / top lane / last shipment populate without a live provider call.
  // Fills only the gaps the structured lit_companies row left empty.
  try {
    const slugKeys = lookupKeys.filter((k) => !k.includes('/'));
    if (slugKeys.length) {
      const { data } = await supabase
        .from('lit_importyeti_company_snapshot')
        .select('company_id, parsed_summary')
        .in('company_id', slugKeys);
      for (const r of data ?? []) {
        if (!r?.company_id) continue;
        const ps = (r.parsed_summary ?? {}) as Record<string, any>;
        const kpis = (ps.route_kpis ?? {}) as Record<string, any>;
        const original = variantToOriginal[r.company_id] ?? r.company_id;
        const cur = out[original] ?? {};
        out[original] = {
          ...cur,
          teu: cur.teu ?? toFiniteNumber(kpis.teuLast12m) ?? toFiniteNumber(ps.total_teu),
          shipments:
            cur.shipments ??
            toFiniteNumber(ps.shipments_last_12m) ??
            toFiniteNumber(ps.total_shipments),
          top_lane: cur.top_lane ?? kpis.topRouteLast12m ?? kpis.mostRecentRoute ?? null,
          last_shipment: cur.last_shipment ?? ps.last_shipment_date ?? null,
        };
      }
    }
  } catch { /* snapshot cache optional — never break search */ }

  // A2 bridge: the V6 vendor firmographics live in lit_company_directory keyed
  // by canonical_name with a NULL source_company_key, so the lookups above miss
  // them. Match by canonical company name to surface industry / vertical /
  // revenue / opp for the ~53k V6-covered companies. Only fills fields the
  // source_company_key match left empty, and prefers the firmographic-bearing
  // row when a canonical name has several (v6 over a bare panjiva row).
  try {
    if (nameByKey) {
      const SUFFIX_RE = /\s+(inc\.?|llc\.?|ltd\.?|corp\.?|co\.?|limited|sas|gmbh)$/i;
      const canonicalize = (name?: string | null) =>
        String(name ?? '')
          .toLowerCase()
          .replace(SUFFIX_RE, '')
          .replace(/[.,'"!?()]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
      const canonToKeys = new Map<string, string[]>();
      for (const original of companyKeys) {
        const canon = canonicalize(nameByKey[original]);
        if (!canon) continue;
        const arr = canonToKeys.get(canon) ?? [];
        arr.push(original);
        canonToKeys.set(canon, arr);
      }
      const canonNames = Array.from(canonToKeys.keys());
      if (canonNames.length) {
        const { data } = await supabase
          .from('lit_company_directory')
          .select('canonical_name, industry, vertical, revenue, opportunity_composite_score')
          .in('canonical_name', canonNames);
        const best = new Map<string, any>();
        for (const r of data ?? []) {
          const c = String(r?.canonical_name ?? '').trim();
          if (!c) continue;
          const score =
            (r?.industry ? 1 : 0) +
            (r?.vertical ? 1 : 0) +
            (r?.revenue != null && r?.revenue !== '' ? 1 : 0);
          const prev = best.get(c);
          if (!prev || score > prev.__score) best.set(c, { ...r, __score: score });
        }
        for (const [canon, keys] of canonToKeys) {
          const r = best.get(canon);
          if (!r) continue;
          // V6 directory revenue is stored in MILLIONS of USD (e.g. "673819"
          // = $673.8B — see ExploreAccountTable's fmtMoneyM). The Company
          // Search table renders absolute dollars, so scale here.
          const dirRevenue = (() => {
            const n = Number(r.revenue);
            return Number.isFinite(n) && n > 0 ? n * 1_000_000 : null;
          })();
          for (const original of keys) {
            const cur = out[original] ?? {};
            out[original] = {
              ...cur,
              industry: cur.industry ?? r.industry ?? null,
              vertical: cur.vertical ?? r.vertical ?? null,
              revenue: cur.revenue ?? dirRevenue,
              opportunity_composite_score:
                cur.opportunity_composite_score ??
                (typeof r.opportunity_composite_score === 'number'
                  ? r.opportunity_composite_score
                  : null),
            };
          }
        }
      }
    }
  } catch { /* name bridge optional — never break search */ }

  // T2: emit the coverage diagnostic (dev only — never noisy in production).
  try {
    if ((import.meta as any)?.env?.DEV) {
      const cov = summarizeOverlayCoverage(companyKeys, out);
      // eslint-disable-next-line no-console
      console.info(
        `[overlay-coverage] ${cov.coveragePct}% matched (${cov.matched}/${cov.total}); ` +
          `missing=${cov.missing}; fields industry=${cov.fields.industry} ` +
          `vertical=${cov.fields.vertical} revenue=${cov.fields.revenue} ` +
          `opp=${cov.fields.opportunity_composite_score}`,
      );
    }
  } catch { /* diagnostic must never break search */ }

  return out;
}

// Secondary KPI enrichment for Command Center rows — reads from lit_company_search_kpis
export async function enrichCompaniesFromKpis(
  companyIds: string[],
): Promise<Record<string, any>> {
  if (!companyIds.length) return {};
  const { data, error } = await supabase
    .from('lit_company_search_kpis')
    .select(
      'company_id, last_shipment_date, total_shipments, all_time_teu_from_series, fcl_shipments, lcl_shipments, latest_year, latest_year_shipments, latest_year_teu, top_container_length',
    )
    .in('company_id', companyIds);
  if (error || !data) return {};
  const map: Record<string, any> = {};
  for (const row of data) {
    if (row.company_id) map[row.company_id] = row;
  }
  return map;
}

// --- Filters singleton cache with 10m TTL ---
let _filtersCache: { data: any; expires: number } | null = null;
let _filtersInflight: Promise<any> | null = null;

function readFiltersLocal(): { data: any; expires: number } | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem("lit.filters");
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj?.data || !obj?.expires) return null;
    if (Date.now() > obj.expires) return null;
    return obj;
  } catch {
    return null;
  }
}

function writeFiltersLocal(data: any) {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      "lit.filters",
      JSON.stringify({ data, expires: Date.now() + 10 * 60 * 1000 }),
    );
  } catch {}
}

export async function getFilterOptionsOnce(
  fetcher: (signal?: AbortSignal) => Promise<any>,
  signal?: AbortSignal,
) {
  if (_filtersCache && Date.now() < _filtersCache.expires)
    return _filtersCache.data;
  const local = readFiltersLocal();
  if (local) {
    _filtersCache = local;
    return local.data;
  }
  if (_filtersInflight) return _filtersInflight;
  _filtersInflight = (async () => {
    const data = await fetcher(signal);
    _filtersCache = { data, expires: Date.now() + 10 * 60 * 1000 };
    writeFiltersLocal(data);
    _filtersInflight = null;
    return data;
  })();
  return _filtersInflight;
}

type SaveCompanyToCrmInput =
  | { company: Record<string, any> }
  | Record<string, any>;

export async function saveCompanyToCrm(
  input: SaveCompanyToCrmInput,
): Promise<any> {
  const company =
    (input as { company?: Record<string, any> }).company ?? input ?? {};
  const rawId =
    (company as any)?.companyKey ||
    (company as any)?.key ||
    (company as any)?.company_id ||
    (company as any)?.companyId ||
    (company as any)?.id ||
    (company as any)?.name ||
    (company as any)?.company_name ||
    (company as any)?.title ||
    "";
  const companyId = ensureCompanyKey(rawId);
  if (!companyId) {
    console.warn("[LIT] saveCompanyToCrm called with invalid company payload:", {
      company,
      rawId,
    });
    throw new Error("saveCompanyToCrm requires a valid company id");
  }

  if (isDevMode()) {
    return devSaveCompany({
      company_id: companyId,
      company,
      stage: "prospect",
      provider: "importyeti",
    });
  }

  // Phase: legacy `/crm/saveCompany` gateway is not deployed (4xx).
  // Route through the canonical Supabase-direct path used by Search →
  // Add to Command Center so saves from the company drawer (Workspace.tsx)
  // land in the same `lit_companies` + `lit_saved_companies` tables that
  // Command Center and Campaign Builder read.
  const synthesizedShipper: IyShipperHit = {
    key: companyId,
    companyId,
    companyKey: companyId,
    name:
      (company as any)?.name ||
      (company as any)?.company_name ||
      (company as any)?.title ||
      companyId,
    title:
      (company as any)?.title ||
      (company as any)?.name ||
      (company as any)?.company_name ||
      companyId,
    domain: (company as any)?.domain ?? null,
    website: (company as any)?.website ?? null,
    address: (company as any)?.address ?? null,
    city: (company as any)?.city ?? null,
    state: (company as any)?.state ?? null,
    countryCode: (company as any)?.country_code ?? (company as any)?.countryCode ?? null,
  } as IyShipperHit;

  return saveCompanyDirectToSupabase({
    shipper: synthesizedShipper,
    profile: null,
    stage: "prospect",
    provider: "importyeti",
    source: (company as any)?.source || (input as any)?.source,
  });
}


// Routes the legacy direct-to-Supabase save through the gated save-company
// Edge Function. The function name is preserved so existing callers
// (saveIyCompanyToCrm, saveSearchCompany above) keep working, but the
// actual write goes through the canonical gate. LIMIT_EXCEEDED surfaces
// as a LimitExceededError so callers can catch it and route to the
// upgrade modal instead of toasting "Save failed".
async function saveCompanyDirectToSupabase(opts: {
  shipper: IyShipperHit;
  profile: IyCompanyProfile | null;
  stage?: string;
  provider?: string;
  source?: string;
}) {
  const rawId =
    opts.shipper.key ??
    opts.shipper.companyId ??
    (opts.shipper as any)?.company_key ??
    (opts.shipper as any)?.source_company_key ??
    "";

  const companyKey = ensureCompanyKey(rawId);
  if (!companyKey) {
    throw new Error("saveCompanyDirectToSupabase requires a valid company key");
  }

  const fclShipments = getFclShipments12m(opts.profile);
  const lclShipments = getLclShipments12m(opts.profile);
  const topRoute = opts.profile?.routeKpis?.topRouteLast12m ?? null;
  const recentRoute = opts.profile?.routeKpis?.mostRecentRoute ?? null;
  // Phase C — pull every snapshot-derivable field through the save
  // mapper so newly-saved companies aren't sparse on the Command
  // Center list / Pulse Coach lane aggregator. Anything that lives
  // only on the snapshot (recent_bols, full top_routes) stays in
  // lit_importyeti_company_snapshot — but the headline KPIs and
  // contact bits go into lit_companies columns where dashboards read.
  const estSpend12m =
    (opts.profile as any)?.estSpendUsd12m ??
    opts.profile?.routeKpis?.estSpendUsd12m ??
    (opts.profile as any)?.totalShippingCost ??
    null;
  const phone =
    (opts.profile as any)?.phoneNumber ??
    (opts.profile as any)?.phone ??
    (opts.shipper as any)?.phone ??
    null;
  // The IY search hit's `city` field often holds the full address
  // (e.g. "100 Park Ave 685, Florham Park, Nj 07932, Us"). Detect
  // that pattern and re-route to address_line1 so city/state stay
  // queryable.
  const rawCity = opts.shipper.city ?? null;
  const looksLikeAddress =
    typeof rawCity === "string" && rawCity.split(",").length >= 3;
  const cityClean = looksLikeAddress ? null : rawCity;
  const addressLine1 =
    (opts.profile as any)?.address ??
    (opts.shipper as any)?.address ??
    (looksLikeAddress ? rawCity : null);
  const stateClean =
    (opts.shipper as any)?.state ??
    (opts.profile as any)?.state ??
    null;
  // Pulse-AI–derived enrichment fields. Most saves won't have these
  // (Pulse AI runs on demand), but if the profile happens to carry
  // them we persist so the right rail Industry / Revenue / Headcount
  // tiles populate without an extra Supabase update.
  const industry =
    (opts.profile as any)?.industry ?? null;
  const revenue =
    (opts.profile as any)?.estimatedRevenue ??
    (opts.profile as any)?.revenue ??
    null;
  const headcount =
    (opts.profile as any)?.employeeCount ??
    (opts.profile as any)?.headcount ??
    null;

  const company_data = {
    source: opts.source ?? "importyeti",
    source_company_key: companyKey,
    name: opts.shipper.title || opts.shipper.name || "Unknown",
    domain: opts.profile?.domain ?? opts.shipper.domain ?? null,
    website: opts.profile?.website ?? opts.shipper.website ?? null,
    phone,
    address_line1: addressLine1,
    city: cityClean,
    state: stateClean,
    country_code: opts.profile?.countryCode ?? opts.shipper.countryCode ?? null,
    industry,
    revenue,
    headcount,
    shipments_12m:
      opts.profile?.routeKpis?.shipmentsLast12m ??
      opts.shipper.shipmentsLast12m ??
      opts.shipper.totalShipments ??
      0,
    teu_12m:
      opts.profile?.routeKpis?.teuLast12m ??
      opts.shipper.teusLast12m ??
      null,
    fcl_shipments_12m: fclShipments,
    lcl_shipments_12m: lclShipments,
    est_spend_12m: estSpend12m,
    most_recent_shipment_date:
      opts.profile?.lastShipmentDate ??
      opts.shipper.lastShipmentDate ??
      opts.shipper.mostRecentShipment ??
      null,
    top_route_12m: topRoute,
    recent_route: recentRoute,
  };

  const { saveCompanyOrThrow } = await import("@/lib/saveCompany");
  const { saved, company } = await saveCompanyOrThrow({
    source_company_key: companyKey,
    company_data,
    stage: opts.stage ?? "prospect",
  });

  return { success: true, company, saved };
}

export async function saveIyCompanyToCrm(opts: {
  shipper: IyShipperHit;
  profile: IyCompanyProfile | null;
  stage?: string;
  provider?: string;
  source?: string;
}) {
  const rawId =
    opts.shipper.key ??
    opts.shipper.companyId ??
    (opts.shipper as any)?.company_key ??
    (opts.shipper as any)?.source_company_key ??
    "";
  const companyKey = ensureCompanyKey(rawId);
  if (!companyKey) {
    throw new Error("saveIyCompanyToCrm requires a valid company key");
  }

  if (isDevMode()) {
    return devSaveCompany({
      company_id: companyKey,
      company: opts.shipper,
      stage: opts.stage ?? "prospect",
      provider: opts.provider ?? "importyeti",
    });
  }

  return saveCompanyDirectToSupabase(opts);
}

export async function saveCompanyToCommandCenter(opts: {
  shipper: IyShipperHit;
  profile: IyCompanyProfile | null;
  stage?: string;
  source?: string;
}) {
  return saveIyCompanyToCrm(opts);
}

export function buildCompanyShipmentsUrl(
  row: { company_id?: string; company_name: string },
  limit = 50,
  offset = 0,
) {
  const params = new URLSearchParams();
  if (row.company_id && row.company_id.trim()) {
    params.set("company_id", row.company_id.trim());
  } else {
    params.set("company_name", row.company_name);
  }
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  return `/api/lit/public/getCompanyShipments?${params.toString()}`;
}

export function getCompanyKey(row: {
  company_id?: string;
  company_name: string;
}) {
  return row.company_id?.trim() || `name:${row.company_name.toLowerCase()}`;
}

export async function createCompany(body: {
  name: string;
  domain?: string;
  street?: string;
  city?: string;
  state?: string;
  postal?: string;
  country?: string;
}) {
  const res = await fetch(`${GW}/crm/company.create`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body || {}),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`company.create ${res.status}:${t.slice(0, 200)}`);
  }
  return res.json();
}

export async function getCompany(company_id: string) {
  const url = `${GW}/crm/company.get?company_id=${encodeURIComponent(company_id)}`;
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`company.get ${res.status}`);
  return res.json();
}

export async function enrichCompany(payload: { company_id: string }) {
  const res = await fetch(`${GW}/crm/enrichCompany`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`enrichCompany failed: ${res.status} ${t}`);
  }
  return res.json();
}

export async function recallCompany(payload: {
  company_id: string;
  questions?: string[];
}) {
  // Prefer POST; if 405, fallback to GET with query params
  const res = await fetch(`${GW}/ai/recall`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 405) {
    const qs = new URLSearchParams({ company_id: payload.company_id });
    const g = await fetch(`${GW}/ai/recall?${qs.toString()}`, {
      method: "GET",
      headers: { accept: "application/json" },
    });
    if (!g.ok) {
      const t = await g.text().catch(() => "");
      throw new Error(`recallCompany failed: ${g.status} ${t}`);
    }
    return g.json();
  }
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`recallCompany failed: ${res.status} ${t}`);
  }
  return res.json();
}

async function resolveCompanyUuid(company_id_or_slug: string): Promise<{ id: string; name?: string | null; domain?: string | null; website?: string | null }> {
  // Three input shapes flow into here:
  //   1) UUID                 — "248e8528-..."         (lit_companies.id)
  //   2) Prefixed slug        — "company/amsafe-aviation" (source_company_key)
  //   3) Bare slug            — "amsafe-aviation"         (Profile route param)
  // The legacy logic only handled #1 + #2; case #3 fell through to a
  // .eq("id", "amsafe-aviation") which Postgres rejected with
  // "22P02 invalid input syntax for type uuid", surfacing as the
  // user-visible "contacts.list 22P02" toast on the Contacts tab.
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      company_id_or_slug,
    );
  if (!isUuid) {
    const bare = company_id_or_slug.replace(/^company\//, "");
    const candidates = Array.from(
      new Set([
        `company/${bare}`,
        bare,
        company_id_or_slug,
      ].filter(Boolean)),
    );
    const { data: rows } = await supabase
      .from("lit_companies")
      .select("id, name, website, domain")
      .in("source_company_key", candidates)
      .limit(1);
    const company = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (company?.id) return company;
    // Fallback: the Profile route slug is the slugified NAME, but ~21% of
    // lit_companies rows store an opaque provider id (e.g. a 24-char hex
    // ObjectID) as source_company_key, so the key lookup misses. Resolve those
    // by matching the company name (slug dashes -> spaces).
    const nameGuess = bare.replace(/-/g, " ").trim();
    if (nameGuess) {
      const { data: byName } = await supabase
        .from("lit_companies")
        .select("id, name, website, domain")
        .ilike("name", nameGuess)
        .limit(1);
      if (Array.isArray(byName) && byName[0]?.id) return byName[0];
    }
    throw new Error(`Company not found for slug: ${company_id_or_slug}`);
  }
  const { data: company } = await supabase
    .from("lit_companies")
    .select("id, name, website, domain")
    .eq("id", company_id_or_slug)
    .maybeSingle();
  return company ?? { id: company_id_or_slug };
}

export async function enrichContacts(
  company_id_or_slug: string,
  opts?: { companyName?: string; companyDomain?: string; filters?: any },
) {
  const company = await resolveCompanyUuid(company_id_or_slug);
  const companyName = opts?.companyName ?? company.name ?? undefined;
  const companyDomain = opts?.companyDomain ?? company.domain ?? company.website ?? undefined;
  const { data, error } = await supabase.functions.invoke("enrich-contacts", {
    body: { company_id: company.id, companyName, companyDomain, filters: opts?.filters },
  });
  if (error) throw new Error(`contacts.enrich: ${error.message}`);
  return data;
}

/**
 * Manually add a contact to the current company. Inserts into
 * `lit_contacts` (the same table `enrichContacts` writes to). Owner is
 * scoped server-side via RLS — the row links to the company by uuid.
 */
export async function saveContact(
  company_id_or_slug: string,
  form: {
    first_name?: string;
    last_name?: string;
    title?: string;
    email?: string;
    phone?: string;
    linkedin_url?: string;
    department?: string;
    notes?: string;
    source_contact_key?: string | null;
    source?: string | null;
    source_provider?: string | null;
    enrichment_status?: string | null;
  },
) {
  const company = await resolveCompanyUuid(company_id_or_slug);
  const fullName = [form.first_name, form.last_name]
    .filter(Boolean)
    .join(" ")
    .trim();
  const row = {
    company_id: company.id,
    full_name: fullName || null,
    first_name: form.first_name || null,
    last_name: form.last_name || null,
    title: form.title || null,
    email: form.email || null,
    phone: form.phone || null,
    linkedin_url: form.linkedin_url || null,
    department: form.department || null,
    notes: form.notes || null,
    source_contact_key: form.source_contact_key || null,
    source: form.source || "manual",
    source_provider: form.source_provider || "manual",
    enrichment_status: form.enrichment_status || null,
  };
  const { data, error } = await supabase
    .from("lit_contacts")
    .insert(row)
    .select("*")
    .single();
  if (error) {
    throw new Error(`contacts.save ${error.code || ""}: ${error.message}`);
  }
  return data;
}

export async function updateContactEnrichmentState(
  contactId: string,
  patch: {
    enrichment_status?: string | null;
    enrichment_provider?: string | null;
    enrichment_job_id?: string | null;
    enrichment_result?: unknown;
    email?: string | null;
    email_verified?: boolean | null;
    verified_by_provider?: boolean | null;
    email_verification_status?: string | null;
    enriched_at?: string | null;
  },
) {
  const { data, error } = await supabase
    .from("lit_contacts")
    .update(patch)
    .eq("id", contactId)
    .select("*")
    .single();
  if (error) {
    throw new Error(`contacts.enrichment ${error.code || ""}: ${error.message}`);
  }
  return data;
}

export async function listContacts(company_id_or_slug: string, dept?: string) {
  let company: Awaited<ReturnType<typeof resolveCompanyUuid>>;
  try {
    company = await resolveCompanyUuid(company_id_or_slug);
  } catch {
    // Unmatched slug (company not yet in lit_companies, or an opaque
    // provider-id key the route slug can't match) — show an EMPTY contact
    // list instead of a red error banner on the Contacts tab. The tab mounts
    // and calls this automatically, so a throw here surfaced as an on-open
    // error for ~21% of companies whose stored key isn't a name slug.
    return { contacts: [] };
  }
  let q = supabase
    .from("lit_contacts")
    .select("*")
    .eq("company_id", company.id)
    .order("full_name", { ascending: true });
  if (dept) q = q.eq("department", dept);
  const { data, error } = await q;
  if (error) throw new Error(`contacts.list ${error.code}: ${error.message}`);
  return { contacts: data ?? [] };
}

/**
 * Apollo contact discovery (people-search). Returns preview contacts —
 * does NOT include emails or phones. Costs no enrichment credits.
 *
 * Backend: supabase Edge Function `apollo-contact-search`. Apollo
 * keys are NEVER exposed to the browser.
 */
export type ApolloSearchPayload = {
  companyId?: string | null;
  companyName?: string | null;
  companyDomain?: string | null;
  /** Legacy single-string location (kept for back-compat). */
  location?: string | null;
  /** Preferred: structured city/state/country. The edge function builds
   *  Apollo-friendly location strings from these. */
  city?: string | null;
  state?: string | null;
  country?: string | null;
  /** When true scope by where the contact LIVES (person_locations[])
   *  instead of the employer's HQ. Default false. */
  usePersonLocations?: boolean;
  /** When true, the upstream provider may broaden title matches (e.g.
   *  "Logistics Manager" → "Director, Logistics Operations"). Default
   *  false; the edge function only forwards this hint when explicit. */
  includeSimilarTitles?: boolean;
  titles?: string[];
  seniorities?: string[];
  departments?: string[];
  emailStatuses?: string[];
  page?: number;
  perPage?: number;
};

export type ApolloMatchMode =
  | "organization_id"
  | "domain"
  | "name_location_fallback"
  | "none";

export type ApolloOrganizationMatch = {
  id: string | null;
  name: string | null;
  primary_domain: string | null;
} | null;

export type ApolloContactPreview = {
  apollo_person_id?: string | null;
  source_contact_key?: string | null;
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  title?: string | null;
  department?: string | null;
  seniority?: string | null;
  company?: string | null;
  location?: string | null;
  // The edge fn (apollo-contact-search) returns these but the prior
  // type omitted them; the UI was silently dropping the values.
  city?: string | null;
  state?: string | null;
  country?: string | null;
  country_code?: string | null;
  phone?: string | null;
  phone_status?: string | null;
  email?: string | null;
  linkedin_url?: string | null;
  avatar_url?: string | null;
  company_size?: string | null;
  company_website?: string | null;
  company_industry?: string | null;
  fit_score?: number | null;
  fit_reasons?: string[] | null;
  recommended?: boolean | null;
  email_status?: string | null;
  source?: "apollo" | "lemlist";
  enrichment_status?: "preview" | "pending" | "enriched" | "failed";
};

export type ApolloContactRecord = ApolloContactPreview & {
  email?: string | null;
  phone?: string | null;
  enriched_at?: string | null;
  email_verification_status?: string | null;
  verified_by_provider?: boolean | null;
  /** Phase 3 — phone unlock pipeline tracking.
   *  'pending'   = unlock requested, Apollo will POST the phone to the
   *                apollo-phone-webhook within seconds-to-minutes
   *  'delivered' = phone is on the row right now
   *  'failed'    = webhook fired without a phone (no data on file) */
  phone_unlock_status?: "pending" | "delivered" | "failed" | null;
  phone_unlock_request_id?: string | null;
};

export async function searchApolloContacts(
  payload: ApolloSearchPayload,
): Promise<{
  ok: boolean;
  contacts: ApolloContactPreview[];
  matchMode?: ApolloMatchMode;
  organization?: ApolloOrganizationMatch;
  plan?: string | null;
  planCap?: number | null;
  total?: number | null;
  hasMore?: boolean;
  recommendedCount?: number | null;
  message?: string | null;
  error?: string;
  setupRequired?: boolean;
  /** True when the server relaxed the department filter to find results. */
  relaxedDepartments?: boolean;
}> {
  // The edge function reads snake_case. Build the request envelope.
  const requestBody = {
    company_id: payload.companyId ?? null,
    domain: payload.companyDomain ?? null,
    company_name: payload.companyName ?? null,
    city: payload.city ?? null,
    state: payload.state ?? null,
    country: payload.country ?? null,
    use_person_locations: Boolean(payload.usePersonLocations),
    include_similar_titles: Boolean(payload.includeSimilarTitles),
    titles: payload.titles ?? [],
    seniorities: payload.seniorities ?? [],
    departments: payload.departments ?? [],
    recommended_only: true,
    email_statuses: payload.emailStatuses ?? [],
    locations: payload.location ? [payload.location] : [],
    page: payload.page ?? 1,
    per_page: payload.perPage ?? 25,
  };

  const SETUP_CODES = new Set([
    "NOT_CONFIGURED",
    "APOLLO_NOT_CONFIGURED",
    "PROVIDER_NOT_CONFIGURED",
    "DOMAIN_REQUIRED",
    "COMPANY_NOT_VERIFIED",
  ]);

  type SearchOutcome = {
    ok: boolean;
    data: any;
    errorMessage?: string;
  };

  function extractList(data: any): any[] {
    return Array.isArray(data?.contacts)
      ? data.contacts
      : Array.isArray(data?.people)
        ? data.people
        : Array.isArray(data)
          ? data
          : [];
  }

  async function invokeSearchFn(fnName: string): Promise<SearchOutcome> {
    const { data, error } = await supabase.functions.invoke(fnName, {
      body: requestBody,
    });
    if (error) {
      const msg = String(error.message || "");
      // Try to read the structured error body — supabase-js wraps non-2xx
      // in a FunctionsHttpError whose `.context` is the underlying Response.
      try {
        const ctx: any = (error as any).context;
        const cloned = ctx?.clone?.();
        const parsed = await cloned?.json?.();
        if (parsed && typeof parsed === "object") {
          return {
            ok: false,
            data: parsed,
            errorMessage: parsed.message || parsed.error || msg,
          };
        }
      } catch {}
      return { ok: false, data: null, errorMessage: msg };
    }
    if (data && data.ok === false) {
      return {
        ok: false,
        data,
        errorMessage: data.message || data.error || "Contact search failed.",
      };
    }
    return { ok: true, data };
  }

  // Apollo-primary discovery (restored 2026-08-12). The July-2026 Lemlist
  // swap made lemlist-contact-search the only path because Apollo's
  // people api_search was blocked at the time. Apollo access came back
  // with the 2026-08-08 Apollo-primary enrichment restore, so discovery
  // is Apollo-first again with Lemlist as the automatic fallback.
  // Provider identity is never surfaced to users — everything reads "LIT".
  let outcome = await invokeSearchFn("apollo-contact-search");
  let rawList: any[] = outcome.ok ? extractList(outcome.data) : [];
  if (!outcome.ok || rawList.length === 0) {
    const fallback = await invokeSearchFn("lemlist-contact-search");
    const fallbackList = fallback.ok ? extractList(fallback.data) : [];
    // Prefer the fallback whenever it produced results, or when the
    // primary hard-failed and the fallback at least ran cleanly.
    if (fallback.ok && (fallbackList.length > 0 || !outcome.ok)) {
      outcome = fallback;
      rawList = fallbackList;
    }
  }

  if (!outcome.ok) {
    const parsed = outcome.data;
    const msg = outcome.errorMessage || "Contact search failed.";
    return {
      ok: false,
      contacts: [],
      error: /FunctionsHttpError|FunctionsRelay|not\s+found|404/i.test(msg) && !parsed
        ? "Contact search is not configured yet."
        : msg,
      setupRequired:
        SETUP_CODES.has(String(parsed?.code || "")) ||
        (!parsed && /not\s+found|404|FunctionsHttpError|FunctionsRelay/i.test(msg)),
    };
  }

  const data = outcome.data;
  const contacts: ApolloContactPreview[] = rawList.map((p) => {
    const firstName = p.first_name ?? null;
    const lastName = p.last_name ?? null;
    // Apollo search rows carry the full provider record in raw_payload —
    // pull avatar/company facts from it when top-level fields are absent.
    const rp =
      p.raw_payload && typeof p.raw_payload === "object" ? p.raw_payload : {};
    const rpOrg =
      rp.organization && typeof rp.organization === "object"
        ? rp.organization
        : {};
    return {
      apollo_person_id: p.apollo_person_id ?? p.source_contact_key ?? p.id ?? null,
      source_contact_key: p.source_contact_key ?? p.apollo_person_id ?? p.id ?? null,
      // Always compute a non-null display name: prefer the upstream
      // `name` / `full_name`, fall back to first+last. Never drop
      // first_name / last_name even if name was provided — downstream
      // (campaigns, salutations) needs both halves.
      full_name:
        p.name ??
        p.full_name ??
        ([firstName, lastName].filter(Boolean).join(" ").trim() || null),
      first_name: firstName,
      last_name: lastName,
      title: p.title ?? p.headline ?? null,
      department: Array.isArray(p.departments)
        ? p.departments[0] ?? null
        : p.department ?? null,
      seniority: p.seniority ?? null,
      company: p.company ?? p.organization?.name ?? p.organization_name ?? null,
      location:
        p.location ??
        p.city ??
        ([p.city, p.state, p.country].filter(Boolean).join(", ") || null),
      city: p.city ?? null,
      state: p.state ?? null,
      country: p.country ?? null,
      country_code: p.country_code ?? p.country ?? null,
      phone: p.phone ?? null,
      phone_status: p.phone_status ?? null,
      email: p.email ?? null,
      linkedin_url: p.linkedin_url ?? p.linkedin ?? null,
      avatar_url: p.avatar_url ?? p.photo_url ?? p.picture ?? rp.photo_url ?? null,
      company_size:
        p.company_size ??
        (rpOrg.estimated_num_employees != null
          ? String(rpOrg.estimated_num_employees)
          : null),
      company_website:
        p.company_website ?? p.companyWebsite ?? rpOrg.website_url ?? null,
      company_industry:
        p.company_industry ??
        p.companyIndustry ??
        p.industry ??
        rpOrg.industry ??
        null,
      fit_score: typeof p.fit_score === "number" ? p.fit_score : null,
      fit_reasons: Array.isArray(p.fit_reasons) ? p.fit_reasons : null,
      recommended: p.recommended === true,
      email_status: p.email_status ?? (p.email ? "available" : null),
      source: p.source === "lemlist" ? "lemlist" : "apollo",
      enrichment_status: "preview",
    };
  });
  // Apollo responses carry a `pagination` block instead of `has_more`.
  const pagination = data?.pagination ?? null;
  const paginatedHasMore =
    pagination &&
    Number(pagination.page) > 0 &&
    Number(pagination.total_pages) > Number(pagination.page);
  return {
    ok: true,
    contacts,
    matchMode: (data?.match_mode as ApolloMatchMode) ?? undefined,
    organization: (data?.apollo_organization as ApolloOrganizationMatch) ?? null,
    plan: data?.plan ?? null,
    planCap: typeof data?.plan_cap === "number" ? data.plan_cap : null,
    total:
      typeof data?.total === "number"
        ? data.total
        : typeof pagination?.total_entries === "number"
          ? pagination.total_entries
          : null,
    hasMore: data?.has_more === true || paginatedHasMore === true,
    recommendedCount: typeof data?.recommended_count === "number" ? data.recommended_count : null,
    message: data?.message ?? null,
    relaxedDepartments: data?.relaxed_departments === true,
  };
}

export async function enrichApolloContacts(payload: {
  companyId?: string | null;
  companyName?: string | null;
  companyDomain?: string | null;
  /** Phase 3 — when true, ask Apollo to unlock the contact's phone(s).
   *  Phones cost 10 extra credits per contact and arrive ASYNC via
   *  the apollo-phone-webhook (the immediate response carries
   *  phone_unlock_status='pending'). */
  unlockPhone?: boolean;
  /** Pass as much identifying data per contact as you have. The edge
   *  function refuses too-weak identifiers (first-name only, title-only)
   *  before consuming a credit. Apollo enrichment works best when given
   *  full name + company domain or LinkedIn URL or a real Apollo
   *  person id. */
  contacts: Array<{
    apollo_person_id?: string | null;
    id?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    full_name?: string | null;
    name?: string | null;
    email?: string | null;
    linkedin_url?: string | null;
    title?: string | null;
    domain?: string | null;
    organization_name?: string | null;
  }>;
}): Promise<{
  ok: boolean;
  enriched: ApolloContactRecord[];
  error?: string;
  setupRequired?: boolean;
  rateLimited?: boolean;
  retryAfter?: string | null;
  phoneUnlockRequested?: boolean;
}> {
  // Map camelCase frontend payload to the snake_case shape the edge
  // function expects. Per-target snake_case fields stay as-is since
  // the contacts[] entries are already in the right shape.
  //
  // reveal_personal_emails = true: Apollo unlocks the email inline.
  // reveal_phone_number is intentionally NOT set: when true, Apollo
  // pivots to async phone enrichment (returns a request_id, no
  // person record) which breaks the immediate-result UI. Phone
  // numbers Apollo already has come through phone_numbers[].
  const requestBody = {
    company_id: payload.companyId ?? null,
    company_name: payload.companyName ?? null,
    domain: payload.companyDomain ?? null,
    reveal_personal_emails: true,
    // Phase 3 — only forward when explicitly requested. Apollo's phone
    // pipeline is async; setting this kicks off a webhook delivery and
    // charges 10 extra credits per contact.
    unlock_phone: payload.unlockPhone === true,
    contacts: payload.contacts,
  };
  const { data, error } = await supabase.functions.invoke(
    "apollo-contact-enrich",
    { body: requestBody },
  );
  if (error) {
    const msg = String(error.message || "");
    if (/not\s+found|404|FunctionsHttpError|FunctionsRelay/i.test(msg)) {
      return {
        ok: false,
        enriched: [],
        error: "Apollo enrichment is not configured yet.",
        setupRequired: true,
      };
    }
    throw new Error(`apollo.enrich: ${msg}`);
  }
  if (data && data.ok === false) {
    return {
      ok: false,
      enriched: [],
      error: data.error || data.message || "Apollo enrichment failed.",
      setupRequired: data.code === "NOT_CONFIGURED",
      rateLimited: data.code === "USER_RATE_LIMITED",
      retryAfter: data.retry_after ?? null,
    };
  }
  const rawList: any[] = Array.isArray(data?.enriched)
    ? data.enriched
    : Array.isArray(data?.contacts)
      ? data.contacts
      : Array.isArray(data?.people)
        ? data.people
        : Array.isArray(data)
          ? data
          : [];
  const enriched: ApolloContactRecord[] = rawList.map((p) => {
    const emailStatusLower =
      typeof p.email_status === "string" ? p.email_status.toLowerCase() : "";
    const inferredVerified =
      emailStatusLower === "verified" ||
      emailStatusLower === "valid" ||
      emailStatusLower === "deliverable";
    const firstName = p.first_name ?? null;
    const lastName = p.last_name ?? null;
    return {
      apollo_person_id: p.apollo_person_id ?? p.source_contact_key ?? p.id ?? null,
      full_name:
        p.name ??
        p.full_name ??
        ([firstName, lastName].filter(Boolean).join(" ").trim() || null),
      first_name: firstName,
      last_name: lastName,
      title: p.title ?? p.headline ?? null,
      department: Array.isArray(p.departments)
        ? p.departments[0] ?? null
        : p.department ?? null,
      seniority: p.seniority ?? null,
      company: p.company ?? p.organization?.name ?? p.organization_name ?? null,
      location:
        p.location ??
        p.city ??
        ([p.city, p.state, p.country].filter(Boolean).join(", ") || null),
      linkedin_url: p.linkedin_url ?? p.linkedin ?? null,
      email: p.email ?? null,
      phone: p.phone ?? p.phone_number ?? p.mobile ?? null,
      email_status: p.email_status ?? null,
      email_verification_status: p.email_verification_status ?? p.email_status ?? null,
      verified_by_provider: p.verified_by_provider ?? (inferredVerified || null),
      enriched_at: p.enriched_at ?? new Date().toISOString(),
      source: "apollo" as const,
      enrichment_status: "enriched" as const,
      phone_unlock_status: p.phone_unlock_status ?? null,
      phone_unlock_request_id: p.phone_unlock_request_id ?? null,
    };
  });
  return { ok: true, enriched, phoneUnlockRequested: data?.phone_unlock_requested === true };
}

/**
 * Persist user-driven corrections (name / domain / website / industry /
 * headcount) back to `lit_companies`. Enrichment Phase 2 — without this,
 * edits in the Apollo search panel reverted on the next page load and
 * broken records (NULL domain) could never enrich.
 *
 * Auth: server-side. The edge fn enforces saved-company ownership; the
 * frontend gating is a UX hint only.
 */
export async function updateCompany(payload: {
  companyId: string;
  name?: string | null;
  domain?: string | null;
  website?: string | null;
  industry?: string | null;
  headcount?: string | number | null;
}): Promise<{
  ok: boolean;
  company?: any;
  error?: string;
}> {
  const requestBody: Record<string, unknown> = {
    company_id: payload.companyId,
  };
  // Only include fields the caller actually set — undefined means "don't
  // touch". Empty string means "clear" and is handled server-side.
  if (payload.name !== undefined) requestBody.name = payload.name;
  if (payload.domain !== undefined) requestBody.domain = payload.domain;
  if (payload.website !== undefined) requestBody.website = payload.website;
  if (payload.industry !== undefined) requestBody.industry = payload.industry;
  if (payload.headcount !== undefined) requestBody.headcount = payload.headcount;

  const { data, error } = await supabase.functions.invoke("update-company", {
    body: requestBody,
  });
  if (error) {
    const msg = String(error.message || "");
    try {
      const ctx: any = (error as any).context;
      const cloned = ctx?.clone?.();
      const parsed = await cloned?.json?.();
      if (parsed && typeof parsed === "object") {
        return {
          ok: false,
          error: parsed.error || parsed.message || msg,
        };
      }
    } catch {}
    return { ok: false, error: msg || "update-company failed" };
  }
  if (data && data.ok === false) {
    return { ok: false, error: data.error || data.message || "Update failed" };
  }
  return { ok: true, company: data?.company ?? null };
}

export async function getEmailThreads(company_id: string) {
  const url = `${GW}/crm/email.threads?company_id=${encodeURIComponent(company_id)}`;
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`email.threads ${res.status}`);
  return await res.json();
}

export async function getCalendarEvents(company_id: string) {
  const url = `${GW}/crm/calendar.events?company_id=${encodeURIComponent(company_id)}`;
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`calendar.events ${res.status}`);
  return res.json();
}

export async function createTask(p: {
  company_id: string;
  title: string;
  due_date?: string;
  notes?: string;
}) {
  const res = await fetch(`${GW}/crm/task.create`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(p),
  });
  if (!res.ok) throw new Error(`task.create ${res.status}`);
  return res.json();
}

export async function createAlert(p: {
  company_id: string;
  type: string;
  message: string;
}) {
  const res = await fetch(`${GW}/crm/alert.create`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(p),
  });
  if (!res.ok) throw new Error(`alert.create ${res.status}`);
  return await res.json();
}

export async function saveCampaign(body: Record<string, any>) {
  const res = await fetch(`${GW}/crm/campaigns`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`saveCampaign failed: ${res.status} ${t.slice(0, 200)}`);
  }
  return res.json();
}

export async function getCrmCompanyDetail(company_id: string, signal?: AbortSignal) {
  const url = withGatewayKey(`${API_BASE}/crm/companies/${encodeURIComponent(company_id)}`);
  const res = await fetch(url, {
    method: "GET",
    headers: { accept: "application/json" },
    signal,
  });
  if (!res.ok) {
    throw new Error(`getCrmCompanyDetail ${res.status}`);
  }
  return res.json();
}

export async function getCrmCampaigns(_signal?: AbortSignal) {
  // The CRM gateway endpoint `/crm/campaigns` is not currently deployed
  // (returns 404). The canonical campaign source is the `lit_campaigns`
  // table, which is owner-scoped via RLS (migration
  // 20260115001224_create_lit_schema_part3.sql). Read directly via
  // Supabase. Existing callers (`pages/Campaigns.jsx`,
  // `components/command-center/AddToCampaignModal.tsx`,
  // `pages/Dashboard.jsx`) already accept both `{rows: []}` and
  // array-direct shapes, so we keep the `{rows}` envelope to match the
  // legacy gateway response shape and avoid breaking any consumer.
  // Explicit organization filter is mandatory even for platform admins:
  // RLS allows platform-wide inspection but the customer-facing Outbound
  // Engine must never mix campaigns from other workspaces.
  const { resolveActiveOrgId } = await import("@/api/crm");
  const orgId = await resolveActiveOrgId();
  if (!orgId) throw new Error("No active workspace. Select an organization to view its campaigns.");
  const { data, error } = await supabase
    .from("lit_campaigns")
    .select("*")
    .eq("org_id", orgId)
    .eq("is_sample", false)
    .order("updated_at", { ascending: false });
  if (error) {
    const code = error.code ? ` ${error.code}` : "";
    throw new Error(`getCrmCampaigns${code}: ${error.message}`);
  }
  const campaigns = data ?? [];

  // Batched creator lookup. There is no FK from public.lit_campaigns.user_id
  // to public.profiles.id, so PostgREST embed is not viable; we fetch the
  // distinct creator profiles in a single follow-up SELECT. This is needed
  // now that campaigns are org-scoped — every member of the org sees every
  // campaign and needs to know who created it.
  const userIds = Array.from(
    new Set(
      campaigns
        .map((c: any) => c?.user_id)
        .filter((id: unknown): id is string => typeof id === "string" && id.length > 0),
    ),
  );
  const creatorMap = new Map<string, { full_name: string | null; email: string | null }>();
  if (userIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, full_name, email")
      .in("id", userIds);
    for (const p of profiles ?? []) {
      creatorMap.set((p as any).id, {
        full_name: (p as any).full_name ?? null,
        email: (p as any).email ?? null,
      });
    }
  }
  const enriched = campaigns.map((c: any) => ({
    ...c,
    creator: c?.user_id ? creatorMap.get(c.user_id) ?? null : null,
  }));
  return { rows: enriched };
}

export async function createCrmCampaign(body: {
  name: string;
  sequence: any;
  settings: any;
}, signal?: AbortSignal) {
  const url = withGatewayKey(`${API_BASE}/crm/campaigns`);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    throw new Error(`createCrmCampaign ${res.status}`);
  }
  return res.json();
}

export async function getCrmCampaignDetail(campaign_id: number, signal?: AbortSignal) {
  const url = withGatewayKey(`${API_BASE}/crm/campaigns/${campaign_id}`);
  const res = await fetch(url, {
    method: "GET",
    headers: { accept: "application/json" },
    signal,
  });
  if (!res.ok) {
    throw new Error(`getCrmCampaignDetail ${res.status}`);
  }
  return res.json();
}

/**
 * Add a company (and optional contacts) to a campaign.
 *
 * Writes directly to Supabase:
 *   - `lit_campaign_companies` (campaign × company membership)
 *   - `campaign_contacts`      (campaign × contact membership)
 *
 * The previous CRM-gateway endpoint (`/crm/campaigns/:id/addCompany`)
 * was 404'ing; both tables already exist server-side, so direct
 * upserts via the user's session client are the cleanest path.
 *
 * Each upsert is best-effort — one failure shouldn't block the others.
 * Returns counts so the UI can surface partial setup-required state.
 */
export async function addCompanyToCampaign(params: {
  campaign_id: string | number;
  company_id: string;
  contact_ids?: string[];
}): Promise<{
  ok: boolean;
  company_added: boolean;
  contacts_added: number;
  errors: string[];
}> {
  const errors: string[] = [];
  let companyAdded = false;
  let contactsAdded = 0;

  // Resolve company_id slug → UUID if needed (lit_campaign_companies
  // expects a UUID).
  let resolvedCompany = params.company_id;
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(params.company_id),
  );
  if (!isUuid) {
    const candidates = String(params.company_id).startsWith("company/")
      ? [String(params.company_id)]
      : [String(params.company_id), `company/${params.company_id}`];
    for (const cand of candidates) {
      const { data } = await supabase
        .from("lit_companies")
        .select("id")
        .eq("source_company_key", cand)
        .maybeSingle();
      if (data?.id) {
        resolvedCompany = String(data.id);
        break;
      }
    }
  }

  // 1. company-level membership
  try {
    const { error } = await supabase
      .from("lit_campaign_companies")
      .upsert(
        { campaign_id: params.campaign_id, company_id: resolvedCompany },
        { onConflict: "campaign_id,company_id" },
      );
    if (error) errors.push(`campaign_companies: ${error.message}`);
    else companyAdded = true;
  } catch (err: any) {
    errors.push(`campaign_companies: ${err?.message || err}`);
  }

  // 2. contact-level membership (loop, since campaign_contacts expects
  //    one row per contact and we want to count partial successes).
  for (const contactId of params.contact_ids || []) {
    if (!contactId) continue;
    try {
      const { error } = await supabase
        .from("campaign_contacts")
        .upsert(
          {
            campaign_id: params.campaign_id,
            contact_id: contactId,
            status: "active",
            current_step: 0,
          },
          { onConflict: "campaign_id,contact_id" },
        );
      if (error) {
        errors.push(`contact ${contactId}: ${error.message}`);
      } else {
        contactsAdded += 1;
      }
    } catch (err: any) {
      errors.push(`contact ${contactId}: ${err?.message || err}`);
    }
  }

  return {
    ok: errors.length === 0,
    company_added: companyAdded,
    contacts_added: contactsAdded,
    errors,
  };
}

export async function enrichCrmCompanyContacts(company_id: string, signal?: AbortSignal) {
  const url = withGatewayKey(`${API_BASE}/crm/companies/${encodeURIComponent(company_id)}/enrichContacts`);
  const res = await fetch(url, {
    method: "POST",
    headers: { accept: "application/json" },
    signal,
  });
  if (!res.ok) {
    throw new Error(`enrichCrmCompanyContacts ${res.status}`);
  }
  return res.json();
}

export async function getRfpCompanyContext(company_id: string, signal?: AbortSignal) {
  const url = withGatewayKey(`${API_BASE}/rfp/company/${encodeURIComponent(company_id)}/context`);
  const res = await fetch(url, {
    method: "GET",
    headers: { accept: "application/json" },
    signal,
  });
  if (!res.ok) {
    throw new Error(`getRfpCompanyContext ${res.status}`);
  }
  return res.json();
}

export async function generateRfp(body: {
  company_id: string;
  lanes: any[];
  owner?: string;
  template?: string;
}, signal?: AbortSignal) {
  const url = withGatewayKey(`${API_BASE}/rfp/generate`);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    throw new Error(`generateRfp ${res.status}`);
  }
  return res.json();
}

export async function createRfpWorkspace(body: {
  company_id: string;
  name: string;
  lanes: any[];
}, signal?: AbortSignal) {
  const url = withGatewayKey(`${API_BASE}/rfp/workspace`);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    throw new Error(`createRfpWorkspace ${res.status}`);
  }
  return res.json();
}



export async function sendCampaignEmail(campaignEmailId: string) {
  if (!campaignEmailId || typeof campaignEmailId !== "string") {
    throw new Error("sendCampaignEmail requires a valid campaignEmailId");
  }

  if (!SUPABASE_URL) {
    throw new Error("VITE_SUPABASE_URL is not configured");
  }

  const response = await fetch(
    `${SUPABASE_URL}/functions/v1/send-campaign-email`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        campaign_email_id: campaignEmailId,
      }),
    },
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data?.error || data?.message || "Failed to send campaign email",
    );
  }

  return data;
}

export const api = {
  searchCompanies,
  getFilterOptions,
  getCompanyShipments,
  enrichCompany,
  recallCompany,
  saveCampaign,
  saveCompanyToCrm,
  createCompany,
  getEmailThreads,
  getCalendarEvents,
  createAlert,
  sendCampaignEmail,
  kpiFrom,
  getCrmCompanyDetail,
  getCrmCampaigns,
  createCrmCampaign,
  getCrmCampaignDetail,
  addCompanyToCampaign,
  enrichCrmCompanyContacts,
  getRfpCompanyContext,
  generateRfp,
  createRfpWorkspace,

  // Generic HTTP methods for hooks/components
  async get(path: string) {
    const url = withGatewayKey(`${API_BASE}${path}`);
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'accept': 'application/json' }
    });
    if (!res.ok) throw new Error(`GET ${path} failed: ${res.status}`);
    return res.json();
  },

  async post(path: string, body?: any) {
    const url = withGatewayKey(`${API_BASE}${path}`);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept': 'application/json'
      },
      body: body ? JSON.stringify(body) : undefined
    });
    if (!res.ok) throw new Error(`POST ${path} failed: ${res.status}`);
    return res.json();
  }
};

export async function fetchCompanyLanes(params: {
  company: string;
  month?: string;
  origin?: string;
  dest?: string;
  limit?: number;
  offset?: number;
}) {
  const base =
    (typeof process !== "undefined" &&
      (process as any)?.env?.NEXT_PUBLIC_SEARCH_UNIFIED_URL) ||
    (typeof window !== "undefined" && (window as any).__SEARCH_UNIFIED__) ||
    "";
  const serviceBase = String(base || "").replace(/\/$/, "");
  const res = await fetch(`${serviceBase}/public/companyLanes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(`companyLanes ${res.status}`);
  return res.json();
}

export async function fetchCompanyShipments(params: {
  company: string;
  name_norm?: string;
  mode?: "air" | "ocean";
  origin?: string;
  dest?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
  offset?: number;
}) {
  const base =
    (typeof process !== "undefined" &&
      (process as any)?.env?.NEXT_PUBLIC_SEARCH_UNIFIED_URL) ||
    (typeof window !== "undefined" && (window as any).__SEARCH_UNIFIED__) ||
    "";
  const serviceBase = String(base || "").replace(/\/$/, "");
  const res = await fetch(`${serviceBase}/public/companyShipments`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(`companyShipments ${res.status}`);
  return res.json();
}

export async function getCompanyProfileLushia(q: {
  company_id?: string;
  domain?: string;
  company_name?: string;
}) {
  const params = new URLSearchParams();
  if (q.company_id) params.set("company_id", q.company_id);
  if (q.domain) params.set("domain", q.domain);
  if (q.company_name) params.set("company_name", q.company_name);
  const res = await fetch(
    `/api/lit/public/lushia/company?${params.toString()}`,
    { method: "GET" },
  );
  return res.ok
    ? res.json()
    : ({ error: await res.text(), status: res.status } as any);
}

export async function enrichCompanyLushia(body: {
  company_id?: string;
  domain?: string;
  company_name?: string;
}) {
  const res = await fetch(`/api/lit/public/lushia/enrichCompany`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  return res.ok
    ? res.json()
    : ({ error: await res.text(), status: res.status } as any);
}

export async function listContactsLushia(
  who: { company_id?: string; domain?: string; company_name?: string },
  opts?: { dept?: string; limit?: number; offset?: number },
) {
  const params = new URLSearchParams();
  if (who.company_id) params.set("company_id", who.company_id);
  if (who.domain) params.set("domain", who.domain);
  if (who.company_name) params.set("company_name", who.company_name);
  if (opts?.dept) params.set("dept", opts.dept);
  if (opts?.limit != null) params.set("limit", String(opts.limit));
  if (opts?.offset != null) params.set("offset", String(opts.offset));
  const res = await fetch(
    `/api/lit/public/lushia/contacts?${params.toString()}`,
    { method: "GET" },
  );
  return res.ok
    ? res.json()
    : ({ error: await res.text(), status: res.status } as any);
}

/**
 * Get company BOLs (shipments) from ImportYeti via Edge Function
 * Used in: Command Center â Shipments Tab
 */
export async function getCompanyBols(sourceCompanyKey: string, options?: {
  start_date?: string;
  end_date?: string;
  limit?: number;
  offset?: number;
}) {
  if (isDevMode()) {
    return devGetCompanyBols({ company_id: sourceCompanyKey, ...options });
  }

  const headers = await getAuthHeaders();

  const res = await fetch(
    `${SUPABASE_URL}/functions/v1/importyeti-proxy`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "companyBols",
        company_id: sourceCompanyKey,
        start_date: options?.start_date,
        end_date: options?.end_date,
        limit: options?.limit || 25,
        offset: options?.offset || 0,
      }),
    }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`getCompanyBols failed: ${res.status} ${text}`);
  }

  return await res.json();
}

/**
 * Generate AI-powered company brief using Gemini
 * Used in: Command Center â Pre-Call Briefing
 */
export async function generateCompanyBrief(companyId: string) {
  const { data, error } = await supabase.functions.invoke("gemini-brief", {
    body: { company_id: companyId },
  });

  if (error) {
    console.error("generateCompanyBrief error:", error);
    throw new Error(`generateBrief failed: ${error.message || "Unknown error"}`);
  }

  return data;
}

/**
 * Search for contacts using Lusha enrichment
 * Used in: Command Center â Contacts Tab
 */
export async function searchContacts(filters: {
  company?: string;
  title?: string;
  department?: string;
  city?: string;
  state?: string;
}) {
  const { data, error } = await supabase.functions.invoke("lusha-contact-search", {
    body: filters,
  });

  if (error) {
    console.error("searchContacts error:", error);
    throw new Error(`searchContacts failed: ${error.message || "Unknown error"}`);
  }

  return data;
}
export function getOldestShipmentDate(profile?: IyCompanyProfile | null): string | null {
  const dates: Date[] = [];
  if (Array.isArray(profile?.recentBols)) {
    for (const bol of profile.recentBols) {
      const dt = getBolDate(bol);
      if (dt) dates.push(dt);
    }
  }
  if (Array.isArray(profile?.timeSeries)) {
    for (const point of profile.timeSeries) {
      if (typeof point?.month === "string" && /^\d{4}-\d{2}$/.test(point.month)) {
        const dt = new Date(`${point.month}-01T00:00:00.000Z`);
        if (!Number.isNaN(dt.getTime())) dates.push(dt);
      }
    }
  }
  if (!dates.length) return profile?.lastShipmentDate ?? null;
  dates.sort((a, b) => a.getTime() - b.getTime());
  return dates[0].toISOString();
}

export function buildCommandCenterDetailModel(
  profile: IyCompanyProfile | null,
  routeKpis?: IyRouteKpis | null,
  selectedYear?: number | null,
): CommandCenterDetailModel {
  const availableYears = getCommandCenterAvailableYears(profile);
  const fallbackYear =
    (typeof selectedYear === "number" && availableYears.includes(selectedYear) ? selectedYear : undefined) ??
    availableYears[0] ??
    null;

  const scopedSeries = Array.isArray(profile?.timeSeries)
    ? profile!.timeSeries.filter((point) => (fallbackYear ? Number(point?.year) === fallbackYear : true))
    : [];

  const scopedBols = Array.isArray(profile?.recentBols)
    ? profile!.recentBols.filter((bol) => {
        if (!fallbackYear) return true;
        const dt = getBolDate(bol);
        return dt ? dt.getFullYear() === fallbackYear : false;
      })
    : [];

  const monthMap = new Map<number, CommandCenterActivityPoint>();
  for (let i = 0; i < 12; i += 1) {
    monthMap.set(i, {
      month: monthName(i),
      monthIndex: i,
      fcl: 0,
      lcl: 0,
      shipments: 0,
      teu: 0,
      estSpendUsd: 0,
    });
  }

  if (scopedSeries.length) {
    scopedSeries.forEach((point) => {
      const monthIndex =
        typeof point?.month === "string" && /^\d{4}-\d{2}$/.test(point.month)
          ? Number(point.month.slice(5, 7)) - 1
          : -1;
      if (monthIndex < 0 || !monthMap.has(monthIndex)) return;
      const entry = monthMap.get(monthIndex)!;
      entry.fcl += coerceNumber(point?.fclShipments) ?? 0;
      entry.lcl += coerceNumber(point?.lclShipments) ?? 0;
      entry.shipments += coerceNumber(point?.shipments) ?? 0;
      entry.teu += coerceNumber(point?.teu) ?? 0;
      entry.estSpendUsd += coerceNumber(point?.estSpendUsd) ?? 0;
    });
  } else {
    scopedBols.forEach((bol) => {
      const dt = getBolDate(bol);
      if (!dt) return;
      const entry = monthMap.get(dt.getMonth());
      if (!entry) return;
      const teu = coerceNumber(bol?.teu) ?? 0;
      const spend = getEntrySpend(bol);
      entry.shipments += 1;
      entry.teu += teu;
      entry.estSpendUsd += spend;
      if (bol?.lcl === true) entry.lcl += 1;
      else entry.fcl += 1;
    });
  }

  const activitySeries = [...monthMap.values()];
  const shipments = activitySeries.reduce((sum, point) => sum + point.shipments, 0);
  const teu = activitySeries.reduce((sum, point) => sum + point.teu, 0);
  const marketSpendRaw = activitySeries.reduce((sum, point) => sum + point.estSpendUsd, 0);

  const laneMap = new Map<string, { count: number; teu: number; spend: number }>();
  const carrierMap = new Map<string, { count: number; teu: number; spend: number }>();
  const originMap = new Map<string, { count: number; teu: number; spend: number }>();
  const destinationMap = new Map<string, { count: number; teu: number; spend: number }>();
  const hsMap = new Map<string, { description: string; count: number }>();

  scopedBols.forEach((bol) => {
    const teuValue = coerceNumber(bol?.teu) ?? 0;
    const spend = getEntrySpend(bol);
    const lane = bol?.route || "Unknown route";
    const carrier = getEntryCarrier(bol);
    const origin = bol?.origin || "Unknown";
    const destination = bol?.destination || "Unknown";
    const product = getEntryProduct(bol);
    const hsCode = getEntryHsCode(bol);

    const laneRow = laneMap.get(lane) || { count: 0, teu: 0, spend: 0 };
    laneRow.count += 1;
    laneRow.teu += teuValue;
    laneRow.spend += spend;
    laneMap.set(lane, laneRow);

    if (carrier) {
      const row = carrierMap.get(carrier) || { count: 0, teu: 0, spend: 0 };
      row.count += 1;
      row.teu += teuValue;
      row.spend += spend;
      carrierMap.set(carrier, row);
    }

    const originRow = originMap.get(origin) || { count: 0, teu: 0, spend: 0 };
    originRow.count += 1;
    originRow.teu += teuValue;
    originRow.spend += spend;
    originMap.set(origin, originRow);

    const destRow = destinationMap.get(destination) || { count: 0, teu: 0, spend: 0 };
    destRow.count += 1;
    destRow.teu += teuValue;
    destRow.spend += spend;
    destinationMap.set(destination, destRow);

    if (hsCode || product) {
      const key = hsCode || product || "Unknown";
      const row = hsMap.get(key) || { description: product || "—", count: 0 };
      row.count += 1;
      if (!row.description && product) row.description = product;
      hsMap.set(key, row);
    }
  });

  const toAggregateRows = (map: Map<string, { count: number; teu: number; spend: number }>) =>
    [...map.entries()]
      .map(([label, stats]) => ({
        label,
        count: stats.count,
        teu: stats.teu || null,
        spend: stats.spend || null,
      }))
      .sort((a, b) => b.count - a.count);

  const tradeLanes = toAggregateRows(laneMap);
  const carriers = toAggregateRows(carrierMap);
  const locations = {
    origins: toAggregateRows(originMap).slice(0, 12),
    destinations: toAggregateRows(destinationMap).slice(0, 12),
  };

  const hsCodes = [...hsMap.entries()]
    .map(([hsCode, row]) => ({
      hsCode,
      description: row.description || "—",
      count: row.count,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 16);

  const products = hsCodes.map((row) => ({
    product: row.description,
    hsCode: row.hsCode,
    count: row.count,
  }));

  const shipmentLedger = scopedBols
    .sort((a, b) => {
      const at = getBolDate(a)?.getTime() ?? 0;
      const bt = getBolDate(b)?.getTime() ?? 0;
      return bt - at;
    })
    .slice(0, 50)
    .map((bol) => ({
      date: bol?.date ?? null,
      bolNumber: bol?.bolNumber ?? null,
      teu: bol?.teu ?? null,
      carrier: getEntryCarrier(bol),
      route: bol?.route ?? null,
      product: getEntryProduct(bol),
      hsCode: getEntryHsCode(bol),
    }));

  const monthlyPivot = activitySeries.map((point) => ({
    month: point.month,
    shipments: point.shipments,
    teu: point.teu || null,
    estSpendUsd: point.estSpendUsd || null,
  }));

  const latestShipmentDate =
    scopedBols
      .map((bol) => getBolDate(bol))
      .filter((value): value is Date => Boolean(value))
      .sort((a, b) => b.getTime() - a.getTime())[0]
      ?.toISOString() ??
    profile?.lastShipmentDate ??
    null;

  const oldestShipmentDate = getOldestShipmentDate(profile);
  const fclShipments =
    activitySeries.reduce((sum, point) => sum + point.fcl, 0) ||
    getFclShipments12m(profile) ||
    0;
  const lclShipments =
    activitySeries.reduce((sum, point) => sum + point.lcl, 0) ||
    getLclShipments12m(profile) ||
    0;

  const ratioBase = (fclShipments || 0) + (lclShipments || 0);
  const fclRatioPct = ratioBase > 0 ? (fclShipments / ratioBase) * 100 : null;
  const avgTeuPerShipment = shipments > 0 ? teu / shipments : null;
  const avgTeuPerMonth = shipments > 0 ? shipments / 12 : null;

  let statusLabel = "Active shipper";
  if ((shipments || 0) > 1000) statusLabel = "High volume shipper";
  else if (latestShipmentDate) {
    const daysSince =
      (Date.now() - new Date(latestShipmentDate).getTime()) / (1000 * 60 * 60 * 24);
    if (daysSince > 180) statusLabel = "Inactive";
  }
  const strongestMonth = Math.max(...activitySeries.map((point) => point.shipments), 0);
  if (shipments > 0 && strongestMonth / shipments > 0.35 && shipments < 1000) {
    statusLabel = "Seasonal";
  }

  const marketSpendUsd =
    marketSpendRaw ||
    coerceNumber(profile?.estSpendUsd12m) ||
    coerceNumber(routeKpis?.estSpendUsd12m) ||
    null;

  return {
    availableYears,
    selectedYear: fallbackYear,
    oldestShipmentDate,
    latestShipmentDate,
    marketSpendUsd,
    shipments: shipments || coerceNumber(routeKpis?.shipmentsLast12m) || coerceNumber(profile?.totalShipments) || null,
    teu: teu || coerceNumber(routeKpis?.teuLast12m) || null,
    fclShipments: fclShipments || null,
    lclShipments: lclShipments || null,
    fclRatioPct,
    avgTeuPerShipment,
    avgTeuPerMonth,
    statusLabel,
    activitySeries,
    tradeLanes: tradeLanes.length ? tradeLanes : (routeKpis?.topRoutesLast12m || []).map((route) => ({
      label: route.route,
      count: coerceNumber(route.shipments) || 0,
      teu: coerceNumber(route.teu),
      spend: null,
    })),
    carriers,
    locations,
    hsCodes,
    products,
    shipmentLedger,
    monthlyPivot,
  };
}

// ============================================================================
// LIT Outbound Engine — Phase A (append-only)
//
// Direct-Supabase helpers for the new Outbound tables created in
// `supabase/migrations/20260424000000_create_lit_outbound_schema.sql`.
//
// Rules for this block:
//   - Append-only. Do not modify existing helpers above.
//   - No helper selects raw OAuth tokens from `lit_oauth_tokens`
//     (RLS blocks it anyway — tokens are service-role only).
//   - RLS does the user scoping; client-side `.eq('user_id', ...)` is
//     omitted unless needed for a secondary filter (e.g. is_primary).
// ============================================================================

import type {
  LitSequenceRow,
  LitSequenceInput,
  LitCampaignStepRow,
  LitCampaignStepInput,
  LitOutreachHistoryRow,
  LitEmailAccountRow,
  LitCampaignReadiness,
} from "@/types/lit-outbound";

async function getCurrentUserIdOrThrow(): Promise<string> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const userId = data.session?.user?.id;
  if (!userId) throw new Error("No active Supabase session");
  return userId;
}

/**
 * Resolve the caller's active org_id from `org_members`. Used by mutating
 * code paths that must stamp `org_id` on the inserted row (Sub-project A
 * campaign org-scoping — `lit_campaigns.org_id` is NOT NULL and the RLS
 * INSERT policy requires the value to match an active org_members row).
 *
 * Picks the earliest-joined active membership when the user has multiple.
 * Throws (rather than returning null) so callers fail loud at the call site
 * instead of writing a null that the NOT NULL constraint would reject with
 * a less helpful Postgres error.
 */
async function resolveActiveOrgIdOrThrow(userId: string): Promise<string> {
  const { data, error } = await supabase
    .from("org_members")
    .select("org_id")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("joined_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) {
    throw new Error(`resolveActiveOrgId: ${error.message}`);
  }
  const orgId = (data as any)?.org_id ?? null;
  if (!orgId) {
    throw new Error(
      "No active org membership found for current user; cannot create org-scoped record",
    );
  }
  return orgId as string;
}

// ---------------- Sequences ----------------

export async function listSequences(
  opts: { status?: string; limit?: number } = {},
): Promise<LitSequenceRow[]> {
  let query = supabase
    .from("lit_sequences")
    .select("*")
    .order("updated_at", { ascending: false });
  if (opts.status) query = query.eq("status", opts.status);
  if (opts.limit) query = query.limit(opts.limit);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as LitSequenceRow[];
}

export async function getSequence(
  sequenceId: string,
): Promise<LitSequenceRow | null> {
  const { data, error } = await supabase
    .from("lit_sequences")
    .select("*")
    .eq("id", sequenceId)
    .maybeSingle();
  if (error) throw error;
  return (data as LitSequenceRow) ?? null;
}

export async function createSequence(
  input: LitSequenceInput,
): Promise<LitSequenceRow> {
  const userId = await getCurrentUserIdOrThrow();
  const payload = {
    user_id: userId,
    name: input.name,
    description: input.description ?? null,
    channel: input.channel ?? "email",
    status: input.status ?? "draft",
    metadata: input.metadata ?? {},
  };
  const { data, error } = await supabase
    .from("lit_sequences")
    .insert(payload)
    .select("*")
    .single();
  if (error) throw error;
  return data as LitSequenceRow;
}

export async function updateSequence(
  sequenceId: string,
  patch: Partial<LitSequenceInput>,
): Promise<LitSequenceRow> {
  const updates: Record<string, unknown> = {};
  if (patch.name !== undefined) updates.name = patch.name;
  if (patch.description !== undefined) updates.description = patch.description;
  if (patch.channel !== undefined) updates.channel = patch.channel;
  if (patch.status !== undefined) updates.status = patch.status;
  if (patch.metadata !== undefined) updates.metadata = patch.metadata;
  const { data, error } = await supabase
    .from("lit_sequences")
    .update(updates)
    .eq("id", sequenceId)
    .select("*")
    .single();
  if (error) throw error;
  return data as LitSequenceRow;
}

/**
 * Upsert helper for the builder: if `id` is provided, update in place;
 * otherwise insert. Returns the resulting row.
 */
export async function upsertSequence(
  input: LitSequenceInput & { id?: string },
): Promise<LitSequenceRow> {
  if (input.id) {
    return updateSequence(input.id, input);
  }
  return createSequence(input);
}

// ---------------- Campaign steps ----------------

export async function listCampaignSteps(
  campaignId: string,
): Promise<LitCampaignStepRow[]> {
  const { data, error } = await supabase
    .from("lit_campaign_steps")
    .select("*")
    .eq("campaign_id", campaignId)
    .order("step_order", { ascending: true });
  if (error) throw error;
  return (data ?? []) as LitCampaignStepRow[];
}

export async function upsertCampaignStep(
  input: LitCampaignStepInput & { subject_b?: string | null },
): Promise<LitCampaignStepRow> {
  const userId = await getCurrentUserIdOrThrow();
  const payload: Record<string, unknown> = {
    campaign_id: input.campaign_id,
    sequence_id: input.sequence_id ?? null,
    user_id: userId,
    step_order: input.step_order,
    channel: input.channel ?? "email",
    step_type: input.step_type ?? "email",
    subject: input.subject ?? null,
    body: input.body ?? null,
    delay_days: input.delay_days ?? 0,
    delay_hours: input.delay_hours ?? 0,
    metadata: input.metadata ?? {},
  };
  // A/B variant — only set when caller passes the field. Pass null to
  // explicitly clear an existing variant.
  if (Object.prototype.hasOwnProperty.call(input, "subject_b")) {
    payload.subject_b = input.subject_b ?? null;
  }
  if (input.id) payload.id = input.id;

  const { data, error } = await supabase
    .from("lit_campaign_steps")
    .upsert(payload, { onConflict: "campaign_id,step_order" })
    .select("*")
    .single();
  if (error) throw error;
  return data as LitCampaignStepRow;
}

export async function deleteCampaignStep(stepId: string): Promise<void> {
  const { error } = await supabase
    .from("lit_campaign_steps")
    .delete()
    .eq("id", stepId);
  if (error) throw error;
}

// ---------------- Outreach history ----------------

export async function listOutreachHistory(
  opts: {
    campaignId?: string;
    campaignStepId?: string;
    contactId?: string;
    eventType?: string;
    limit?: number;
  } = {},
): Promise<LitOutreachHistoryRow[]> {
  let query = supabase
    .from("lit_outreach_history")
    .select("*")
    .order("occurred_at", { ascending: false });
  if (opts.campaignId) query = query.eq("campaign_id", opts.campaignId);
  if (opts.campaignStepId) query = query.eq("campaign_step_id", opts.campaignStepId);
  if (opts.contactId) query = query.eq("contact_id", opts.contactId);
  if (opts.eventType) query = query.eq("event_type", opts.eventType);
  if (opts.limit) query = query.limit(opts.limit);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as LitOutreachHistoryRow[];
}

// ---------------- Email accounts (metadata only; tokens are service-role) ----------------

export async function listEmailAccounts(): Promise<LitEmailAccountRow[]> {
  const { data, error } = await supabase
    .from("lit_email_accounts")
    .select("*")
    .order("is_primary", { ascending: false })
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as LitEmailAccountRow[];
}

export async function getPrimaryEmailAccount(): Promise<LitEmailAccountRow | null> {
  const { data, error } = await supabase
    .from("lit_email_accounts")
    .select("*")
    .eq("is_primary", true)
    .eq("status", "connected")
    .maybeSingle();
  if (error) throw error;
  return (data as LitEmailAccountRow) ?? null;
}

export type ManualRecipientInput = {
  email: string;
  first_name?: string;
  last_name?: string;
  company_name?: string;
};

/**
 * launchCampaign — invoke the queue-campaign-recipients edge function.
 *
 * Builds the recipient roster from:
 *   1. enriched contacts attached to the campaign's companies, AND
 *   2. any manualEmails passed in (typed in the audience picker)
 *
 * The function dedupes both sources, upserts into lit_campaign_contacts
 * (status='pending', next_send_at=now()), persists manualEmails to
 * lit_campaigns.metrics.manual_recipients so re-launch keeps them, and
 * flips status='active'. Dispatcher's next tick picks them up.
 */
export async function launchCampaign(
  campaignId: string,
  manualEmails: ManualRecipientInput[] = [],
  restartCompleted = false,
): Promise<
  | { ok: true; queued: number; skipped: number; restarted?: number }
  | { ok: false; error: string; restartable?: number; suppressed?: number }
> {
  if (!campaignId) return { ok: false, error: "missing_campaign_id" };
  try {
    const { data, error } = await supabase.functions.invoke("queue-campaign-recipients", {
      body: { campaign_id: campaignId, manual_emails: manualEmails, restart_completed: restartCompleted },
    });
    if (error) return { ok: false, error: error.message || "invoke_failed" };
    if (data?.ok) {
      return {
        ok: true,
        queued: Number(data.queued ?? 0),
        skipped: Number(data.skipped ?? 0),
        restarted: Number(data.restarted ?? 0),
      };
    }
    return { ok: false, error: String(data?.error || "launch_failed"), restartable: Number(data?.restartable ?? 0), suppressed: Number(data?.suppressed ?? 0) };
  } catch (e: any) {
    return { ok: false, error: e?.message || "launch_threw" };
  }
}

/**
 * disconnectEmailAccount — soft-disconnect a Gmail/Outlook mailbox.
 *
 * Marks the account as disconnected (preserves audit trail) and drops the
 * stored OAuth tokens so no further sends can use this account. The user
 * can reconnect later, which re-runs the OAuth flow and writes fresh
 * tokens.
 *
 * RLS lets the user touch only their own rows.
 */
export async function disconnectEmailAccount(
  accountId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!accountId) return { ok: false, error: "missing_account_id" };
  try {
    // Drop tokens first so the row's tokens are revoked even if the
    // status update later fails for any reason.
    const { error: tokErr } = await supabase
      .from("lit_oauth_tokens")
      .delete()
      .eq("email_account_id", accountId);
    if (tokErr) return { ok: false, error: tokErr.message };

    const { error: acctErr } = await supabase
      .from("lit_email_accounts")
      .update({
        status: "disconnected",
        is_primary: false,
        error_message: "disconnected by user",
        updated_at: new Date().toISOString(),
      })
      .eq("id", accountId);
    if (acctErr) return { ok: false, error: acctErr.message };
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || "disconnect_failed" };
  }
}

// ---------------- Campaign readiness (computed) ----------------

/**
 * Readiness snapshot for the Outbound UI. Composed from three safe
 * reads (campaign_companies count, campaign_steps count, primary email
 * account). Does not launch, dispatch, or send anything — purely a
 * read-only health-check the UI surfaces as a checklist.
 */
export async function getCampaignReadiness(
  campaignId: string,
): Promise<LitCampaignReadiness> {
  const [recipientsRes, stepsRes, inboxRes] = await Promise.all([
    supabase
      .from("lit_campaign_companies")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaignId),
    supabase
      .from("lit_campaign_steps")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaignId),
    supabase
      .from("lit_email_accounts")
      .select("email")
      .eq("is_primary", true)
      .eq("status", "connected")
      .maybeSingle(),
  ]);

  if (recipientsRes.error) throw recipientsRes.error;
  if (stepsRes.error) throw stepsRes.error;
  // inboxRes.error is tolerated — RLS misconfig or missing table would
  // still let readiness surface "no inbox" honestly.

  const recipientCount = recipientsRes.count ?? 0;
  const stepCount = stepsRes.count ?? 0;
  const primaryEmail = (inboxRes.data as { email?: string } | null)?.email ?? null;

  const blockers: string[] = [];
  if (!recipientCount) blockers.push("Add at least one recipient company");
  if (!stepCount) blockers.push("Add at least one sequence step");
  if (!primaryEmail) blockers.push("Connect a primary email inbox");

  return {
    campaign_id: campaignId,
    has_recipients: recipientCount > 0,
    recipient_count: recipientCount,
    has_steps: stepCount > 0,
    step_count: stepCount,
    has_connected_inbox: Boolean(primaryEmail),
    primary_inbox_email: primaryEmail,
    blockers,
  };
}

// ---------------- Campaign drafts (Phase C, append-only) ----------------

/**
 * Create a draft campaign in `lit_campaigns`. The base table has no
 * `description` column, so the description (when provided) lands in
 * the `metrics` JSONB under the `description` key. RLS already
 * scopes inserts to the authenticated user.
 */
export async function createCampaignDraft(input: {
  name: string;
  channel?: string;
  description?: string | null;
  metrics?: Record<string, unknown>;
  // Sub-project J: persisted launch anchor + TZ.
  scheduled_start_at?: string | null;
  send_timezone?: string;
}): Promise<{
  id: string;
  name: string;
  status: string;
  channel: string | null;
  metrics: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}> {
  const userId = await getCurrentUserIdOrThrow();
  const orgId = await resolveActiveOrgIdOrThrow(userId);
  const metrics: Record<string, unknown> = { ...(input.metrics ?? {}) };
  if (input.description && input.description.trim()) {
    metrics.description = input.description.trim();
  }
  const insertRow: Record<string, unknown> = {
    user_id: userId,
    org_id: orgId,
    name: input.name,
    channel: input.channel ?? "email",
    status: "draft",
    metrics,
  };
  if (input.scheduled_start_at !== undefined) {
    insertRow.scheduled_start_at = input.scheduled_start_at;
  }
  if (input.send_timezone !== undefined) {
    insertRow.send_timezone = input.send_timezone;
  }
  const { data, error } = await supabase
    .from("lit_campaigns")
    .insert(insertRow)
    .select("id, name, status, channel, metrics, created_at, updated_at")
    .single();
  if (error) {
    const code = error.code ? ` ${error.code}` : "";
    throw new Error(`createCampaignDraft${code}: ${error.message}`);
  }
  return data as any;
}

/**
 * Bulk-attach saved companies to a campaign. Writes to
 * `lit_campaign_companies` keyed on UNIQUE(campaign_id, company_id).
 *
 * RLS on this table only registers SELECT / INSERT / DELETE policies —
 * there is no UPDATE policy. Even when called with ignoreDuplicates,
 * supabase-js / PostgREST has been observed to require the UPDATE
 * policy because of how `INSERT ... ON CONFLICT (cols) DO NOTHING`
 * can still trip planner-level UPDATE evaluation, returning 42501
 * "new row violates row-level security policy".
 *
 * To dodge the conflict path entirely we run two simple, RLS-safe
 * queries:
 *   1. SELECT existing (campaign_id, company_id) rows for the inputs.
 *   2. Plain INSERT only the missing pairs — no upsert, no ON CONFLICT.
 *
 * The INSERT therefore never touches the UPDATE policy. If the input
 * is fully redundant we return 0 without issuing any write at all.
 * A 23505 unique-violation from a concurrent writer (rare for this
 * UI) is swallowed because the desired end state is already achieved.
 *
 * Returns the count of rows newly inserted. Re-runs with the same
 * input return 0 — the correct, idempotent answer.
 */
export async function attachCompaniesToCampaign(
  campaignId: string,
  companyIds: string[],
): Promise<number> {
  if (!campaignId || !Array.isArray(companyIds) || companyIds.length === 0) {
    return 0;
  }
  const cleanIds = Array.from(
    new Set(
      companyIds.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      ),
    ),
  );
  if (cleanIds.length === 0) return 0;

  // Step 1: SELECT existing pairs. RLS allows SELECT for the parent
  // campaign owner.
  const { data: existingRows, error: selectError } = await supabase
    .from("lit_campaign_companies")
    .select("company_id")
    .eq("campaign_id", campaignId)
    .in("company_id", cleanIds);
  if (selectError) {
    const code = selectError.code ? ` ${selectError.code}` : "";
    throw new Error(
      `attachCompaniesToCampaign select${code}: ${selectError.message}`,
    );
  }

  const existing = new Set(
    ((existingRows ?? []) as Array<{ company_id: string }>).map(
      (r) => r.company_id,
    ),
  );
  const toInsert = cleanIds.filter((id) => !existing.has(id));
  if (toInsert.length === 0) {
    return 0;
  }

  // Step 2: plain INSERT — no upsert, no ON CONFLICT. Only the INSERT
  // policy is evaluated.
  const rows = toInsert.map((company_id) => ({
    campaign_id: campaignId,
    company_id,
  }));
  const { error: insertError, count } = await supabase
    .from("lit_campaign_companies")
    .insert(rows, { count: "exact" });

  if (insertError) {
    // Race window between SELECT and INSERT: another writer just
    // inserted the same pair. Desired state already achieved; no-op.
    if (insertError.code === "23505") {
      return 0;
    }
    const code = insertError.code ? ` ${insertError.code}` : "";
    throw new Error(
      `attachCompaniesToCampaign insert${code}: ${insertError.message}`,
    );
  }
  return count ?? rows.length;
}

// ---------------- Campaign contact enrichment (Phase D-0b) ----------------

/**
 * Persona filter passed to the `enrich-campaign-contacts` Edge
 * Function. All fields are optional — Apollo's people search accepts
 * any subset.
 */
export interface EnrichCampaignContactsPersona {
  departments?: string[];
  seniorities?: string[];
  titles?: string[];
}

export interface EnrichCampaignContactsOptions {
  companyIds?: string[];
  limitPerCompany?: number;
  persona?: EnrichCampaignContactsPersona;
  force?: boolean;
}

export interface EnrichCampaignContactsError {
  company_id?: string;
  stage: string;
  message: string;
}

export interface EnrichCampaignContactsResult {
  ok: true;
  campaign_id: string;
  companies_attempted: number;
  companies_skipped_no_domain: number;
  companies_skipped_already_enriched: number;
  providers_used: { apollo: number; hunter: number; lusha: number };
  contacts_inserted: number;
  contacts_existing: number;
  errors: EnrichCampaignContactsError[];
  notes?: string[];
}

/**
 * Invoke the `enrich-campaign-contacts` Edge Function (D-0a).
 *
 * Append-only helper. Not called from anywhere yet — the UI wiring
 * (D-4) lands behind an explicit user click on the campaign detail
 * page. Existing api.ts helpers are untouched.
 *
 * Throws when the function reports `ok: false` (including the daily
 * guard `ALREADY_RAN_TODAY`) so the caller can surface a real error.
 * On `ok: true` returns the typed summary so the caller can render
 * inserted / existing / skipped counts.
 */
export async function enrichCampaignContacts(
  campaignId: string,
  opts: EnrichCampaignContactsOptions = {},
): Promise<EnrichCampaignContactsResult> {
  if (!campaignId || typeof campaignId !== "string") {
    throw new Error("enrichCampaignContacts: campaign_id is required");
  }

  const { data, error } = await supabase.functions.invoke(
    "enrich-campaign-contacts",
    {
      body: {
        campaign_id: campaignId,
        company_ids: opts.companyIds,
        limit_per_company: opts.limitPerCompany,
        persona: opts.persona,
        force: opts.force,
      },
    },
  );

  if (error) {
    // supabase.functions.invoke surfaces non-2xx responses as `error`.
    // Read the underlying message verbatim so callers see the real
    // 401 / 403 / 404 / 500 reason from the Edge Function.
    const message = error?.message || "enrich-campaign-contacts failed";
    throw new Error(`enrichCampaignContacts: ${message}`);
  }

  if (!data || typeof data !== "object") {
    throw new Error("enrichCampaignContacts: empty response from Edge Function");
  }

  const payload = data as
    | EnrichCampaignContactsResult
    | { ok: false; error?: string; code?: string };

  if (payload.ok !== true) {
    const failure = payload as { ok: false; error?: string; code?: string };
    const codePart = failure.code ? ` ${failure.code}` : "";
    const messagePart = failure.error || "Unknown enrichment failure";
    throw new Error(`enrichCampaignContacts${codePart}: ${messagePart}`);
  }

  return payload;
}

// ---------------- Gmail OAuth start (Settings → Integrations) ----------------

/**
 * Kick off the Gmail OAuth flow from Settings > Integrations.
 *
 * Returns one of:
 *   { url: string }           — redirect the browser here to start consent
 *   { setupRequired: true }   — edge function not deployed (404 / NOT_FOUND)
 *   { configError: true }     — Supabase client not available (env vars missing)
 *   { error: string }         — any other failure
 *
 * Distinguishes "function not deployed" from real errors so the UI can
 * show an honest "setup required" card instead of a generic error.
 * Never exposes OAuth credentials — only invokes the edge function which
 * returns a signed consent URL.
 */
// Shared classifier: bucket a supabase.functions.invoke error into the
// UI's three buckets (configError / setupRequired / error). Handles
// FunctionsFetchError ("Failed to send a request to the Edge Function"),
// 404 / NOT_FOUND, the mock-client "Supabase not available" leak, and
// generic provider errors.
function classifyFunctionError(
  err: unknown,
):
  | { configError: true }
  | { setupRequired: true }
  | { error: string } {
  const msg = String((err as any)?.message || (err as any) || "");
  const lower = msg.toLowerCase();
  const status = (err as any)?.status ?? (err as any)?.context?.status;
  if (lower.includes("supabase not available") || lower.includes("supabase credentials")) {
    return { configError: true };
  }
  if (
    status === 404 ||
    lower.includes("not_found") ||
    lower.includes("not found") ||
    lower.includes("404") ||
    // FunctionsFetchError — emitted when the function isn't reachable.
    // Most often this means it's not deployed yet on the project, or the
    // deployed slug doesn't match. Surface as setup-required.
    lower.includes("failed to send a request to the edge function") ||
    (err as any)?.name === "FunctionsFetchError"
  ) {
    return { setupRequired: true };
  }
  return { error: msg || "Edge Function call failed" };
}

/**
 * startEmailOAuth — invoke the deployed `email-oauth-start` Edge Function.
 *
 * Backend contract:
 *   request:  { provider: 'gmail'|'outlook', org_id: string }
 *   success:  { ok: true, provider, auth_url }
 *   error:    { ok: false, error }
 *
 * Returns { url } on success — the caller navigates `window.location.href = url`.
 */
export async function startEmailOAuth(
  provider: "gmail" | "outlook",
  orgId: string | null | undefined,
): Promise<
  { url: string } | { setupRequired: true } | { configError: true } | { error: string }
> {
  if (!orgId) {
    return { error: "No workspace selected. Sign out and back in, then retry." };
  }
  try {
    const { isSupabaseAvailable } = await import("@/lib/supabase");
    if (!isSupabaseAvailable()) {
      return { configError: true };
    }
  } catch {
    return { configError: true };
  }

  try {
    const { data, error } = await supabase.functions.invoke("email-oauth-start", {
      body: { provider, org_id: orgId },
    });

    if (error) {
      return classifyFunctionError(error);
    }
    if (data && (data as any).ok === true && typeof (data as any).auth_url === "string") {
      return { url: (data as any).auth_url as string };
    }
    if (data && typeof (data as any).error === "string") {
      return { error: (data as any).error as string };
    }
    return { error: "Unexpected response from email-oauth-start" };
  } catch (e) {
    return classifyFunctionError(e);
  }
}

/**
 * Back-compat wrappers — keep the old names so existing call sites work.
 * Both delegate to `startEmailOAuth(provider, orgId)`.
 */
export async function startGmailOAuth(
  orgId: string | null | undefined,
): Promise<
  { url: string } | { setupRequired: true } | { configError: true } | { error: string }
> {
  return startEmailOAuth("gmail", orgId);
}

export async function startOutlookOAuth(
  orgId: string | null | undefined,
): Promise<
  { url: string } | { setupRequired: true } | { configError: true } | { error: string }
> {
  return startEmailOAuth("outlook", orgId);
}

/**
 * sendTestEmail — invoke the send-test-email Edge Function.
 * Sends a test email from the user's primary connected mailbox.
 */
export async function sendTestEmail(
  toEmail: string,
  subject?: string,
  body?: string,
  includeSignature?: boolean,
  campaignId?: string | null,
): Promise<
  | { ok: true; messageId: string | null; provider: string; from: string; to: string }
  | { setupRequired: true }
  | { configError: true }
  | { error: string }
> {
  try {
    const { isSupabaseAvailable } = await import("@/lib/supabase");
    if (!isSupabaseAvailable()) {
      return { configError: true };
    }
  } catch {
    return { configError: true };
  }

  try {
    const { data, error } = await supabase.functions.invoke("send-test-email", {
      body: { toEmail, subject, body, includeSignature, campaign_id: campaignId ?? null },
    });

    if (error) {
      return classifyFunctionError(error);
    }

    if (data && (data as any).ok === true) {
      return {
        ok: true,
        messageId: (data as any).message_id ?? null,
        provider: String((data as any).provider || ""),
        from: String((data as any).from || ""),
        to: String((data as any).to || toEmail),
      };
    }

    if (data && typeof (data as any).error === "string") {
      return { error: (data as any).error as string };
    }

    return { error: "Unexpected response from send-test-email" };
  } catch (e) {
    return classifyFunctionError(e);
  }
}

/* ── Pulse Coach ──────────────────────────────────────────────────── */

// Pulse Coach types + implementations moved to frontend/src/api/pulse.ts on
// 2026-05-30 as part of the api domain split. Re-exported here for backwards
// compatibility — existing imports from "@/lib/api" keep working. New code
// should import from "@/api/pulse" directly.
export type {
  CoachNudge,
  WorkspaceLane,
  PulseCoachResult,
  CoachCardV2,
  CoachContextSnapshot,
  PulseCoachV2Result,
  PulseCoachAnswer,
} from "@/api/pulse";
export {
  getPulseCoachV2,
  askPulseCoach,
  getPulseCoachNudges,
  mapCardToLegacyNudge,
} from "@/api/pulse";
