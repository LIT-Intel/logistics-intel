import {selectHistoricalPortTool,executeHistoricalPortTool,executeAuthorizedHistoricalPortTool} from "./harvey_historical_port_tool.ts";
import type {ResearchPlan} from "./harvey_intent_planner.ts";
const check=(x:boolean,m:string)=>{if(!x)throw new Error(m)};
const plan:ResearchPlan={
 version:"harvey_intent_v1",intent:"trade_lane",shipping_mode:"ocean",geography:null,
 company:"Spanx",requested_metric:"historical shipments",answerable_by:"verified_shipment_tool_required",
 explanation:"You want historical ports for Spanx.",next_question:"Any ports to focus on?"
};
Deno.test("allows explicitly historical named-company ports",()=>{
 const p=selectHistoricalPortTool(plan,"What ocean ports has Spanx historically imported through?");
 check(p?.company_key==="spanx","company key mismatch");
 check(p?.limit===50,"unbounded query");
});
Deno.test("rejects dated, current, untrusted or non-port prompts",()=>{
 for(const q of [
  "What port did Spanx use in 2026?","How many ships in the last 12 months?",
  "Show current Spanx port activity","Which air freight shipments used Savannah historically?",
  "Send an email to Spanx","List Spanx freight brokers",
 ])check(selectHistoricalPortTool(plan,q)===null,"unsupported request wrongly executed: "+q);
 check(selectHistoricalPortTool({...plan,company:"../other"},"historical port activity")===null,"path traversal");
 check(selectHistoricalPortTool(plan,"Show historical ocean ports for Nike")===null,"unmentioned company selector");
 check(selectHistoricalPortTool({...plan,shipping_mode:"air"},"Show historical ocean ports for Spanx")===null,"non-ocean plan leaked");
});
Deno.test("returns observed historical rows, no dated-BOL inference",async()=>{
 const calls:string[]=[];
 const chain:any={
  select(...a:any[]){calls.push("select:"+a[0]);return this},
  eq(...a:any[]){calls.push("eq:"+a.join("="));return this},
  order(){return this},
  async limit(n:number){calls.push("limit:"+n);return {data:[{
   exit_port:"Vung Tau",exit_port_country:"Vietnam",entry_port:"Savannah, Georgia",
   entry_port_code:null,shipments:391,teu:822,updated_at:"2026-12-04T00:00:00Z",
  }],error:null}},
 };
 const result=await executeHistoricalPortTool({from:(table:string)=>{calls.push("table:"+table);return chain}},selectHistoricalPortTool(plan,"historical ocean entry ports of Spanx")!);
 check(result.ok && result.returned===1,"source count mismatch");
 check(result.rows?.[0]?.entry_port==="Savannah, Georgia","port not retained");
 check(result.rows?.[0]?.historical_recorded_shipments===391,"aggregated source count mismatch");
 check(result.evidence?.reporting_window===null,"historical time window invented");
 check(result.result_count===null,"unverified total count");
 check(calls.includes("eq:company_id=spanx"),"missing exact company guard");
 check(calls.includes("limit:51"),"unbounded records");
});
Deno.test("database error fails closed",async()=>{
 const chain:any={select(){return this},eq(){return this},order(){return this},
  async limit(){return {data:[],error:{message:"failed"}}}};
 const out=await executeHistoricalPortTool({from:()=>chain},{tool:"historical_company_port_lanes",company_key:"spanx",limit:50});
 check(out.ok===false,"ignored database failure");
});

Deno.test("premium historical port tool never queries without server authorization",async()=>{
 const tool={tool:"historical_company_port_lanes" as const,company_key:"spanx",limit:50};
 let hits=0;
 const client={from:()=>{hits++;throw Error("unauthorized DB access")}};
 for(const auth of [undefined,async()=>false,async()=>{throw Error("auth service down")}]) {
   const result=await executeAuthorizedHistoricalPortTool(client,tool,auth);
   check(result===null,"denied request did not fall back to planning");
 }
 check(hits===0,"unauthorized historical port query reached database");
});
Deno.test("explicitly authorized historical port tool stays read-only",async()=>{
 const tool={tool:"historical_company_port_lanes" as const,company_key:"spanx",limit:50};
 let selected=false;
 const chain:any={select(){selected=true;return this},eq(){return this},order(){return this},async limit(){return {data:[],error:null}}};
 const out=await executeAuthorizedHistoricalPortTool({from:()=>chain},tool,async()=>true);
 check(selected&&out?.ok===true&&out?.returned===0,"authorized bounded query did not execute");
});
