import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { saveCompanyOrThrow } from "@/lib/saveCompany";
import { Loader2, Anchor, BookmarkPlus } from "lucide-react";
type Port = { id: "USLAX" | "USLGB"; label: string; candidates: string[] };
const CANONICAL_PORTS: Port[] = [
 { id: "USLAX", label: "Port of Los Angeles", candidates: [] },
 { id: "USLGB", label: "Port of Long Beach", candidates: [] },
];
const PORT_DETAILS: Record<Port["id"], { location: string; providerExample: string }> = {
 USLAX: { location: "Los Angeles, California, USA", providerExample: "Los Angeles, Ca" },
 USLGB: { location: "Long Beach, California, USA", providerExample: "Long Beach, Ca" },
};
type Prospect = {
 sourceCompanyKey:string;companyName:string;website:string|null;countryCode:string|null;
 matchedDocuments:number;portActivity:{id:string;portCode?:string;portName?:string;providerPortName?:string;matchedDocuments:number}[];
};
async function invoke(body: Record<string,unknown>) {
 const { data, error } = await supabase.functions.invoke("importyeti-proxy", { body });
 if (error) throw new Error(error.message);
 if (!data?.ok) throw new Error(data?.code === "IY_CREDIT_FLOOR" ? "Port search is paused because the ImportYeti credit reserve is low." : data?.code === "IY_BALANCE_UNAVAILABLE" ? "ImportYeti balance could not be verified; the paid search was not run." : data?.code === "PLAN_UPGRADE_REQUIRED" ? "Port prospecting requires an eligible subscription." : data?.message ?? data?.code ?? "Port search failed");
 return data;
}
export default function PortProspecting() {
 const [ports,setPorts]=useState<Port[]>(CANONICAL_PORTS);
 const [portRegistry,setPortRegistry]=useState<Record<string,string>>({});
 const [providerStatus,setProviderStatus]=useState<"checking"|"verified"|"unavailable">("checking");
 const [selected,setSelected]=useState<Record<string,string>>({});
 const [active,setActive]=useState<string[]>(["USLAX","USLGB"]);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState("");
 const [results,setResults]=useState<Prospect[]>([]);
 const [page,setPage]=useState(1);
 const [meta,setMeta]=useState<any>(null);
 const [saved,setSaved]=useState<Record<string,boolean>>({});
 useEffect(()=>{let alive=true;
  supabase.from("lit_ports").select("port_code,display_name")
    .in("port_code",["USLAX","USLGB"]).then(({data,error})=>{
       if(alive && !error && data) setPortRegistry(Object.fromEntries(data.map(p=>[p.port_code,p.display_name])));
    });
  invoke({action:"port_options"}).then(data=>{
   if(!alive)return;
   setPorts(data.ports);setProviderStatus("verified");setSelected(Object.fromEntries(
     (data.ports as Port[]).filter(p=>p.candidates.length>0).map(p=>[p.id,p.candidates.find(c=>c.toLowerCase()=== (p.id==="USLAX"?"los angeles, ca":"long beach, ca")) ?? (p.candidates.length===1?p.candidates[0]:"")]).filter((x)=>Boolean(x[1]))
   ));
 }).catch(e=>{if(alive){setProviderStatus("unavailable");setError("Live ImportYeti port validation is unavailable. Port definitions are still shown below; search remains disabled. "+e.message)}});return()=>{alive=false}},[]);
 const run=async(nextPage=1)=>{
  setLoading(true);setError("");
  try{
   const response=await invoke({action:"port_prospects",ports:active,
    providerPortNames:Object.fromEntries(active.map(id=>[id,selected[id]])),
    months:12,minimumDocuments:25,page:nextPage,pageSize:25});
   setResults(response.results);setMeta(response);setPage(nextPage);
  }catch(e:any){setError(e.message);setResults([]);setMeta(null)}
  finally{setLoading(false)}
 };
 const canSearch=providerStatus==="verified"&&active.length>0&&ports.length===2&&active.every(id=>selected[id]&&ports.find(p=>p.id===id)?.candidates.includes(selected[id]));
 const save=async(p:Prospect)=>{
   setError("");
   try{
    // Port-matched BOL documents are not global 12-month company shipments.
    // Preserve this distinction when saving the account to Command Center.
    await saveCompanyOrThrow({
      source_company_key: p.sourceCompanyKey,
      stage: "prospect",
      company_data: {
        source: "importyeti",
        name: p.companyName,
        website: p.website,
        domain: p.website ? p.website.replace("https://","").replace("http://","").split("/")[0] : null,
        country_code: p.countryCode,
        shipments_12m: null,
        raw_stats: {
          port_prospecting: {
            count_basis: "provider_documents",
            matched_documents: p.matchedDocuments,
            port_activity: p.portActivity,
            period_start: meta?.window?.startDate ?? null,
            period_end: meta?.window?.endDate ?? null,
            source: "importyeti-powerquery",
          }
        }
      }
    });
    setSaved(s=>({...s,[p.sourceCompanyKey]:true}));
   }catch(e:any){setError("Save failed: "+e.message)}
 };
 return <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-5">
  <header className="flex items-center gap-2"><Anchor className="h-5 w-5 text-blue-600"/><div><h2 className="text-lg font-semibold text-slate-900">Port-Based Prospecting</h2><p className="text-xs text-slate-500">Importers arriving at selected U.S. seaports · ImportYeti source data</p></div></header>
  <div className="rounded-lg border border-blue-100 bg-blue-50/60 p-3 text-xs text-slate-700">These are <strong>two separate ports</strong> in the San Pedro Bay gateway. USLAX and USLGB are canonical port codes, not values to send directly to ImportYeti. The exact IY entry_port names are selected from the provider API when available.</div>
  <div className="grid gap-3 md:grid-cols-2">
   {ports.map(port=><div key={port.id} className="rounded-lg border border-slate-200 p-3">
    <label className="flex items-center gap-2 text-sm font-semibold text-slate-800">
     <input type="checkbox" checked={active.includes(port.id)} onChange={e=>setActive(a=>e.target.checked?[...a,port.id]:a.filter(x=>x!==port.id))}/>
     {portRegistry[port.id] ?? port.label} <span className="text-xs font-normal text-slate-500">({port.id})</span>
    </label>
    <p className="mt-2 text-xs text-slate-500">{PORT_DETAILS[port.id].location}</p>
    <p className="mt-1 text-xs text-slate-500">Existing LIT port-lane label: <span className="font-medium text-slate-700">{PORT_DETAILS[port.id].providerExample}</span> (not yet confirmed against live IY API)</p>
    <label className="block mt-3 text-xs text-slate-500">ImportYeti entry_port search value</label>
    <select aria-label={port.label+" ImportYeti entry port"} value={selected[port.id]??""}
      onChange={e=>setSelected(s=>({...s,[port.id]:e.target.value}))}
      className="mt-1 w-full rounded-md border border-slate-200 p-2 text-sm">
      <option value="">{providerStatus==="checking"?"Checking provider values...":providerStatus==="unavailable"?"Provider lookup unavailable":"Select verified provider value"}</option>
      {port.candidates.map(c=><option key={c} value={c}>{c}</option>)}
    </select>
    {port.candidates.length>1&&<p className="mt-1 text-xs text-amber-700">Verify the exact port name before searching. These are real provider values.</p>}
    {!port.candidates.length&&<p className="mt-1 text-xs text-amber-700">{providerStatus==="checking"?"Loading exact API port names...":providerStatus==="unavailable"?"Exact API value not verified; port search is disabled.":"No matching port value was returned by ImportYeti."}</p>}
   </div>)}
  </div>
  <div className="flex flex-wrap gap-3 items-end justify-between">
   <p className="text-xs text-slate-600">Date window: latest 12 months of published IY data · Minimum 25 matching BOL documents · 25 rows per page</p>
   <button type="button" onClick={()=>run(1)} disabled={loading||!canSearch} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{loading?<Loader2 className="h-4 w-4 animate-spin"/>:"Find Importers"}</button>
  </div>
  {error&&<div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
  {meta&&<div className="text-xs text-slate-600">
   Showing <strong>{results.length}</strong> importers with 25+ matching documents in the fetched window, {meta.window?.startDate} to {meta.window?.endDate}.
   {meta.exhaustive===false&&<span className="block text-amber-700">Results are ranked within a bounded provider window, not a complete nationwide ranking. More companies may qualify beyond this window.</span>}
   <span className="block">BOL document counts are not container or truck move counts. Last provider update: {meta.providerUpdatedAt??"Unknown"}.</span>
  </div>}
  {meta&&!results.length&&<p className="text-sm text-slate-600">No matching importer in the retrieved result window. Try one port at a time.</p>}
  {results.length>0&&<div className="overflow-x-auto"><table className="min-w-full text-sm">
    <thead className="border-b text-left text-xs text-slate-500"><tr><th className="py-2">Importer</th><th>Matched BOL documents</th><th>Port breakdown</th><th>Action</th></tr></thead>
    <tbody>{results.map(p=><tr className="border-b border-slate-100" key={p.sourceCompanyKey}>
     <td className="py-3"><div className="font-medium">{p.companyName}</div><div className="text-xs text-slate-500">{p.sourceCompanyKey}</div></td>
     <td className="font-semibold">{p.matchedDocuments.toLocaleString()}</td>
     <td>{p.portActivity.map(a=><div className="text-xs" key={a.id}>{a.portName ?? portRegistry[a.id] ?? a.id} ({a.portCode ?? a.id}): {a.matchedDocuments.toLocaleString()}</div>)}</td>
     <td><button type="button" disabled={!!saved[p.sourceCompanyKey]} onClick={()=>save(p)} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs disabled:opacity-60"><BookmarkPlus className="h-3 w-3"/>{saved[p.sourceCompanyKey]?"Saved":"Save to CRM"}</button></td>
    </tr>)}</tbody>
  </table></div>}
  {meta&&<div className="flex gap-3 justify-end text-sm">
   <button type="button" disabled={loading||page<=1} onClick={()=>run(page-1)} className="rounded-md border p-2 disabled:opacity-40">Previous</button>
   <span className="py-2">Page {page}</span>
   <button type="button" disabled={loading||results.length<25||page>=4} onClick={()=>run(page+1)} className="rounded-md border p-2 disabled:opacity-40">Next</button>
  </div>}
 </section>;
}
