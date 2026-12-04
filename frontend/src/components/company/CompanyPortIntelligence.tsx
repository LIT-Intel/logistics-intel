/**
 * Facility-agnostic port intelligence for the Company Profile / Supply Chain tab.
 * Source: existing customs-derived lit_company_port_lanes rollup, NOT IY PowerQuery.
 * IMPORTANT: no date column for individual shipments; never label aggregates "12m".
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Anchor, ArrowUpRight, Database, ShieldCheck } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { formatEntryPortLabel } from "@/api/portLanes";

const PER_PAGE = 500;
const MAX_ROWS = 10000;
const US_CA_PORTS: Record<string, { name: string; code: string }> = {
  "los angeles": { name: "Port of Los Angeles", code: "USLAX" },
  "long beach": { name: "Port of Long Beach", code: "USLGB" },
};
type LaneRow = {
  entry_port: string | null;
  entry_port_code: string | null;
  shipments: number | string | null;
  teu: number | string | null;
  updated_at: string | null;
};
export type PortSummary = {
  code: string | null;
  name: string;
  shipments: number;
  teu: number | null;
  sourceLabels: string[];
  share: number;
};
export function canonicalPort(raw: string): { name: string; code: string | null } | null {
  const clean = raw.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
  const match = clean.match(/^(.*?),\s*(ca|calif|california)$/);
  const city = match?.[1]?.trim() ?? "";
  if (US_CA_PORTS[city]) return US_CA_PORTS[city];
  if (!clean || /all other|unknown|unassigned|panama canal/i.test(clean)) return null;
  return { name: formatEntryPortLabel(raw), code: null };
}
export function summarizePorts(rows: LaneRow[], registry: Record<string,string> = {}): PortSummary[] {
  const ports = new Map<string, Omit<PortSummary,"share"> & { hasTeu: boolean }>();
  let grandTotal = 0;
  for (const row of rows) {
    const raw = String(row.entry_port ?? "").trim();
    const port = row.entry_port_code && registry[row.entry_port_code]
      ? { name: registry[row.entry_port_code], code: row.entry_port_code }
      : canonicalPort(raw);
    const n = Number(row.shipments);
    if (!port || !Number.isFinite(n) || n <= 0) continue;
    const key = port.code ?? port.name.toLowerCase();
    const current = ports.get(key) ?? {
      ...port, shipments: 0, teu: null, sourceLabels: [], hasTeu: false,
    };
    current.shipments += n;
    grandTotal += n;
    if (row.teu != null && Number.isFinite(Number(row.teu))) {
      current.teu = (current.teu ?? 0) + Number(row.teu);
      current.hasTeu = true;
    }
    if (!current.sourceLabels.includes(raw)) current.sourceLabels.push(raw);
    ports.set(key, current);
  }
  return [...ports.values()].map(({hasTeu,...p}) => ({
    ...p,
    teu: hasTeu ? p.teu : null,
    share: grandTotal > 0 ? (p.shipments / grandTotal) * 100 : 0,
  })).sort((a,b)=>b.shipments-a.shipments || a.name.localeCompare(b.name));
}
async function getPortRows(companyKey: string) {
  const slug = companyKey.replace(/^company\//i, "").trim().toLowerCase();
  const rows: LaneRow[] = [];
  let truncated = false;
  for (let offset=0; offset<MAX_ROWS; offset+=PER_PAGE) {
    const {data,error} = await supabase.from("lit_company_port_lanes")
      .select("entry_port,entry_port_code,shipments,teu,updated_at")
      .eq("company_id",slug)
      .order("entry_port",{ascending:true})
      .order("exit_port",{ascending:true})
      .range(offset,offset+PER_PAGE-1);
    if (error) throw error;
    const batch=(data??[]) as LaneRow[];
    rows.push(...batch);
    if (batch.length<PER_PAGE) return {rows,truncated:false};
  }
  truncated=true;
  return {rows,truncated};
}
export default function CompanyPortIntelligence({companyKey}:{companyKey:string|null|undefined}) {
  const navigate=useNavigate();
  const {data,isPending,isError}=useQuery({
    queryKey:["profile-port-intelligence",companyKey],
    enabled:Boolean(companyKey?.trim()),
    staleTime:5*60*1000,
    queryFn:()=>getPortRows(companyKey!),
    retry:1,
  });
  const {data:canonicalPorts} = useQuery({
    queryKey:["lit-ports", "registry"],
    staleTime:30*60*1000,
    queryFn:async ()=>{
      const {data,error}=await supabase.from("lit_ports").select("port_code,display_name");
      if(error) throw error;
      return Object.fromEntries((data??[]).map(p=>[String(p.port_code),String(p.display_name)])) as Record<string,string>;
    },
  });
  const summaries=useMemo(()=>summarizePorts(data?.rows??[],canonicalPorts??{}),[data?.rows,canonicalPorts]);
  const total=summaries.reduce((n,p)=>n+p.shipments,0);
  const gateway=summaries.filter(p=>p.code==="USLAX"||p.code==="USLGB");
  const gatewayTotal=gateway.reduce((n,p)=>n+p.shipments,0);
  const refreshed=(data?.rows??[]).map(x=>x.updated_at).filter(Boolean).sort().at(-1);
  const incomplete=Boolean(data?.truncated);
  const format=(n:number)=>Math.round(n).toLocaleString();
  return <section aria-label="Company port activity" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="flex items-center gap-2"><Anchor className="h-4 w-4 text-blue-600"/><h3 className="text-sm font-semibold text-slate-900">U.S. Port Activity</h3></div>
        <p className="mt-1 text-xs text-slate-500">Recorded ocean-import port-lane aggregates · Source: LIT customs-derived port lanes</p>
      </div>
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600">
        <Database className="h-3 w-3"/> Historical rollup — not a 12-month filter
      </span>
    </div>
    {!companyKey ? <p className="py-6 text-sm text-slate-500">No linked ImportYeti company key is available.</p> :
      isPending ? <p className="py-6 text-sm text-slate-500">Loading recorded port activity…</p> :
      isError ? <p className="py-6 text-sm text-amber-700">Port records are temporarily unavailable. No counts have been estimated.</p> :
      summaries.length===0 ? <p className="py-6 text-sm text-slate-500">No recorded company-level port lanes are available. This does not mean the company has no imports.</p> : <>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">
          <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Recorded shipments (lane rollup)</div><div className="mt-1 font-mono text-xl font-semibold text-slate-900">{incomplete?"≥":""}{format(total)}</div></div>
          <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">LA + Long Beach</div><div className="mt-1 font-mono text-xl font-semibold text-slate-900">{incomplete?"≥":""}{format(gatewayTotal)}</div></div>
          <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Distinct recorded entry ports</div><div className="mt-1 font-mono text-xl font-semibold text-slate-900">{incomplete?"≥":""}{summaries.length}</div></div>
        </div>
        <div className="mt-4 space-y-3">
          {summaries.slice(0,8).map((p)=>(
            <div key={p.code??p.name} className="rounded-lg border border-slate-100 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium text-sm text-slate-800">{p.name}{p.code && <span className="ml-2 text-xs text-slate-400">{p.code}</span>}</div>
                <div className="text-right text-sm font-semibold text-slate-900">{format(p.shipments)} <span className="text-xs font-normal text-slate-500">recorded</span></div>
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-500" style={{width:incomplete?"0%":p.share.toFixed(1)+"%"}}/></div>
              <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                <span>{p.teu==null?"TEU not available":format(p.teu)+" recorded TEU"}</span>
                <span>{incomplete?"Share unavailable (partial records)":p.share.toFixed(1)+"% of displayed port activity"}</span>
              </div>
            </div>
          ))}
        </div>
        {incomplete && <p className="mt-3 text-xs text-amber-700">More than 10,000 port-lane rows exist. Results are partial; totals and rankings are not complete.</p>}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <div className="max-w-xl text-[11px] text-slate-500">
            <ShieldCheck className="mr-1 inline h-3 w-3"/>Last rollup refresh: {refreshed?new Date(refreshed).toLocaleDateString():"Not recorded"}. This is a refresh timestamp, not a shipment date. Port-specific 12-month trends, contacts, and drayage ROI are not available from this table.
          </div>
          <button type="button" onClick={()=>navigate("/search")} className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50">
            Search by port <ArrowUpRight className="h-3.5 w-3.5"/>
          </button>
        </div>
      </>}
  </section>;
}
