import {selectCompanyTool,exactState,executeDirectoryCompanySearch} from "./harvey_company_tool.ts";
import type {ResearchPlan} from "./harvey_intent_planner.ts";
const check=(x:boolean,m:string)=>{if(!x)throw Error(m)};
const base:ResearchPlan={
 version:"harvey_intent_v1",intent:"company_discovery",shipping_mode:"unknown",
 geography:"Georgia",company:null,requested_metric:null,answerable_by:"company_search_tool_required",
 explanation:"Find companies located in Georgia.",next_question:"Any specific city?"
};
Deno.test("exact state lookup accepts only reviewed geographic filters",()=>{
 check(exactState("Georgia")==="Georgia","Georgia missing");
 check(exactState("GA")==="Georgia","GA alias missing");
 check(exactState("Atlantis")===null,"unknown state leaked");
 check(exactState("Georgia, Europe")===null,"ambiguous location leaked");
});
Deno.test("does not turn TEU, port, ocean or air questions into unverified directory results",()=>{
 for(const modified of [
  {shipping_mode:"ocean"},{shipping_mode:"air"},{shipping_mode:"lcl"},
  {requested_metric:"TEU"},{intent:"trade_lane"},{intent:"outreach"}
 ]) {
  check(selectCompanyTool({...base,...modified} as ResearchPlan)===null,"unsafe source substitution");
 }
});
Deno.test("rejects model-omitted freight constraints from original question",()=>{
 for(const q of ["Find Georgia companies importing 25 TEU","Which companies ship via Los Angeles port?","Show Georgia freight forwarders","List 10 air cargo shippers"]){
  check(selectCompanyTool(base,q)===null,"unsupported freight constraint was downgraded: "+q);
 }
 check(selectCompanyTool(base,"Companies located in Georgia")!==null,"legitimate directory query rejected");
 check(selectCompanyTool(base,"Find companies in Georgia country")===null,"ambiguous Georgia country");
});
Deno.test("only company or verified state filters can call directory",()=>{
 check(selectCompanyTool(base,"Find companies in Georgia")?.state==="Georgia","expected reviewed state");
 check(selectCompanyTool({...base,geography:"North America",company:null})===null,"broad geography cannot run");
 check(selectCompanyTool({...base,geography:null,company:"Spanx"},"Find Spanx company")?.company==="Spanx","named company missing");
});
Deno.test("rejects unsupported industry, ranking, company roles and excessive counts",()=>{
 for(const q of ["Find 10 technology companies in Georgia","Show the top companies in Georgia",
    "List Georgia companies excluding freight brokers","Find companies with offices in Georgia",
    "Find 100 companies in Georgia"]) {
  check(selectCompanyTool(base,q)===null,"ignored requested constraint: "+q);
 }
 check(selectCompanyTool(base,"Show 5 companies in Georgia")?.limit===5,"explicit limit ignored");
 check(selectCompanyTool({...base,company:"Spanx"},"Find companies in Georgia")===null,"hallucinated name filter");
 check(selectCompanyTool({...base,geography:"Georgia"},"Find companies in Texas")===null,"hallucinated state filter");
});
Deno.test("bounded org-authorized directory result does not invent shipment totals",async()=>{
 const events:string[]=[];
 const rows=[
 {id:"a",company_name:"Alpha",city:"Atlanta",state:"Georgia",industry:"Consumer",company_type:"Private",website:"https://example.com",source:"IY"},
 {id:"b",company_name:"Beta",city:"Macon",state:"Georgia",industry:null,company_type:null,website:null,source:"Directory"}
 ];
 const chain:any={
  select(...args:any[]){events.push("select:"+args[0]);return this;},
  eq(...args:any[]){events.push("eq:"+args.join("="));return this;},
  order(){events.push("order");return this;},
  ilike(...args:any[]){events.push("ilike:"+args.join("="));return this;},
  async limit(n:number){events.push("limit:"+n);return {data:rows,error:null};},
 };
 const client={from:(table:string)=>{events.push("from:"+table);return chain;}};
 const response=await executeDirectoryCompanySearch(client,selectCompanyTool(base,"Find companies in Georgia")!);
 check(response.ok && response.returned===2,"real rows not reflected");
 check(response.result_count===null && response.result_set_id===null,"invented count or result_id");
 check(response.rows?.[0]?.website==="https://example.com/","safe source link missing");
 check(!JSON.stringify(response).includes("verified_teu"),"unsupported freight metric");
 check(events.includes("from:lit_company_directory"),"unexpected source");
 check(events.includes("limit:26"),"missing hard result limit");
 check(events.includes("ilike:state=Georgia"),"missing state predicate");
});
Deno.test("query errors fail closed",async()=>{
 const chain:any={select(){return this},eq(){return this},order(){return this},ilike(){return this},
  async limit(){return {data:null,error:{message:"oops"}}}};
 const result=await executeDirectoryCompanySearch({from:()=>chain},selectCompanyTool(base,"Find companies in Georgia")!);
 check(result.ok===false && result.error==="directory_query_failed","query failure leaked");
});

Deno.test("rejects wildcard-only and control-character company searches",async()=>{
 const bad=[{...base,company:"%%__",geography:null},{...base,company:"\t",geography:null}];
 for(const input of bad)check(selectCompanyTool(input)===null,"unsafe company filter");
 const plan={tool:"directory_company_search" as const,company:"%%%___",state:null,limit:25};
 let touched=false;
 const result=await executeDirectoryCompanySearch({from:()=>{touched=true;throw Error("query must not run")}},plan);
 check(result.ok===false && result.error==="invalid_company_filter","unsafe filter did not fail closed");
 check(!touched,"invalid query reached database");
});
