/**
 * Phase 4 — Revenue Opportunity sizing.
 *
 * Pure functions that turn shipment + lane benchmark data into per-service-
 * line revenue opportunity estimates a freight account manager would actually
 * trust. Six service lines: Ocean (FCL/LCL), Customs Brokerage, Drayage, Air,
 * Warehousing, Domestic Trucking.
 *
 * Hard rules:
 * - Never fabricate inputs. If a number we'd need is missing, return
 *   `{ value: null, confidence: "insufficient_data", reason: "..." }`.
 * - Use industry-standard per-unit fees (no markups, no fantasy multiples).
 * - Keep math transparent — every service line exposes the inputs and the
 *   formula it used, so the UI can show methodology and a rep can defend
 *   the number on a call.
 */
import {
  matchAllRoutesForCompany,
  type FreightLane,
  type TopRouteMatch,
} from "@/lib/freightRateBenchmark";

// ---------- Industry-standard per-unit fees -----------------------------
//
// All numbers here are public-information benchmarks (Drewry, Xeneta,
// FreightWaves SONAR, USDA AMS, NMFTA published rate guides). They're
// conservative midpoints, not a salesperson's wish-list.

/** Customs brokerage entry fee — single-entry HBL, no special permits. */
const CUSTOMS_FEE_PER_FCL_ENTRY = 150;
const CUSTOMS_FEE_PER_LCL_ENTRY = 200;

/** Average drayage cost per pull (US East/West Coast blended, 2026). */
const DRAYAGE_PER_FCL_USD = 450;

/** Average post-port domestic trucking move per FCL (one-way ~600 mi). */
const DOMESTIC_FTL_PER_FCL_USD = 1200;

/** Air freight effective per-kg rate (general cargo, transpac mid-2026). */
const AIR_RATE_PER_KG_USD = 2.8;

/** LCL benchmark $/TEU when no carrier-disclosed rate is available. */
const LCL_BENCHMARK_USD_PER_TEU = 850;

// ---------- Types --------------------------------------------------------

export type ConfidenceLevel = "high" | "medium" | "low" | "insufficient_data";

export interface DrayageRollup {
  total_est_usd: number;
  total_low_usd: number;
  total_high_usd: number;
  bol_count: number;
}

/**
 * Per-route row from `lit_drayage_estimates`, grouped by
 * (pod_unloc, destination_city, destination_state). Matches the shape
 * returned by `useDrayageRollup` in `@/lib/api/drayageRollup`.
 */
export interface DrayageRollupRouteRow {
  pod_unloc: string | null;
  destination_city: string | null;
  destination_state: string | null;
  miles: number | null;
  containers_eq: number;
  est_cost_usd: number;
  est_cost_low_usd: number;
  est_cost_high_usd: number;
  bol_count: number;
}

/**
 * Discriminated status carried by `ServiceLineEstimate.status`. When the
 * drayage rollup is empty, callers should render a "not yet calculated"
 * empty state with a "Compute now" affordance instead of fabricating a
 * default cost.
 */
export type ServiceLineStatus = "ok" | "not_calculated";

export type ServiceLineEstimate = {
  serviceLine: string;
  /** Annualized revenue opportunity in USD. null when inputs are missing. */
  value: number | null;
  confidence: ConfidenceLevel;
  /** Human-readable explanation of the inputs and formula. */
  reason: string;
  /** Detail rows for the UI methodology popover. */
  inputs: Array<{ label: string; value: string }>;
  /**
   * Optional status discriminator. Currently used by the drayage line so
   * the UI can distinguish "we have a real rollup" from "no rollup has
   * been computed yet — show a Compute now affordance".
   */
  status?: ServiceLineStatus;
  /** Optional per-route breakdown (drayage line, when status is 'ok'). */
  breakdown?: Array<{
    route: string;
    cost: number;
    containers: number;
  }>;
};

export type CrossSellSignal = {
  id: string;
  title: string;
  body: string;
  /** "info" | "buy" | "risk" — drives card color. */
  tone: "info" | "buy" | "risk";
};

export type WinRateScenario = {
  label: string;
  rate: number;
  value: number;
};

export type RevenueOpportunityReport = {
  companyName: string | null;
  totalAddressableSpend: number;
  scenarios: WinRateScenario[];
  serviceLines: {
    ocean: ServiceLineEstimate;
    customs: ServiceLineEstimate;
    drayage: ServiceLineEstimate;
    air: ServiceLineEstimate;
    trucking: ServiceLineEstimate;
  };
  crossSellSignals: CrossSellSignal[];
  /** ISO date of the benchmark snapshot used. */
  benchmarkAsOf: string | null;
  /** True when at least the ocean line could be sized. */
  hasUsableData: boolean;
};

// ---------- Inputs container --------------------------------------------

export type DrayagePlanningScenario = {
  method: "historical_port_mix_to_company_address";
  value: number;
  low: number;
  high: number;
  annual_teu: number;
  modeledTeu: number;
  excludedTeu: number;
  coveragePct: number;
  destination_city: string;
  destination_state: string;
  fuel_rate_source: string;
  destination_precision: "census_street" | "nominatim_city";
  year_start: string;
  year_end: string;
  breakdown: Array<{
    port: string; code: string; miles: number; sharePct: number;
    allocatedTeu: number; estimatedUsd: number;
  }>;
};

export type RevenueOpportunityInputs = {
  companyName?: string | null;
  /** Total shipments in the last 12 months. */
  shipments12m?: number | null;
  /** TEU in the last 12 months. */
  teu12m?: number | null;
  /** FCL ship count (last 12m). */
  fclShipments12m?: number | null;
  /** LCL ship count (last 12m). */
  lclShipments12m?: number | null;
  /** Top routes (route + ourShipments + ourTeu). */
  topRoutes?: any[] | null;
  /** Latest reference benchmarks. */
  benchmarkLanes?: FreightLane[] | null;
  /** Top HS codes — used to gate the air-freight estimate. */
  hsProfile?: any[] | null;
  /** Carrier mix — used to flag carrier dependency. */
  carrierMix?: any[] | null;
  /** Importer-reported total shipping cost (BOL customs value). */
  importerSelfReportedSpend12m?: number | null;
  /** Drayage rollup from `lit_drayage_estimates` (Pulse LIVE). */
  drayageRollup?: DrayageRollup | null;
  /**
   * Per-route drayage rollup from `lit_drayage_estimates`, grouped by
   * (pod_unloc, destination_city, destination_state). When provided and
   * non-empty, takes precedence over `drayageRollup` and supplies a
   * per-route breakdown for the UI. When empty/null, drayage will return
   * `{ status: 'not_calculated' }` instead of fabricating a fallback.
   */
  drayageRollupRoutes?: DrayageRollupRouteRow[] | null;
  drayagePlanningScenario?: DrayagePlanningScenario | null;
  drayageUnavailableReason?: string | null;
};

// ---------- Helpers ------------------------------------------------------

function safeNum(v: any): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function ratio(num: number, denom: number): number {
  if (!Number.isFinite(num) || !Number.isFinite(denom) || denom <= 0) return 0;
  return num / denom;
}

/** HS chapters that are realistically air-shippable in volume. */
const AIR_LIKELY_HS_CHAPTERS = new Set([
  "30", // pharmaceuticals
  "85", // electronics / electrical
  "84", // machinery / parts
  "90", // optical / medical instruments
  "62", // apparel knit/sewn (fast-fashion air)
  "61", // knitted apparel (fast-fashion air)
  "71", // jewelry / precious metals
  "97", // art / antiques
  "33", // perfumes / cosmetics
]);

function airLikelyShareFromHs(hsProfile: any[] | null | undefined): number {
  if (!Array.isArray(hsProfile) || hsProfile.length === 0) return 0;
  let airTotal = 0;
  let allTotal = 0;
  for (const row of hsProfile) {
    const code = String(row?.code ?? row?.hs_code ?? "").slice(0, 2);
    const weight = Number(row?.share ?? row?.percent ?? row?.count ?? 1) || 1;
    allTotal += weight;
    if (AIR_LIKELY_HS_CHAPTERS.has(code)) airTotal += weight;
  }
  if (allTotal <= 0) return 0;
  return airTotal / allTotal;
}

// ---------- Drayage revenue estimator (Pulse LIVE hook) ------------------

export function computeDrayageRevenue(args: {
  rollup?: DrayageRollup | null;
  fclShipments12m: number;
}): {
  value: number | null;
  low: number | null;
  high: number | null;
  confidence: 'High' | 'Medium' | 'Low' | 'NotCalculated';
} {
  if (args.rollup && args.rollup.bol_count > 0) {
    return {
      value: args.rollup.total_est_usd,
      low: args.rollup.total_low_usd,
      high: args.rollup.total_high_usd,
      confidence: 'Medium',
    };
  }
  // No rollup available — return a NotCalculated sentinel instead of the
  // misleading $1,200 × FCL count fallback that previously displayed for
  // every company without real drayage data. UI should render a
  // "Compute now" affordance.
  return {
    value: null,
    low: null,
    high: null,
    confidence: 'NotCalculated',
  };
}

// ---------- Service-line sizers -----------------------------------------

function sizeOcean(inputs: RevenueOpportunityInputs, matches: TopRouteMatch[]): ServiceLineEstimate {
  const teu = safeNum(inputs.teu12m);
  let fbxPerTeu = 0;
  let matchNote = "";
  if (matches.length > 0) {
    const weighted = matches.reduce(
      (acc, m) => {
        const t = Number(m.ourTeu) || 0;
        const r = Number(m.matched?.rate_usd_per_teu) || 0;
        return { teu: acc.teu + t, spend: acc.spend + t * r };
      },
      { teu: 0, spend: 0 },
    );
    fbxPerTeu = weighted.teu > 0 ? weighted.spend / weighted.teu : 0;
    const exact = matches.filter((m) => m.matched?.confidence === "exact").length;
    const partial = matches.filter((m) => m.matched?.confidence === "partial").length;
    matchNote = `${exact} exact / ${partial} partial lane matches`;
  }
  if (fbxPerTeu === 0 && Array.isArray(inputs.benchmarkLanes) && inputs.benchmarkLanes.length > 0) {
    fbxPerTeu = inputs.benchmarkLanes.reduce((s, l) => s + (Number(l.rate_usd_per_teu) || 0), 0) / inputs.benchmarkLanes.length;
    matchNote = matchNote || "Global FBX average (no lane match)";
  }
  if (!teu || !fbxPerTeu) {
    return { serviceLine: "Ocean freight", value: null, confidence: "insufficient_data", reason: "Need annual TEU + FBX benchmark.", inputs: [] };
  }
  const value = Math.round(teu * fbxPerTeu);
  const conf: ConfidenceLevel = matches.length >= 3 ? "high" : matches.length >= 1 ? "medium" : "low";
  return {
    serviceLine: "Ocean freight",
    value,
    confidence: conf,
    reason: `Annual TEU × FBX $/TEU. ${matchNote}.`,
    inputs: [
      { label: "Annual TEU", value: teu.toLocaleString() },
      { label: "FBX $/TEU", value: `$${Math.round(fbxPerTeu).toLocaleString()}` },
      { label: "Lanes matched", value: String(matches.length) },
    ],
  };
}

function sizeCustoms(inputs: RevenueOpportunityInputs): ServiceLineEstimate {
  const fcl = safeNum(inputs.fclShipments12m) ?? 0;
  const lcl = safeNum(inputs.lclShipments12m) ?? 0;
  if (!fcl && !lcl) {
    return { serviceLine: "Customs brokerage", value: null, confidence: "insufficient_data", reason: "Need FCL/LCL counts.", inputs: [] };
  }
  // Per-entry rates (mid-2026):
  const ENTRY_FCL = 150;    // standard FCL entry
  const ENTRY_LCL = 200;    // LCL entry (more lines typical)
  const ISF_FEE = 35;       // ISF 10+2 filing per shipment
  const BOND_FEE = 60;      // single-entry bond avg (continuous bond would shift)
  const HMF_RATE = 0.00125; // Harbor Maintenance Fee 0.125% (applied to ocean only)
  const MPF_AVG = 80;       // Merchandise Processing Fee (capped at $614.35, min $32; $80 avg per entry)
  const totalEntries = fcl + lcl;
  const base = fcl * ENTRY_FCL + lcl * ENTRY_LCL;
  const isfTotal = totalEntries * ISF_FEE;
  const bondTotal = totalEntries * BOND_FEE;
  const mpfTotal = totalEntries * MPF_AVG;
  const value = Math.round(base + isfTotal + bondTotal + mpfTotal);
  return {
    serviceLine: "Customs brokerage",
    value,
    confidence: fcl + lcl >= 12 ? "high" : "medium",
    reason: "Per-entry brokerage + ISF + bond + MPF accessorials.",
    inputs: [
      { label: "FCL entries", value: fcl.toLocaleString() },
      { label: "LCL entries", value: lcl.toLocaleString() },
      { label: "Brokerage", value: `$${base.toLocaleString()}` },
      { label: "ISF + bond + MPF", value: `$${(isfTotal + bondTotal + mpfTotal).toLocaleString()}` },
    ],
  };
}

function sizeDrayage(inputs: RevenueOpportunityInputs): ServiceLineEstimate {
  // Preferred path — per-route rollup from `lit_drayage_estimates`.
  // Gives both an aggregate total and a route-level breakdown the UI
  // can render (e.g. "USLAX → Chicago, IL — $42,300 / 38 containers").
  const routes = Array.isArray(inputs.drayageRollupRoutes)
    ? inputs.drayageRollupRoutes
    : null;
  if (routes && routes.length > 0) {
    const breakdown = routes.map((r) => {
      const dest =
        r.destination_city ?? r.destination_state ?? "—";
      return {
        route: `${r.pod_unloc ?? "—"} → ${dest}`,
        cost: Number(r.est_cost_usd) || 0,
        containers: Number(r.containers_eq) || 0,
      };
    });
    const total = breakdown.reduce((s, row) => s + row.cost, 0);
    const totalLow = routes.reduce(
      (s, r) => s + (Number(r.est_cost_low_usd) || 0),
      0,
    );
    const totalHigh = routes.reduce(
      (s, r) => s + (Number(r.est_cost_high_usd) || 0),
      0,
    );
    const bols = routes.reduce(
      (s, r) => s + (Number(r.bol_count) || 0),
      0,
    );
    return {
      serviceLine: "Drayage",
      value: Math.round(total),
      confidence: "medium",
      status: "ok",
      reason: `Per-route drayage rollup across ${routes.length} ${routes.length === 1 ? "lane" : "lanes"} (PierPASS + chassis + fuel + linehaul).`,
      inputs: [
        { label: "Routes", value: String(routes.length) },
        { label: "BOLs estimated", value: String(bols) },
        {
          label: "Range",
          value: `$${Math.round(totalLow).toLocaleString()}–$${Math.round(totalHigh).toLocaleString()}`,
        },
      ],
      breakdown,
    };
  }

  // Backwards compat — aggregate-only rollup (used by callers that
  // haven't switched to per-route yet).
  if (inputs.drayageRollup && inputs.drayageRollup.bol_count > 0) {
    return {
      serviceLine: "Drayage",
      value: inputs.drayageRollup.total_est_usd,
      confidence: "medium",
      status: "ok",
      reason: `Drayage rollup from ${inputs.drayageRollup.bol_count} BOL estimates (PierPASS + chassis + fuel + linehaul).`,
      inputs: [
        { label: "BOLs estimated", value: String(inputs.drayageRollup.bol_count) },
        { label: "Range", value: `$${inputs.drayageRollup.total_low_usd.toLocaleString()}–$${inputs.drayageRollup.total_high_usd.toLocaleString()}` },
      ],
    };
  }

  // When BOLs lack exact port/city fields, a bounded planning scenario may
  // use company-wide historical arrival ports and a company address. It is
  // explicitly NOT a BOL-specific shipment cost or observed invoice.
  const scenario=inputs.drayagePlanningScenario;
  if(scenario && scenario.method==="historical_port_mix_to_company_address" &&
     Number.isFinite(scenario.value) && scenario.value>0) {
    return {
      serviceLine:"Drayage · modeled scenario",
      value:scenario.value,
      confidence:"low",
      status:"ok",
      reason:`Planning estimate, not observed drayage: historical ImportYeti port mix × latest 12-month TEU × OSRM road-mile unit cost to reported company location (${scenario.destination_precision==="census_street"?"Census-matched street address":"city centroid"}). Routes over 500 miles excluded; volume never redistributed.`,
      inputs:[
        {label:"12-month TEU",value:scenario.annual_teu.toLocaleString()},
        {label:"Modeled / excluded TEU",value:`${scenario.modeledTeu.toLocaleString()} / ${scenario.excludedTeu.toLocaleString()}`},
        {label:"Port mix covered",value:`${scenario.coveragePct}%`},
        {label:"Destination assumption",value:`${scenario.destination_city}, ${scenario.destination_state}`},
        {label:"Fuel",value:scenario.fuel_rate_source},
        {label:"Destination geocode",value:scenario.destination_precision==="census_street"?"Census street address":"City centroid (wider range)"},
        {label:"Scenario range",value:`${scenario.low.toLocaleString()}–${scenario.high.toLocaleString()}`},
      ],
      breakdown:scenario.breakdown.map(r=>({
        route:`${r.port} → ${scenario.destination_city}, ${scenario.destination_state} (${r.miles} road mi; ${r.sharePct}% historic)`,
        cost:r.estimatedUsd,
        containers:Math.round(r.allocatedTeu/1.8),
      })),
    };
  }

  // No rollup at all — return a `not_calculated` status instead of the
  // misleading $1,200 × FCL count fallback. UI should render a
  // "Compute now" affordance that invokes pulse-drayage-recompute.
  return {
    serviceLine: "Drayage",
    value: null,
    confidence: "insufficient_data",
    status: "not_calculated",
    reason:
      inputs.drayageUnavailableReason || "No verified BOL-level drayage costs are available; route-based planning scenario is awaiting source/mileage validation.",
    inputs: [],
  };
}

function sizeAir(inputs: RevenueOpportunityInputs): ServiceLineEstimate {
  const airShare = airLikelyShareFromHs(inputs.hsProfile);
  if (airShare <= 0.02) {
    return {
      serviceLine: "Air freight",
      value: null,
      confidence: "insufficient_data",
      reason:
        "HS profile shows < 2% air-likely cargo (electronics, pharma, fast-fashion, instruments). No meaningful air opportunity to size.",
      inputs: [],
    };
  }
  const teu = safeNum(inputs.teu12m);
  if (!teu) {
    return {
      serviceLine: "Air freight",
      value: null,
      confidence: "insufficient_data",
      reason: "Need TEU to derive air-equivalent kg.",
      inputs: [],
    };
  }
  // Convert TEU to a rough kg figure (1 TEU ≈ 14,000 kg dense cargo).
  const totalKg = teu * 14000;
  const airKg = totalKg * airShare;
  // Apply a 5% conversion factor: not all air-likely cargo actually moves
  // by air — most still goes by ocean. Conservative anchor.
  const realisticAirKg = airKg * 0.05;
  const value = Math.round(realisticAirKg * AIR_RATE_PER_KG_USD);
  return {
    serviceLine: "Air freight",
    value,
    confidence: "low",
    reason: `${(airShare * 100).toFixed(0)}% of HS profile is air-likely; assumed 5% of that volume actually moves by air. Air spend = realistic-air kg × $${AIR_RATE_PER_KG_USD}/kg.`,
    inputs: [
      { label: "Air-likely HS share", value: `${(airShare * 100).toFixed(0)}%` },
      {
        label: "Realistic air kg",
        value: Math.round(realisticAirKg).toLocaleString(),
      },
      { label: "Per-kg rate", value: `$${AIR_RATE_PER_KG_USD}` },
    ],
  };
}

function sizeTrucking(inputs: RevenueOpportunityInputs): ServiceLineEstimate {
  const fcl = safeNum(inputs.fclShipments12m);
  if (!fcl) {
    return { serviceLine: "Domestic trucking", value: null, confidence: "insufficient_data", reason: "Need FCL count.", inputs: [] };
  }
  // Assume 60% of FCL containers do a post-port FTL move (rest stay at near-port DC).
  // Avg 800 mi cross-state, $3.15/mi base + 22% fuel + $100 detention avg.
  const FTL_PCT = 0.60;
  const AVG_MILES = 800;
  const RATE_PER_MILE = 3.15;
  const FUEL_PCT = 0.22;
  const DETENTION_AVG = 100;
  const ftlMoves = Math.round(fcl * FTL_PCT);
  const linehaul = AVG_MILES * RATE_PER_MILE;
  const fuel = linehaul * FUEL_PCT;
  const perMove = linehaul + fuel + DETENTION_AVG;
  const value = Math.round(ftlMoves * perMove);
  return {
    serviceLine: "Domestic trucking",
    value,
    confidence: "medium",
    reason: "60% of FCL × post-port FTL (linehaul + fuel + detention).",
    inputs: [
      { label: "FTL moves", value: ftlMoves.toLocaleString() },
      { label: "Per move", value: `$${Math.round(perMove).toLocaleString()}` },
    ],
  };
}

// ---------- Cross-sell signals ------------------------------------------

function buildCrossSellSignals(
  inputs: RevenueOpportunityInputs,
  matches: TopRouteMatch[],
  oceanSpend: number,
): CrossSellSignal[] {
  const signals: CrossSellSignal[] = [];

  // Multi-lane importer
  if (matches.length >= 3) {
    signals.push({
      id: "multi-lane",
      title: "Multi-lane importer",
      body: `Active on ${matches.length} distinct lanes — strong consolidation play. A single 4PL relationship can replace ${matches.length} carrier contracts.`,
      tone: "buy",
    });
  }

  // LCL-heavy
  const lcl = safeNum(inputs.lclShipments12m) || 0;
  const total = safeNum(inputs.shipments12m) || 0;
  if (total > 0 && ratio(lcl, total) > 0.3) {
    signals.push({
      id: "lcl-heavy",
      title: "Heavy LCL share",
      body: `${Math.round(ratio(lcl, total) * 100)}% of shipments are LCL — buyer's consol opportunity. They're paying retail for partial loads instead of consolidating with peers.`,
      tone: "buy",
    });
  }

  // Single-carrier dependency
  if (Array.isArray(inputs.carrierMix) && inputs.carrierMix.length === 1) {
    signals.push({
      id: "carrier-concentration",
      title: "Single-carrier dependency",
      body: `Only one carrier appears in their mix. A 2026 service disruption (rate spike, blank sailing, contract surprise) hits this account harder than peers.`,
      tone: "risk",
    });
  }

  // NVOCC arbitrage signal
  const importerSpend = safeNum(inputs.importerSelfReportedSpend12m);
  if (importerSpend && oceanSpend > 0) {
    const gap = oceanSpend / importerSpend;
    if (gap >= 3) {
      signals.push({
        id: "nvocc-arbitrage",
        title: "NVOCC arbitrage signal",
        body: `Customs-disclosed freight is $${Math.round(importerSpend / 1000).toLocaleString()}K but market-rate freight is $${Math.round(oceanSpend / 1000).toLocaleString()}K (${gap.toFixed(1)}× gap). Usually means buyer is moving through a heavy NVOCC layer with margin to win back.`,
        tone: "info",
      });
    }
  }

  return signals;
}

// ---------- Main entry --------------------------------------------------

export function buildRevenueOpportunity(
  inputs: RevenueOpportunityInputs,
): RevenueOpportunityReport {
  const benchmarkLanes = Array.isArray(inputs.benchmarkLanes)
    ? inputs.benchmarkLanes
    : [];
  const matches: TopRouteMatch[] =
    Array.isArray(inputs.topRoutes) &&
    inputs.topRoutes.length > 0 &&
    benchmarkLanes.length > 0
      ? matchAllRoutesForCompany(inputs.topRoutes, benchmarkLanes)
      : [];

  const ocean = sizeOcean(inputs, matches);
  const customs = sizeCustoms(inputs);
  const drayage = sizeDrayage(inputs);
  const air = sizeAir(inputs);
  const trucking = sizeTrucking(inputs);

  const totalAddressableSpend = [
    ocean,
    customs,
    drayage,
    air,
    trucking,
  ].reduce((s, line) => s + (line.value ?? 0), 0);

  const scenarios: WinRateScenario[] = [
    {
      label: "Conservative (10%)",
      rate: 0.1,
      value: Math.round(totalAddressableSpend * 0.1),
    },
    {
      label: "Realistic (25%)",
      rate: 0.25,
      value: Math.round(totalAddressableSpend * 0.25),
    },
    {
      label: "Aggressive (50%)",
      rate: 0.5,
      value: Math.round(totalAddressableSpend * 0.5),
    },
  ];

  const crossSellSignals = buildCrossSellSignals(
    inputs,
    matches,
    ocean.value ?? 0,
  );

  const benchmarkAsOf = benchmarkLanes[0]?.as_of_date ?? null;

  return {
    companyName: inputs.companyName ?? null,
    totalAddressableSpend: Math.round(totalAddressableSpend),
    scenarios,
    serviceLines: { ocean, customs, drayage, air, trucking },
    crossSellSignals,
    benchmarkAsOf,
    hasUsableData: totalAddressableSpend > 0,
  };
}

export function formatUsdShort(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  const n = Number(value);
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${Math.round(n / 1_000)}K`;
  return `$${Math.round(n).toLocaleString()}`;
}

// Suppress unused-warning for benchmark constant when caller doesn't need it
// (e.g. outside the ocean codepath). Exporting anyway so docs/tests can see it.
export const REV_OPP_LCL_BENCHMARK_USD_PER_TEU = LCL_BENCHMARK_USD_PER_TEU;
