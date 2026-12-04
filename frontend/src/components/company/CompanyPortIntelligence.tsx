/**
 * Facility-agnostic port intelligence for the Company Profile / Supply Chain tab.
 * Source: existing customs-derived lit_company_port_lanes rollup, NOT IY PowerQuery.
 * IMPORTANT: no date column for individual shipments; never label aggregates "12m".
 */
import { lazy, Suspense, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Anchor, ArrowUpRight, Database, ShieldCheck } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { formatEntryPortLabel } from "@/api/portLanes";
const AppLaneMap = lazy(() => import("@/components/LaneMap"));
import type { GlobeLane } from "@/components/GlobeCanvas";
import { portCoords } from "@/features/company-profile/data/geo";

const PER_PAGE = 500;
const MAX_ROWS = 10000;
type LaneRow = {
  exit_port: string | null;
  exit_port_country: string | null;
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
  if (!clean || /all other|unknown|unassigned|panama canal/i.test(clean)) return null;
  return { name: formatEntryPortLabel(raw), code: null };
}
export function summarizePorts(rows: LaneRow[], registry: Record<string,string> = {}): PortSummary[] {
  const ports = new Map<string, Omit<PortSummary,"share"> & { hasTeu: boolean }>();
  let grandTotal = 0;
  for (const row of rows) {
    const raw = String(row.entry_port ?? "").trim();
    const port = row.entry_port_code
      ? { name: registry[row.entry_port_code] ?? formatEntryPortLabel(raw), code: row.entry_port_code }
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
      .select("exit_port,exit_port_country,entry_port,entry_port_code,shipments,teu,updated_at")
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
  const [selectedPort,setSelectedPort]=useState("all");
  const [originText,setOriginText]=useState("");
  const [showMap,setShowMap]=useState(false);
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
  const historicalRows=useMemo(()=>{
    const q=originText.trim().toLowerCase();
    return (data?.rows??[]).filter(r=>{
      const selected=selectedPort==="all" ||
        (r.entry_port_code || String(r.entry_port??"").trim().toLowerCase())===selectedPort;
      return selected && (!q || String(r.exit_port??"").toLowerCase().includes(q));
    });
  },[data?.rows,selectedPort,originText]);
  const historicalPairs=useMemo(()=>{
    const map=new Map<string,{origin:string;country:string;destination:string;code:string|null;shipments:number;teu:number|null}>();
    for(const r of historicalRows) {
      const origin=String(r.exit_port??"").trim(),destination=String(r.entry_port??"").trim();
      if(!origin || !destination || !Number.isFinite(Number(r.shipments))) continue;
      const key=[origin,destination,r.entry_port_code??""].join("|");
      const previous=map.get(key)??{origin,country:String(r.exit_port_country??""),destination,
        code:r.entry_port_code,shipments:0,teu:null};
      previous.shipments+=Number(r.shipments);
      if(r.teu!=null && Number.isFinite(Number(r.teu))) previous.teu=(previous.teu??0)+Number(r.teu);
      map.set(key,previous);
    }
    return [...map.values()].sort((a,b)=>b.shipments-a.shipments);
  },[historicalRows]);
  const mapLanes=useMemo<GlobeLane[]>(()=>historicalPairs.slice(0,25).flatMap((lane,i)=>{
    const origin=portCoords(lane.origin),dest=portCoords(lane.destination);
    // No country-centroid fallback. Plot only known port reference coordinates.
    if(!origin||!dest) return [];
    return [{id:"historical-"+i,from:lane.origin,to:lane.destination,
      coords:[[origin[1],origin[0]],[dest[1],dest[0]]] as [[number,number],[number,number]],
      shipments:lane.shipments}];
  }),[historicalPairs]);
  const total=summaries.reduce((n,p)=>n+p.shipments,0);
  const gateway=summaries.filter(p=>p.code==="USLAX"||p.code==="USLGB");
  const displaySummaries=[...summaries.slice(0,8),...gateway.filter(p=>!summaries.slice(0,8).includes(p))];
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
        <div className="mt-4 rounded-lg border border-blue-100 bg-blue-50/40 p-3">
          <div className="text-sm font-semibold text-slate-800">Exact port search · historical ocean lanes</div>
          <p className="mt-1 text-xs text-slate-600">Filter recorded import entry ports and source ocean exit ports. Counts are historical and do not change the dated BOL charts below.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-slate-700">U.S. entry port (exact)
              <select value={selectedPort} onChange={e=>setSelectedPort(e.target.value)}
                aria-label="Filter exact historical entry port"
                className="mt-1 block w-full rounded-md border border-slate-200 bg-white p-2 text-sm">
                <option value="all">All recorded U.S. entry ports</option>
                {summaries.map(p=><option key={p.code??p.name} value={p.code??p.sourceLabels[0]?.trim().toLowerCase()}>{p.name}{p.code?" · "+p.code:""}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium text-slate-700">Origin ocean port
              <input value={originText} onChange={e=>setOriginText(e.target.value)}
                placeholder="Search exact origin port, e.g. Vung Tau"
                className="mt-1 block w-full rounded-md border border-slate-200 bg-white p-2 text-sm" />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>{historicalPairs.length} matching recorded port pairs · {historicalPairs.reduce((n,p)=>n+p.shipments,0).toLocaleString()} historical shipment records</span>
            <button type="button" onClick={()=>setShowMap(v=>!v)}
              className="rounded-md border border-blue-200 bg-white px-3 py-1.5 font-semibold text-blue-700">
              {showMap?"Hide verified port map":"Show verified port map"}
            </button>
          </div>
          {showMap && (mapLanes.length ? <div className="mt-3 overflow-hidden rounded-lg border border-slate-200">
            <Suspense fallback={<div className="p-4 text-xs text-slate-500">Loading port map…</div>}><AppLaneMap lanes={mapLanes} height={320} variant="light" volumeScale /></Suspense>
            <p className="bg-white p-2 text-[11px] text-slate-500">Historical port-pair routes. Map positions are port-reference coordinates; no dated or BOL-specific routing is implied. Unresolved ports are excluded from the map.</p>
          </div>:<p className="mt-3 text-xs text-amber-700">No mapped port pairs with validated location references for this selection.</p>)}
          <div className="mt-3 max-h-56 space-y-1 overflow-y-auto" aria-label="Historical exact origin and destination ports">
            {historicalPairs.slice(0,50).map((l,i)=><div key={[l.origin,l.destination,i].join("|")} className="flex items-center justify-between gap-3 rounded-md bg-white px-3 py-2 text-xs">
              <div><strong>{l.origin}</strong>{l.country?", "+l.country:""} <span className="text-slate-400">→</span> <strong>{l.destination}</strong>{l.code&&<span className="ml-1 text-blue-700">({l.code})</span>}</div>
              <span className="shrink-0 font-semibold">{l.shipments.toLocaleString()}</span>
            </div>)}
            {!historicalPairs.length&&<p className="py-2 text-xs text-slate-500">No recorded historical port pairs match these exact filters.</p>}
          </div>
        </div>
        <div className="mt-4 space-y-3">
          {displaySummaries.map((p)=>(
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
