import type { ResearchPlan } from "./harvey_intent_planner.ts";

/** Only a reviewed, exact US state is executed as a filter.
 * Everything else requires the user to narrow the geography first. */
const states: Record<string,string> = {
"alabama":"Alabama","alaska":"Alaska","arizona":"Arizona","arkansas":"Arkansas",
"california":"California","colorado":"Colorado","connecticut":"Connecticut",
"delaware":"Delaware","florida":"Florida","georgia":"Georgia","hawaii":"Hawaii",
"idaho":"Idaho","illinois":"Illinois","indiana":"Indiana","iowa":"Iowa","kansas":"Kansas",
"kentucky":"Kentucky","louisiana":"Louisiana","maine":"Maine","maryland":"Maryland",
"massachusetts":"Massachusetts","michigan":"Michigan","minnesota":"Minnesota",
"mississippi":"Mississippi","missouri":"Missouri","montana":"Montana","nebraska":"Nebraska",
"nevada":"Nevada","new hampshire":"New Hampshire","new jersey":"New Jersey",
"new mexico":"New Mexico","new york":"New York","north carolina":"North Carolina",
"north dakota":"North Dakota","ohio":"Ohio","oklahoma":"Oklahoma","oregon":"Oregon",
"pennsylvania":"Pennsylvania","rhode island":"Rhode Island","south carolina":"South Carolina",
"south dakota":"South Dakota","tennessee":"Tennessee","texas":"Texas","utah":"Utah",
"vermont":"Vermont","virginia":"Virginia","washington":"Washington",
"west virginia":"West Virginia","wisconsin":"Wisconsin","wyoming":"Wyoming",
};
const aliases:Record<string,string>={"ga":"Georgia","ca":"California","tx":"Texas","fl":"Florida","ny":"New York","nj":"New Jersey","sc":"South Carolina","nc":"North Carolina","wa":"Washington"};
export function exactState(v:string|null):string|null {
  const key=(v??"").toLowerCase().trim().replace(/\s+(?:usa|united states)$/,"").trim();
  return states[key]??aliases[key]??null;
}
export type DirectoryToolPlan={tool:"directory_company_search";company:string|null;state:string|null;limit:number};
export function selectCompanyTool(plan:ResearchPlan,question=""):DirectoryToolPlan|null {
  if(plan.intent!=="company_discovery"&&plan.intent!=="company_profile")return null;
  // Never replace a freight, TEU, port, air, LCL or forwarder request with directory rows.
  if(plan.shipping_mode!=="unknown"||plan.requested_metric)return null;
  // Never execute merely because the model omitted a freight constraint.
  if(/\b(?:import\w*|export\w*|shipments?|bols?|teu|ports?|carriers?|freight|air cargo|lcl|fcl|ocean|forwarders?|tradelanes?|trade lanes?|containers?|incumbents?|truckloads?)\b/i.test(question))return null;
  if(/\bgeorgia\s*(?:country|republic)|(?:country|republic)\s+of\s+georgia\b/i.test(question))return null;
  // Reject predicates this adapter cannot apply; never silently drop
  // industry, workforce, company role, geography or ranking constraints.
  if(/\b(?:technology|manufactur\w*|retail\w*|industry|sector|naics|sic|employees?|revenue|warehouse\w*|distribution|competitors?|exclud\w*|without|except|rank\w*|top|best|largest|smallest|buyer.intent|facilit\w*|offices?|minimum|maximum|more than|less than|at least|websites?|starts with|beginning with)\b/i.test(question))return null;
  const countMatch=question.match(/\b(?:find|show|list|get|give me)\s+(\d{1,3})\b/i);
  const requested=countMatch?Number(countMatch[1]):25;
  if(requested<1||requested>25)return null;
  const company=plan.company?.trim().slice(0,120)||null;
  if(company && (!/[a-z0-9]/i.test(company) || /[\x00-\x1f\x7f]/.test(company)))return null;
  const state=exactState(plan.geography);
  if(!company&&!state)return null;
  if(plan.geography&&!state)return null;
  // Cross-check model-extracted values with actual user text.
  const lower=question.toLowerCase();
  if(company && !lower.includes(company.toLowerCase()))return null;
  if(state && !lower.includes(state.toLowerCase()) &&
    !Object.entries(aliases).some(([alias,expanded])=>expanded===state &&
      new RegExp("\\b"+alias+"\\b","i").test(question)))return null;
  return {tool:"directory_company_search",company,state,limit:requested};
}
export type CompanyDirectoryRow={
 id:string;company_name:string|null;city:string|null;state:string|null;
 industry:string|null;company_type:string|null;website:string|null;source:string|null;
 latitude?:number|null;longitude?:number|null;source_company_key?:string|null;
};
const clean=(s:unknown,max=200)=>typeof s==="string"?s.trim().slice(0,max):null;
function verifiedWebsite(value:unknown):string|null {
  if(typeof value!=="string"||value.length>250)return null;
  try {const url=new URL(value);return url.protocol==="https:"&&!url.username&&!url.password ? url.toString():null;}
  catch{return null;}
}
export async function executeDirectoryCompanySearch(userClient:any,plan:DirectoryToolPlan) {
  // The user-scoped client enforces existing Data API policies. No service key.
  const term=plan.company?.replace(/[%_\\]/g,"").trim() ?? null;
  if(plan.company && (!term || !/[a-z0-9]/i.test(term)))return {ok:false,error:"invalid_company_filter"};
  let q=userClient.from("lit_company_directory")
    .select("id,company_name,city,state,industry,company_type,website,source,latitude,longitude,source_company_key")
    .eq("is_active",true).order("company_name",{ascending:true});
  if(term)q=q.ilike("company_name","%"+term+"%");
  if(plan.state)q=q.ilike("state",plan.state);
  const {data,error}=await q.limit(plan.limit+1);
  if(error)return {ok:false,error:"directory_query_failed"};
  const raw=(data??[]) as CompanyDirectoryRow[];
  const rows=raw.slice(0,plan.limit).map(row=>({
    id:row.id,company_name:clean(row.company_name),city:clean(row.city,120),
    state:clean(row.state,100),industry:clean(row.industry,120),
    company_type:clean(row.company_type,120),website:verifiedWebsite(row.website),
    source:clean(row.source,100),latitude:row.latitude??null,longitude:row.longitude??null,source_company_key:clean(row.source_company_key,120),
  }));
  return {
    ok:true,version:"harvey_company_discovery_v1",mode:"directory_company_search",
    executed_tool:"directory_company_search",
    plan,result_set_id:null,result_count:null,result_count_status:"not_computed",
    returned:rows.length,truncated:raw.length>plan.limit,rows,
    summary:{
      title:"Companies in the LIT directory",
      explanation:"I found "+rows.length+" matching directory records"+(plan.state?" in "+plan.state:"")+
        (plan.company?" related to "+plan.company:"")+". These are directory matches, not verified shipment or active customer relationships.",
      caveats:[
        "Company location is a directory field, not necessarily a freight origin or destination.",
        "No BOL volume, TEU, shipment period, incumbent carrier or verified port was evaluated.",
        "The list is alphabetical and limited to 25; it is not a ranking by buyer intent or freight activity.",
      ],
    },
    evidence:{dataset:"lit_company_directory",metric_scope:"company_directory_only",
      source_fields:["company_name","city","state","industry","company_type","source"],
      reporting_window:null,quality_status:"directory_record_not_shipment_verified"},
    suggestions:["Open a company profile to inspect sourced trade activity",
      "Refine by exact U.S. state or company name"],
    read_only:true,crm_actions_executed:false,
  };
}
