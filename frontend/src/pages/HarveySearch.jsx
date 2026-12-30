import { useState, useRef, useMemo, lazy, Suspense } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Sparkles, ArrowUp, Globe, Database, List, LayoutGrid, Download, Loader2, ExternalLink, MapPin, RotateCcw } from 'lucide-react';
import { searchHarvey, researchPublicWeb } from '@/api/harveyPublicResearch';
import { unlockCompany } from '@/api/entitlements';
import { saveCompanyToCommandCenter } from '@/lib/api';
import { toast } from 'sonner';
const ExploreMap = lazy(()=>import('@/features/pulse/explore/ExploreMap'));

const examples=[
 'Find 25 Electronics companies in Georgia',
 'Find 25 companies in Texas using Expeditors',
 'Find 25 companies historically importing from Germany through Los Angeles',
 'Show 10 dated BOLs for Fehrer from 2026-01-01 to 2026-12-01 exclusive',
];
const isCompany = r => !!(r.company_name || r.source_company_key);
const label = r => r.company_name || r.source_company_key || r.bol_number || r.source_record_id || [r.exit_port,r.entry_port].filter(Boolean).join(' → ') || 'Source record';
const location = r => [r.city,r.state].filter(Boolean).join(', ');
const detail = r => (r.reported_origin_location || r.reported_destination_location) ? ('Source locations: '+[r.reported_origin_location,r.reported_destination_location].filter(Boolean).join(' → ')) : r.exit_port_country ? [r.exit_port_country, r.entry_port_code || r.entry_port].filter(Boolean).join(' → ') : (location(r)||[r.origin_port,r.destination_port].filter(Boolean).join(' → ')||r.industry||r.vertical||'');
const count = r => r.historical_recorded_shipments == null ? null : Number(r.historical_recorded_shipments).toLocaleString()+' historical recorded shipments';
const safeCoord = r => r.latitude!=null && r.longitude!=null && r.latitude!=='' && r.longitude!=='' && Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)) && Math.abs(Number(r.latitude))<=90 && Math.abs(Number(r.longitude))<=180 && !(Number(r.latitude)===0&&Number(r.longitude)===0);
function csvCell(value) {
 const s=typeof value==='object' && value!==null ? JSON.stringify(value) : String(value??'');
 return '"'+(/^[\s]*[=+\-@\t\r]/.test(s)?"'"+s:s).replace(/"/g,'""')+'"';
}
function download(result) {
 const rows=result.rows||[];
 const cols=[...new Set(rows.flatMap(r=>Object.keys(r)))];
 const extra=['lit_dataset','lit_quality_status','lit_reporting_window','lit_request_id'];
 const data=[[...cols,...extra].map(csvCell).join(','),...rows.map(r=>[...cols.map(c=>r[c]),result.evidence?.dataset,result.evidence?.quality_status,result.evidence?.reporting_window??'not established',result.request_id].map(csvCell).join(','))].join('\r\n');
 const url=URL.createObjectURL(new Blob([data],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='harvey-source-results.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function ResultRow({r,selected,onSelect}){
 const navigate=useNavigate();
 const [action,setAction]=useState(null),[saved,setSaved]=useState(false),[confirmSave,setConfirmSave]=useState(false);
 const key=typeof r.source_company_key==="string" && new RegExp("^company/[a-z0-9][a-z0-9-]{1,119}$").test(r.source_company_key)?r.source_company_key:null;
 async function openProfile(){
  if(!key||action)return;setAction("open");
  try{const res=await unlockCompany({source_company_key:key,company_id:null,company_name:r.company_name||null});if(!res?.ok)throw new Error(res?.message||"Profile unlock unavailable");navigate("/app/companies/"+encodeURIComponent(key));}
  catch(e){toast.error(e?.message||"Unable to open company");}finally{setAction(null);}
 }
 async function save(){
  if(!key||!r.company_name||action||saved)return;setAction("save");setConfirmSave(false);
  try{const res=await saveCompanyToCommandCenter({shipper:{key,companyId:key,name:r.company_name,title:r.company_name,city:r.city,state:r.state},profile:null,stage:"prospect",source:"importyeti"});if(!res?.company?.id)throw new Error("Save was not confirmed. Open the profile first.");setSaved(true);toast.success("Saved to Command Center");}
  catch(e){toast.error(e?.message||"Unable to save company");}finally{setAction(null);}
 }
 return <div className={'p-3 rounded-lg border '+(selected?'border-blue-500 bg-blue-50':'border-slate-200 bg-white')}>
  <button type="button" className="text-left text-sm font-semibold text-slate-900 hover:text-blue-700 break-all" onClick={onSelect}>{label(r)}</button>
  <p className="text-xs text-slate-500 mt-1">{detail(r)}</p>
  {count(r)&&<p className="text-xs text-slate-700 mt-1">{count(r)}</p>}
  {r.bol_date&&<p className="text-xs text-slate-600 mt-1">BOL date: {r.bol_date}</p>}
  {(r.entry_port_quality||r.destination_port_quality)&&<p className="text-xs text-slate-500 mt-1">Arrival identity: {(r.entry_port_quality||r.destination_port_quality).replaceAll('_',' ')}</p>}
  {key&&<div className="flex flex-wrap gap-2 mt-2">
   <button type="button" onClick={openProfile} disabled={!!action} className="text-xs text-blue-700 border rounded px-2 py-1.5">{action==="open"?"Opening…":"Open profile (may use credit)"}</button>
   {r.company_name&&<button type="button" disabled={!!action||saved} onClick={()=>setConfirmSave(true)} className="text-xs border rounded px-2 py-1.5">{saved?"Saved":action==="save"?"Saving…":"Save to Command Center"}</button>}
   {confirmSave&&<div className="w-full text-xs bg-slate-50 rounded p-2">Save this account as a prospect? No outreach will be sent. <button onClick={save} className="font-semibold text-blue-700 ml-2">Confirm</button><button onClick={()=>setConfirmSave(false)} className="ml-2">Cancel</button></div>}
  </div>}
  {isCompany(r)&&<Link className="inline-flex items-center gap-1 text-xs text-blue-700 mt-2" to={'/app/search?q='+encodeURIComponent(r.company_name||r.source_company_key.replace(/^company\//,''))}>Find in Explorer <ExternalLink size={12}/></Link>}
  {typeof r.website==='string'&&r.website.startsWith('https://')&&<a className="block text-xs mt-1 text-blue-700" href={r.website} target="_blank" rel="noreferrer">Company website</a>}
 </div>;
}
export default function HarveySearch(){
 const [question,setQuestion]=useState(''),[turns,setTurns]=useState([]),[pending,setPending]=useState(false),[webPending,setWebPending]=useState(false),[webError,setWebError]=useState(''),[view,setView]=useState('list'),[selected,setSelected]=useState(null),[activeId,setActiveId]=useState(null);
 const lock=useRef(false), seq=useRef(0), webLock=useRef(false);
 const current=turns.find(t=>t.id===activeId),result=current?.result;
 const rows=useMemo(()=>Array.isArray(result?.rows)?result.rows.map((r,i)=>({...r,_viewId:String(i)})):[],[result]);
 const mapRows=useMemo(()=>rows.filter(safeCoord).map(r=>({...r,id:r._viewId,latitude:Number(r.latitude),longitude:Number(r.longitude)})),[rows]);
 const braveEnabled=import.meta.env.VITE_HARVEY_BRAVE_RESEARCH==='true';
 async function ask(value=question){
   const q=value.trim();if(!q||lock.current||q.length>1500)return;
   lock.current=true;setPending(true);setQuestion('');setSelected(null);setWebError('');
   const previous=turns.at(-1)?.result?.effective_question;
   const id=++seq.current;
   setTurns(t=>[...t,{id,question:q}]);setActiveId(id);
   try {const result=await searchHarvey(q,previous);setTurns(t=>t.map(x=>x.id===id?{...x,result}:x));}
   catch(e){setTurns(t=>t.map(x=>x.id===id?{...x,error:e?.message||'Research unavailable'}:x));}
   finally{lock.current=false;setPending(false);}
 }
 async function web(){
   if(!current||!braveEnabled||webLock.current||current.web||current.question.length>300)return;
   webLock.current=true;setWebPending(true);setWebError('');const id=current.id;
   try{const sources=await researchPublicWeb(current.question);setTurns(t=>t.map(x=>x.id===id?{...x,web:sources}:x));}
   catch(e){setWebError(e?.message||'Public research unavailable');}
   finally{webLock.current=false;setWebPending(false);}
 }
 return <div className="mx-auto max-w-[1600px] min-w-0 space-y-4">
  <header className="flex flex-wrap items-center justify-between gap-3 px-2">
    <div className="flex items-center gap-3"><div className="rounded-xl bg-slate-900 p-3 text-white"><Sparkles size={24}/></div><div><h1 className="text-2xl font-semibold tracking-tight text-slate-900">Harvey</h1><p className="text-sm text-slate-500">Freight revenue intelligence</p></div></div>
    <Link to="/app/search" className="text-sm text-blue-700 hover:underline">Intelligence Explorer</Link>
  </header>
  <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-7">
   {!turns.length&&<div className="mb-6"><h2 className="font-semibold text-2xl sm:text-3xl tracking-tight">Find your next freight opportunity.</h2><p className="mt-2 text-sm text-slate-600">Ask about companies, historical freight relationships, or source shipment records. Harvey explains the coverage of each answer.</p></div>}
   <form onSubmit={e=>{e.preventDefault();ask();}} className="rounded-xl border border-slate-300 focus-within:ring-2 focus-within:ring-blue-100 p-3">
    <textarea value={question} onChange={e=>setQuestion(e.target.value)} rows={2} maxLength={1500} placeholder="Describe the accounts, trade lanes or evidence you need…" className="w-full resize-y text-sm outline-none bg-transparent" aria-label="Ask Harvey"/>
    <div className="flex flex-wrap items-center gap-3"><span className="inline-flex items-center gap-1.5 text-xs text-slate-500"><Database size={14}/> LIT source data</span><span className="inline-flex items-center gap-1.5 text-xs text-slate-500"><Globe size={14}/> {braveEnabled?'Optional web research':'Web research not enabled'}</span><span className="ml-auto text-xs text-slate-400">{question.length}/1500</span><button type="submit" disabled={pending||!question.trim()} className="rounded-lg bg-blue-600 text-white p-2.5 disabled:opacity-40" aria-label="Search">{pending?<Loader2 className="animate-spin" size={18}/>:<ArrowUp size={18}/>}</button></div>
   </form>
   {!turns.length&&<div className="grid sm:grid-cols-2 gap-2 mt-4">{examples.map(e=><button type="button" key={e} disabled={pending} onClick={()=>ask(e)} className="rounded-lg border border-slate-200 p-3 text-left text-sm text-slate-700 hover:bg-slate-50">{e}</button>)}</div>}
  </section>
  {turns.length>0&&<div className="grid lg:grid-cols-[minmax(270px,0.8fr)_minmax(0,1.7fr)] gap-4">
   <aside className="min-w-0 rounded-xl border bg-white p-4 space-y-3">
    <div className="flex items-center justify-between"><h2 className="font-semibold">Conversation</h2><button disabled={pending||webPending} onClick={()=>{setTurns([]);setActiveId(null);setSelected(null);setWebError('');}} className="text-xs text-slate-600 inline-flex items-center gap-1"><RotateCcw size={13}/> New search</button></div>
    {turns.map(t=><button key={t.id} onClick={()=>{setActiveId(t.id);setSelected(null);setWebError('');}} className={'block w-full text-left rounded-lg p-3 border '+(t.id===activeId?'border-blue-400 bg-blue-50':'border-slate-200')}>
     <p className="font-medium text-sm break-words">{t.question}</p><p className="text-xs text-slate-500 mt-1">{t.error||t.result?.clarification||t.result?.summary?.title||'Researching…'}</p></button>)}
    {current?.result?.effective_question&&<p className="text-xs text-slate-600">Refine the latest search: “Only 10” or “What about Texas?”</p>}
   </aside>
   <section className="min-w-0 space-y-4">
    <div className="rounded-xl border bg-white p-4">
     {current?.error?<p role="alert" className="text-sm text-red-700">{current.error}</p>:!result?<p role="status" className="text-sm text-slate-500">Searching available evidence…</p>:!result.ok?<p role="status" className="text-sm text-amber-800">{result.clarification||'This request cannot be verified with the available tool.'}</p>:<>
       <h2 className="text-lg font-semibold">{result.summary?.title||'Research result'}</h2><p className="mt-2 text-sm text-slate-600">{result.summary?.explanation}</p>
       {result.effective_question&&<p className="mt-2 text-xs text-slate-500">Interpreted filters: {result.effective_question}</p>}
       <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-600"><span className="rounded-full bg-slate-100 px-3 py-1">{rows.length} returned{result.truncated?' · partial page':''}</span><span className="rounded-full bg-slate-100 px-3 py-1">{result.evidence?.dataset||'No source query executed'}</span></div>
       {!!result.summary?.caveats?.length&&<details className="mt-3 text-sm text-slate-600" open><summary className="cursor-pointer font-medium">Evidence & limitations</summary><ul className="list-disc pl-5 mt-2 space-y-1 text-xs">{result.summary.caveats.map((c,i)=><li key={i}>{c}</li>)}</ul></details>}
      </>}
    </div>
    {rows.length>0&&<div className="rounded-xl border bg-white overflow-hidden">
      {mapRows.length>0?<div className="h-[280px] relative"><Suspense fallback={<div className="p-3 text-sm">Loading map…</div>}><ExploreMap rows={mapRows} colorMode="industry" sizeMode="shipments" selection={selected?[selected]:[]} onBubbleClick={r=>setSelected(r.id)}/></Suspense></div>:<div className="flex items-center gap-2 p-3 bg-slate-50 text-xs text-slate-600"><MapPin size={15}/> No source coordinates for these records. No estimated map pins.</div>}
      <div className="p-3 border-b flex items-center flex-wrap gap-2"><span className="text-xs text-slate-500 mr-auto">{mapRows.length} of {rows.length} records have source coordinates</span><button aria-label="List" aria-pressed={view==='list'} onClick={()=>setView('list')} className={'p-2 rounded '+(view==='list'?'bg-blue-100 text-blue-700':'text-slate-500')}><List size={16}/></button><button aria-label="Cards" aria-pressed={view==='grid'} onClick={()=>setView('grid')} className={'p-2 rounded '+(view==='grid'?'bg-blue-100 text-blue-700':'text-slate-500')}><LayoutGrid size={16}/></button><button onClick={()=>download(result)} className="inline-flex items-center gap-1 text-xs font-medium border rounded px-2 py-2"><Download size={14}/> CSV</button></div>
      <div className={'p-3 grid gap-2 '+(view==='grid'?'sm:grid-cols-2':'grid-cols-1')}>{rows.map(r=><ResultRow key={String(activeId)+":"+r._viewId} r={r} selected={selected===r._viewId} onSelect={()=>setSelected(r._viewId)}/>)}</div>
    </div>}
    {current&&braveEnabled&&<div className="rounded-xl border bg-white p-4">
     <div className="flex items-center justify-between gap-3"><h2 className="font-semibold flex items-center gap-2"><Globe size={17}/> Public web research</h2><button onClick={web} disabled={webPending||!!current.web||current.question.length>300} className="px-3 py-2 rounded-md border text-xs font-medium disabled:opacity-50">{webPending?'Researching…':'Research public sources'}</button></div>
     <p className="text-xs text-slate-500 mt-2">Public sources are separate from verified LIT shipment records. Your question is sent to Brave only when you request web research.</p>
     {current.question.length>300&&<p className="text-xs text-amber-700 mt-2">Use a question under 300 characters for web research.</p>}
     {webError&&<p role="alert" className="text-sm text-red-700 mt-2">{webError}</p>}
     {current.web&&<div className="mt-3 space-y-3"><p className="text-sm">{current.web.summary}</p>{current.web.sources.map(s=><div key={s.url} className="border-t pt-2"><a href={s.url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-blue-700 underline">{s.title}</a><p className="text-xs text-slate-600 mt-1">{s.description}</p><p className="text-xs text-slate-400 break-all">{s.url}</p></div>)}</div>}
    </div>}
   </section>
  </div>}
 </div>;
}
