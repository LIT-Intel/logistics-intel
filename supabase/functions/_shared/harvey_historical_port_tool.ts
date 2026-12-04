import { classifyPort, classifyTeu, verifiedPortAliases } from "./harvey_source_quality.ts";
import type {ResearchPlan} from "./harvey_intent_planner.ts";

export type HistoricalPortToolPlan={
  tool:"historical_company_port_lanes";
  company_key:string;
  limit:number;
};
export function selectHistoricalPortTool(plan:ResearchPlan,question:string):HistoricalPortToolPlan|null {
  if(plan.intent!=="trade_lane" && plan.intent!=="shipment_activity" && plan.intent!=="company_profile")return null;
  if(!["ocean","fcl","unknown"].includes(plan.shipping_mode))return null;
  if(!plan.company || !question || question.length>1500)return null;
  // Only historical port-pair aggregate requests. Never represent these as
  // current-period shipments, verified BOLs, or current forwarders.
  if(!/\b(?:historical|historically|all.time|ever|recorded)\b/i.test(question))return null;
  if(!/\b(?:ports?|seaports?|unlading|lading|arrival port|entry port|exit port)\b/i.test(question))return null;
  if(/\b(?:last|past|recent|today|current|this year|year.to.date|202[0-9]|20[0-9]{2}|monthly|weekly|air|awb|domestic|truck)\b/i.test(question))return null;
  // Do not infer a company ID from an arbitrary user string containing
  // punctuation or path syntax. Company key is an exact normalized slug.
  // The requested company must be named in this turn. Do not let an LLM
  // hallucinate a company selector or infer one from unverified history.
  if(!question.toLowerCase().includes(plan.company.trim().toLowerCase()))return null;
  const clean=plan.company.trim().toLowerCase();
  if(clean.length<2||clean.length>100||!/^[a-z0-9][a-z0-9 .&'-]*$/.test(clean))return null;
  const key=clean.replace(/&/g," and ").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
  if(key.length<2||key.length>100)return null;
  return {tool:"historical_company_port_lanes",company_key:key,limit:50};
}
const t=(v:unknown,max=180)=>typeof v==="string"?v.trim().slice(0,max):null;
export async function executeHistoricalPortTool(userClient:any,plan:HistoricalPortToolPlan) {
  // Uses the authenticated RLS client. No dynamic SQL or admin bypass.
  const {data,error}=await userClient.from("lit_company_port_lanes")
    .select("exit_port,exit_port_country,entry_port,entry_port_code,shipments,teu,updated_at")
    .eq("company_id",plan.company_key)
    .order("shipments",{ascending:false}).limit(plan.limit+1);
  if(error)return {ok:false,error:"historical_port_query_failed"};
  const records=(data??[]) as Record<string,unknown>[];
  const verifiedAliases=await verifiedPortAliases(userClient,"importyeti",
    records.slice(0,plan.limit).map(r=>({code:r.entry_port_code,name:r.entry_port})));
  const rows=records.slice(0,plan.limit).filter(r=>r.exit_port&&r.entry_port).map(r=>({
    exit_port:t(r.exit_port),exit_port_country:t(r.exit_port_country),
    entry_port:t(r.entry_port),entry_port_code:t(r.entry_port_code,16),
    entry_port_quality:verifiedAliases.has(String(r.entry_port_code ?? "").toUpperCase()+"|"+String(r.entry_port ?? "").trim().toLowerCase())
      ? "verified_registry_code" : classifyPort(r.entry_port,r.entry_port_code).reason ?? "code_not_verified_in_registry",
    historical_recorded_shipments:Number.isFinite(Number(r.shipments))?Number(r.shipments):null,
    historical_reported_teu:classifyTeu(r.teu).value,
    historical_teu_quality:classifyTeu(r.teu).status,
    source_refreshed_at:t(r.updated_at,60),
  }));
  return {
    ok:true,version:"harvey_historical_port_v1",mode:"historical_company_port_lanes",
    executed_tool:"historical_company_port_lanes",plan,
    result_set_id:null,result_count:null,result_count_status:"not_computed",
    returned:rows.length,truncated:records.length>plan.limit,rows,
    summary:{
      title:"Recorded historical ocean port routes",
      explanation:"I located "+rows.length+" recorded historical port pairs for company key "+plan.company_key+
        ". Counts are historical source aggregates; they are not a dated 12-month shipment total.",
      caveats:[
        "The source does not provide a verified time window for these port-pair aggregates.",
        "Historical company-wide port totals cannot be attributed to specific recent BOLs.",
        "Source refresh time, where available, is not a shipment arrival date.",
        "An unlabeled port code cannot be inferred from the name alone.",
      ],
    },
    evidence:{dataset:"lit_company_port_lanes",
      source_fields:["company_id","exit_port","exit_port_country","entry_port","entry_port_code","shipments","teu","updated_at"],
      metric_scope:"historical_company_port_pair_aggregate",reporting_window:null,
      quality_status:"historical_source_aggregate",
      port_code_coverage:{verified_registry_codes:rows.filter(r=>r.entry_port_quality==="verified_registry_code").length,
        with_well_formed_source_code:rows.filter(r=>r.entry_port_quality==="code_not_verified_in_registry").length,
        without_well_formed_source_code:rows.filter(r=>r.entry_port_quality==="unverified_port_name" || r.entry_port_quality==="missing_port" || r.entry_port_quality==="country_or_generic_location").length}},
    suggestions:["Open the Company Profile's U.S. Port Activity for exact filters",
      "Compare the company's separate dated BOL activity without assigning ports to those BOLs"],
    read_only:true,crm_actions_executed:false,
  };
}

/** Returns null without touching the database when server authorization is unavailable. */
export async function executeAuthorizedHistoricalPortTool(
  userClient:any, plan:HistoricalPortToolPlan,
  authorize?:()=>Promise<boolean>,
) {
  if (!authorize) return null;
  try {
    if (!(await authorize())) return null;
  } catch { return null; }
  return executeHistoricalPortTool(userClient,plan);
}
