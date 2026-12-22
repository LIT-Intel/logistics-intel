/**
 * CompanyProfileWorkspace — the Company Profile v2 surface (Overview,
 * Trade Lanes, Lane History) mounted inside CompanyProfileV2's tab body.
 *
 * One data load (useShipmentDataset), all filtering client-side through the
 * unit-tested selectors; every widget renders the shared view-model so any
 * period/metric/facet change updates the whole workspace at once.
 */
import { useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { miLabel } from "./data/format";
import type { RecentBolInput } from "./data/normalizeShipments";
import type { ShipmentDataset } from "./data/types";
import { computeLanes, computeView } from "./data/selectors";
import { useCountUp } from "./data/useCountUp";
import { useShipmentDataset, type AirCoverageSummary } from "./data/useCompanyShipments";
import { useHistoricalPortRows } from "./data/useHistoricalPortRows";
import { withHistoricalPortEvidence, decorateLaneCards, summarizeHistoricalArrivalPorts } from "./data/historicalPortEvidence";
import { useProfileState } from "./data/useProfileState";
import { sourceServiceMix, type ServiceMix } from "./data/serviceMix";
import { Card, FONT_BODY, FONT_DISPLAY } from "./components/ui";
import { StickyFilterBar } from "./components/StickyFilterBar";
import { HistoryBrush } from "./components/HistoryBrush";
import { DataTraceDrawer } from "./components/DataTraceDrawer";
import { InsightRail } from "./components/InsightRail";
import { OverviewTab } from "./components/overview/OverviewTab";
import { TradeLanesOpenView } from "./components/overview/TradeLanesOpenView";
import { TradeLanesTab } from "./components/lanes/TradeLanesTab";
import { LaneHistoryTab } from "./components/history/LaneHistoryTab";

export type WorkspaceTab = "overview" | "lanes" | "history";

/** The page-level workspace handle: one data load + one state instance shared
 *  by the editorial hero (above the tab bar) and every v2 tab body. */
export interface WorkspaceHandle {
  airSummary: AirCoverageSummary | null;
  serviceMix?: ServiceMix | null;
  detailsLoading?: boolean;
  dataError?: boolean;
  dataset: ShipmentDataset | null;
  loading: boolean;
  isSnapshotFallback: boolean;
  state: ReturnType<typeof useProfileState>["state"];
  actions: ReturnType<typeof useProfileState>["actions"];
  extra: ReturnType<typeof useProfileState>["extra"];
  ready: boolean;
  view: ReturnType<typeof computeView> | null;
  lanesView: ReturnType<typeof computeLanes> | null;
  historicalPortRows: import("./data/historicalPortEvidence").HistoricalPortRow[];
  historicalPortLoading: boolean;
  historicalPortError: boolean;
}

export function useCompanyProfileWorkspace(
  companyKey: string | null | undefined,
  recentBols?: RecentBolInput[] | null,
  demoDataset?: ShipmentDataset | null,
  sourceLoads?: unknown,
): WorkspaceHandle {
  const fetched = useShipmentDataset(demoDataset ? null : companyKey, demoDataset ? null : (recentBols ?? null));
  const dataset = demoDataset ?? fetched.dataset;
  const loading = demoDataset ? false : fetched.loading;
  const isSnapshotFallback = demoDataset ? false : fetched.isSnapshotFallback;
  const { state, actions, extra, ready } = useProfileState(dataset);
  const historicalPortQuery = useHistoricalPortRows(companyKey, !demoDataset);
  const historicalPortRows = useMemo(() => historicalPortQuery.data?.rows ?? [], [historicalPortQuery.data]);

  const baseView = useMemo(
    () => (dataset && ready ? withHistoricalPortEvidence(computeView(dataset, state, actions),historicalPortRows) : null),
    [dataset, ready, state, actions, historicalPortRows],
  );
  const disp = useCountUp(baseView ? baseView.targets : null);
  const view = useMemo(
    () =>
      dataset && ready && disp
        ? withHistoricalPortEvidence(computeView(dataset, { ...state, disp }, actions),historicalPortRows)
        : baseView,
    [dataset, ready, state, actions, disp, baseView, historicalPortRows],
  );
  const lanesView = useMemo(
    () => (dataset && ready ? decorateLaneCards(computeLanes(dataset, state, actions),historicalPortRows) : null),
    [dataset, ready, state, actions, historicalPortRows],
  );

  return { historicalPortRows, historicalPortLoading:historicalPortQuery.isFetching && historicalPortRows.length===0, historicalPortError:historicalPortQuery.isError, airSummary: demoDataset ? null : fetched.airSummary, serviceMix: sourceServiceMix(sourceLoads), dataset, loading, detailsLoading: demoDataset ? false : fetched.detailsLoading, dataError: demoDataset ? false : fetched.dataError, isSnapshotFallback, state, actions, extra, ready, view, lanesView };
}

export interface CompanyProfileWorkspaceProps {
  crmPanel?: ReactNode;
  tab: WorkspaceTab;
  /** From useCompanyProfileWorkspace() — owned by the page so the hero and
   *  all tabs share one dataset + filter state. */
  workspace: WorkspaceHandle;
  companyName: string;
  meta?: {
    hq?: string | null;
    website?: string | null;
    phone?: string | null;
    parent?: string | null;
    ownerName?: string | null;
    stage?: string | null;
    lastActivity?: string | null;
  };
  savedContacts?: number;
  refreshedNote?: string; // e.g. ", refreshed 2 days ago"
  onSwitchTab?: (tabId: string) => void; // page-level tab ids ("lanes", "history", "contacts", "supply")
  /** Rehomed Supply-Chain cards: rendered above the Overview widgets. */
  overviewTopSlot?: ReactNode;
  /** Port identity and activity card: must be visible above the Trade Lanes charts. */
  lanesTopSlot?: ReactNode;
  /** Rehomed Supply-Chain cards: rendered below the Trade Lanes tab. */
  lanesExtras?: ReactNode;
  /** Enables the Share button in the fullscreen map open view. */
  shareCompany?: { key: string; uuid?: string | null } | null;
}

export function CompanyProfileWorkspace({
  crmPanel,
  tab,
  workspace,
  companyName,
  meta,
  savedContacts,
  refreshedNote,
  onSwitchTab,
  overviewTopSlot,
  lanesTopSlot,
  lanesExtras,
  shareCompany,
}: CompanyProfileWorkspaceProps) {
  const { dataset, loading, state, actions, extra, view, lanesView } = workspace;
  const queryClient = useQueryClient();
  const [mapExpanded, setMapExpanded] = useState(false);
  const historicalPortPanel = (
    <section aria-label="Historical U.S. port evidence" className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">Historically recorded arrival ports</h3>
        <span className="text-[11px] text-slate-500">All-time company-level source · Not attributed to selected BOLs</span>
      </div>
      {workspace.historicalPortError ? (
        <p className="mt-2 text-xs text-amber-700" role="alert">
          Historical port records could not be loaded. This is a data-access error, not proof that no port activity exists.
          <button type="button" className="ml-2 underline" onClick={() => void queryClient.invalidateQueries({queryKey:["profile-port-intelligence"]})}>Retry</button>
        </p>
      ) : workspace.historicalPortLoading ? (
        <p className="mt-2 text-xs text-slate-500" role="status">Loading historical port evidence…</p>
      ) : workspace.historicalPortRows.length ? (
        <>
          <p className="mt-1 text-xs text-slate-600">
            ImportYeti source-reported destinations from {workspace.historicalPortRows.length.toLocaleString()} historical port-pair records. Counts are historical, not totals for the selected date range.
          </p>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {summarizeHistoricalArrivalPorts(workspace.historicalPortRows).slice(0,8).map(port => (
              <div key={port.originCountry+"|"+port.arrivalPort} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Reported U.S. arrival port · ImportYeti</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">{port.arrivalPort}</p>
                <p className="mt-1 text-xs text-slate-700">{port.originCountry} → {port.arrivalPort}</p>
                <p className="mt-1 text-[11px] text-slate-600">{port.historicalShipments.toLocaleString()} historical shipments · Origins: {port.originPorts.join(", ")}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-amber-800">
            Source-reported port name, not an independently verified port code. These historical records do not identify the arrival port for an individual BOL in the selected period.
          </p>
        </>
      ) : (
        <p className="mt-2 text-xs text-slate-600">
          No historical port pairs were returned yet. New source records may still be processing. This does not mean the company has no imported shipments.
          <button type="button" className="ml-2 underline" onClick={() => void queryClient.invalidateQueries({queryKey:["profile-port-intelligence"]})}>Refresh ports</button>
        </p>
      )}
    </section>
  );

  if ((loading && !dataset) || (dataset && !view)) {
    return (
      <div className="flex flex-col gap-4 py-2" aria-busy>
        {workspace.historicalPortRows.length > 0 && historicalPortPanel}
        {[72, 200, 320].map((h, i) => (
          <div
            key={i}
            className="animate-pulse rounded-[14px] border border-[#E5E7EB] bg-white motion-reduce:animate-none"
            style={{ height: h }}
          />
        ))}
      </div>
    );
  }

  if (!dataset || !view) {
    return (
      <div className="flex flex-col gap-4">
        {tab === "overview" && overviewTopSlot}
        {tab === "lanes" && lanesTopSlot}
        {historicalPortPanel}
      <Card className="mx-auto my-10 max-w-xl p-8 text-center" role="status">
        <div className="text-[16px] font-semibold text-[#0F172A]" style={{ fontFamily: FONT_DISPLAY }}>
          {workspace.dataError ? "Shipment history could not be loaded" : "Dated shipment history is not ready"}
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-[#64748b]" style={{ fontFamily: FONT_BODY }}>
          {workspace.dataError
            ? `We couldn't retrieve the stored shipment history for ${companyName}. You can retry without leaving this page.`
            : `The dated shipment lookup for ${companyName} has not returned usable records yet. Historical port evidence above is independent. The archive will retry automatically.`}
        </p>
        <button
          type="button"
          onClick={() => { void queryClient.invalidateQueries({ queryKey: ["company-shipments-v2"] }); void queryClient.invalidateQueries({queryKey:["profile-port-identity"]}); void queryClient.invalidateQueries({queryKey:["profile-port-intelligence"]}); }}
          className="mt-5 h-[38px] rounded-[10px] bg-[#0F172A] px-5 text-[13px] font-semibold text-white hover:bg-[#1e293b]"
          style={{ fontFamily: FONT_BODY }}
        >
          Retry shipment history
        </button>
      </Card>
      </div>
    );
  }

  const firstDocMi = dataset.rows.length ? dataset.rows[0].mi : Number.POSITIVE_INFINITY;
  const firstRollupMi = dataset.rollup?.firstMi ?? Number.POSITIVE_INFINITY;
  const firstMi = Math.min(firstDocMi, firstRollupMi);
  const firstMonthLabel = miLabel(Number.isFinite(firstMi) ? firstMi : 0, dataset.firstYear);

  const handleOpenTab = (t: "lanes" | "history" | "contacts" | "shipments") => {
    if (t === "shipments") {
      // No standalone Shipments tab — the trust path is the Data trace with
      // every in-view BOL.
      actions.trace(null, null, "All shipments in view");
      return;
    }
    onSwitchTab?.(t);
  };

  return (
    <div className="min-w-0">
      <StickyFilterBar view={view} extra={extra} companyName={companyName} />
      {workspace.detailsLoading && <p role="status" className="mt-2 text-xs text-slate-500">Monthly totals are ready. Loading detailed BOL and lane history…</p>}
      {workspace.dataError && <p role="alert" className="mt-3 text-xs text-amber-700">Stored history could not be loaded completely. Any displayed BOLs are a snapshot sample. Refresh to retry.</p>}
      <p className="mt-3 text-xs text-slate-500" role="status">
        {view.provenance}.
        {lanesView && <> Lane breakdown: {lanesView.coverage.observedShipments.toLocaleString()} observed / {lanesView.coverage.reportedShipments.toLocaleString()} total shipments. {Math.max(0,lanesView.coverage.reportedShipments-lanesView.coverage.observedShipments).toLocaleString()} have no verified lane breakdown. Lane shares are calculated only from observed BOLs, not the reported company-wide total. Full origin-country volumes are unavailable without lane-level monthly records.</>}
      </p>
      {view.sourceConflict && <p className="mt-2 text-xs text-amber-700" role="status">Some BOL or estimated TEU counts exceed the source monthly totals. Source totals are retained; document coverage needs review.</p>}

      <div className="mt-5 grid grid-cols-1 items-start gap-5 min-[1100px]:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-5">
          <HistoryBrush view={view} extra={extra} actions={actions} m0={state.m0} m1={state.m1} />

          {tab === "overview" && (
            <>
              {overviewTopSlot}
              <OverviewTab
                view={view}
                ds={dataset}
                serviceMix={workspace.serviceMix}
                airSummary={workspace.airSummary}
                extra={extra}
                onOpenTab={handleOpenTab}
                onExpandMap={() => setMapExpanded(true)}
                sourceNote={refreshedNote ?? ""}
              />
            </>
          )}
          {tab === "lanes" && lanesView && (
            <>
              {lanesTopSlot}
              {historicalPortPanel}
              <TradeLanesTab view={view} lanesView={lanesView} />
              {lanesExtras}
            </>
          )}
          {tab === "history" && lanesView && (
            <LaneHistoryTab view={view} lanesView={lanesView} firstMonthLabel={firstMonthLabel} />
          )}
        </div>

        <InsightRail
          crmPanel={crmPanel}
          view={view}
          account={{
            ownerName: meta?.ownerName ?? undefined,
            stage: meta?.stage ?? undefined,
            lastActivity: meta?.lastActivity ?? undefined,
          }}
          firmo={{
            website: meta?.website ?? undefined,
            phone: meta?.phone ?? undefined,
            hq: meta?.hq ?? undefined,
            parent: meta?.parent ?? undefined,
          }}
          savedContacts={savedContacts}
          onFindContacts={() => onSwitchTab?.("contacts")}
        />
      </div>

      <DataTraceDrawer view={view} extra={extra} />

      {mapExpanded && (
        <TradeLanesOpenView
          ds={dataset}
          companyName={companyName}
          initialM0={state.m0}
          initialM1={state.m1}
          historicalPortRows={workspace.historicalPortRows}
          onClose={() => setMapExpanded(false)}
          share={
            shareCompany
              ? { companyKey: shareCompany.key, companyUuid: shareCompany.uuid ?? null, companyName }
              : undefined
          }
        />
      )}
    </div>
  );
}

export default CompanyProfileWorkspace;
