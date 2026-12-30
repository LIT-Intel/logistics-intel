import { validateDatedShipmentRequest, executeDatedShipmentEvidence } from "./harvey_dated_shipments.ts";
import { verifiedPortAliases, verifiedPortCodes } from "./harvey_source_quality.ts";
import { executeHistoricalPortTool } from "./harvey_historical_port_tool.ts";

// Only ports with reviewed provider aliases and UN/LOCODE identities. The runtime registry still gates every result.
const PORTS: Record<string,string> = {"los angeles":"USLAX","long beach":"USLGB","charleston":"USCHS","savannah":"USSAV","houston":"USHOU","newark":"USEWR","new york":"USNYC"};
const COUNTRIES = ["China","Germany","Italy","Japan","South Korea","Vietnam","Taiwan","Thailand","Singapore","Malaysia","India","Brazil","Spain","France","United Kingdom","Netherlands","Portugal","Belgium"];
type LanePlan={country:string;port:string;limit:number};
const clean=(q:string)=>q.trim().replace(/[?.!]$/,"").replace(/\s+/g," ");
export function parseHistoricalLane(q:string):LanePlan|null {
  const m=clean(q).match(/^(?:find|show|list|which|what) (?:(\d{1,2}) )?companies historically import(?:ing|ed)? from ([a-z ]+) through (?:the port of )?(los angeles|long beach|charleston|savannah|houston|newark|new york)$/i);
  if(!m)return null;
  const country=COUNTRIES.find(c=>c.toLowerCase()===m[2].toLowerCase()),limit=m[1]?Number(m[1]):25;
  if(!country||limit<1||limit>50)return null;
  return {country,port:PORTS[m[3].toLowerCase()],limit};
}
export function resolveHistoricalLaneQuestion(question:string,previousQuestion?:string):string|null {
  if(parseHistoricalLane(question))return clean(question);
  const previous=previousQuestion?parseHistoricalLane(previousQuestion):null;
  if(!previous)return null;
  const q=clean(question);
  const portMatch=q.match(/^(?:what about|switch to|through|change (?:the )?port to) (?:the port of )?(los angeles|long beach|charleston|savannah|houston|newark|new york)$/i);
  const limitMatch=q.match(/^(?:show|list|only|just|limit to) (\d{1,2})(?: companies| results)?(?: instead)?$/i);
  if(!portMatch&&!limitMatch)return null;
  const port=portMatch?portMatch[1].toLowerCase():Object.keys(PORTS).find(n=>PORTS[n]===previous.port);
  const limit=limitMatch?Number(limitMatch[1]):previous.limit;
  if(!port||limit<1||limit>50)return null;
  return `Find ${limit} companies historically importing from ${previous.country} through ${port}`;
}
export function parseDatedCompany(q:string,today=new Date()){
  const m=clean(q).match(/^(?:show|list|find) (?:(\d{1,2}) )?(?:dated )?(?:bols|shipment records) for ((?:company\/)?[a-z0-9][a-z0-9 .&'-]{1,119}) from (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2}) exclusive$/i);
  if(!m)return null;
  const companyKey=m[2].toLowerCase().replace(/^company\//,"").replace(/&/g," and ").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
  const input={companyKey,from:m[3],toExclusive:m[4],limit:m[1]?Number(m[1]):25};
  return validateDatedShipmentRequest(input,today)?input:null;
}
export function parseHistoricalCompanyKey(question:string){
  const m=clean(question).match(/^(?:show|list|find) (?:historical|recorded) (?:ocean )?(?:ports|port pairs) for company\/([a-z0-9][a-z0-9-]{1,119})$/i);
  return m?{tool:"historical_company_port_lanes" as const,company_key:m[1].toLowerCase(),limit:50}:null;
}
export async function executeAdvancedResearch(client:any,question:string,authorize?:()=>Promise<boolean>,previousQuestion?:string){
  const effectiveQuestion=resolveHistoricalLaneQuestion(question,previousQuestion);
  const lane=effectiveQuestion?parseHistoricalLane(effectiveQuestion):null,dated=parseDatedCompany(question),companyPorts=parseHistoricalCompanyKey(question);
  if(!lane&&!dated&&!companyPorts)return null;
  if(!authorize||!(await authorize().catch(()=>false)))return {ok:false,error:"shipment_evidence_not_authorized",clarification:"This verified shipment research tool is not enabled for your workspace."};
  if(dated)return {...await executeDatedShipmentEvidence(client,dated,{activeOrg:true,entitled:true,featureEnabled:true}),effective_question:clean(question)};
  if(companyPorts)return {...await executeHistoricalPortTool(client,companyPorts),effective_question:clean(question)};
  const p=lane!;
  if(!(await verifiedPortCodes(client,[p.port])).has(p.port))return {ok:false,error:"arrival_registry_unavailable",clarification:"The selected port is not registry-enabled in this environment. No ranking was generated."};
  // A full bounded set of source port pairs is required before aggregation.
  // The 501st record is a truncation sentinel; never rank a truncated sample.
  const {data,error}=await client.from("lit_company_port_lanes")
    .select("company_id,exit_port,exit_port_country,entry_port,entry_port_code,shipments")
    .eq("exit_port_country",p.country).eq("entry_port_code",p.port)
    .order("company_id").order("exit_port").order("entry_port").limit(501);
  if(error)return {ok:false,error:"historical_lane_query_failed",clarification:"Lane evidence could not be retrieved."};
  const records=Array.isArray(data)?data:[];
  if(records.length>=501)return {ok:false,error:"scope_too_large",clarification:"This lane exceeds the verified bounded research scope. A complete ranking requires a server aggregate; no partial ranking was generated."};
  const aliases=await verifiedPortAliases(client,"importyeti",records.map((r:any)=>({code:r.entry_port_code,name:r.entry_port})));
  if(records.length && !aliases.size)return {ok:false,error:"arrival_registry_unavailable",clarification:"Arrival-port registry validation could not be completed. No ranking was generated."};
  const grouped=new Map<string,{source_company_key:string;historical_recorded_shipments:number;origin_ports:Set<string>}>();
  for(const r of records){
    if(r.exit_port_country!==p.country||r.entry_port_code!==p.port||!aliases.has(p.port+"|"+String(r.entry_port??"").trim().toLowerCase()))continue;
    if(typeof r.company_id!=="string"||!/^[a-z0-9][a-z0-9-]{1,119}$/.test(r.company_id)||r.shipments==null||!Number.isSafeInteger(Number(r.shipments))||Number(r.shipments)<0)
      return {ok:false,error:"invalid_source_rows",clarification:"Source rows contain missing or invalid counts; the ranking was withheld."};
    const row=grouped.get(r.company_id)??{source_company_key:"company/"+r.company_id,historical_recorded_shipments:0,origin_ports:new Set<string>()};
    row.historical_recorded_shipments+=Number(r.shipments);
    if(!Number.isSafeInteger(row.historical_recorded_shipments))return {ok:false,error:"invalid_source_rows"};
    if(r.exit_port)row.origin_ports.add(String(r.exit_port));
    grouped.set(r.company_id,row);
  }
  // Directory IDs are not reliably the same as ImportYeti keys. Do not join
  // by guessed company name, or label slug text a verified company name.
  const all=[...grouped.values()].sort((a,b)=>b.historical_recorded_shipments-a.historical_recorded_shipments||a.source_company_key.localeCompare(b.source_company_key));
  const rows=all.slice(0,p.limit).map(r=>({...r,origin_ports:[...r.origin_ports].sort(),entry_port_code:p.port,exit_port_country:p.country}));
  return {ok:true,version:"harvey_historical_lane_v1",mode:"historical_lane_market",plan:p,effective_question:effectiveQuestion,
    returned:rows.length,result_count:all.length,result_count_status:"exact_within_verified_source_scope",truncated:all.length>p.limit,rows,
    summary:{title:"Historical verified port-pair matches",explanation:"Matched "+all.length+" distinct source company keys across verified historical port-pair records. Ranked by source-reported historical shipment count, not TEU or a dated period.",
      caveats:["Only registry-matching source arrival aliases were included.","Company keys are source identities, not verified legal names or headquarters.","These aggregates have no independently verified reporting window. No claim is made about current shipments or an incumbent forwarder."]},
    evidence:{dataset:"lit_company_port_lanes",quality_status:"registry_verified_arrival_alias",reporting_window:null,metric_scope:"historical_port_pair_aggregate"},
    read_only:true,crm_actions_executed:false,suggestions:["Open the source company profile to confirm identity and current coverage."]};
}
