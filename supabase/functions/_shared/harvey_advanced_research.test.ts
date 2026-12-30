import {parseHistoricalLane,parseDatedCompany,parseHistoricalCompanyKey,resolveHistoricalLaneQuestion,executeAdvancedResearch} from "./harvey_advanced_research.ts";
const assert=(x:unknown,m:string)=>{if(!x)throw new Error(m)};
const question="Find 25 companies historically importing from Germany through Los Angeles";
const row=(company_id:string,shipments:number|null,entry_port="Los Angeles, Ca")=>({company_id,exit_port:"Bremerhaven",exit_port_country:"Germany",entry_port,entry_port_code:"USLAX",shipments});
function db(records:unknown[],registry=true){
 let calls=0;
 const client={from(table:string){calls++;
  const q:any={select(){return q},eq(){return q},order(){return q},in(){return q},limit(){return q},
   then(resolve:any){return Promise.resolve({data:table==="lit_company_port_lanes"?records:table==="lit_ports"?(registry?[{port_code:"USLAX",verified_source:"UN/LOCODE"}]:[]):[{provider:"importyeti",port_code:"USLAX",alias_normalized:"los angeles, ca"}],error:null}).then(resolve)}};
  return q;
 }};
 return {client,calls:()=>calls};
}
Deno.test("advanced parser never drops unknown date, mode or ranking predicates",()=>{
 assert(parseHistoricalLane(question)?.port==="USLAX","canonical code");
 for(const q of [question+" last 12 months",question+" ranked by TEU",question+" exclude forwarders",question.replace("Los Angeles","New York/Newark Area")])assert(!parseHistoricalLane(q),q);
 assert(parseHistoricalCompanyKey("Show historical ports for company/bedrosians-tile-stone")?.company_key==="bedrosians-tile-stone","explicit port company key");
 assert(!parseHistoricalCompanyKey("Show historical ports for company/../../other"),"invalid source key");
 assert(parseHistoricalLane("Which companies historically imported from Germany through Charleston?")?.port==="USCHS","Charleston");
 assert(parseHistoricalLane("Find 25 companies historically importing from China through Savannah")?.port==="USSAV","Savannah");
 assert(parseDatedCompany("Show 10 BOLs for company/bedrosians-tile-stone from 2025-01-01 to 2025-12-01 exclusive")?.companyKey==="bedrosians-tile-stone","explicit source identity");
 assert(parseDatedCompany("Show 10 dated BOLs for Fehrer from 2025-01-01 to 2025-12-01 exclusive")?.companyKey==="fehrer","date scope");
 assert(!parseDatedCompany("Show 10 dated BOLs for Fehrer from 2025-02-30 to 2025-12-01 exclusive"),"invalid date");
});
Deno.test("advanced gate rejects before touching shipment tables",async()=>{
 const {client,calls}=db([row("one",10)]);const r=await executeAdvancedResearch(client,question,async()=>false);
 assert(r?.ok===false&&calls()===0,"denied before query");
});
Deno.test("historical lane counts verified source rows only and does not invent company names",async()=>{
 const {client}=db([row("company-a",3),{...row("company-a",4),exit_port:"Hamburg"},row("company-b",8),row("excluded",999,"Wrong port")]);
 const r:any=await executeAdvancedResearch(client,question,async()=>true);
 assert(r.ok&&r.result_count===2,"two unique identities");
 assert(r.rows[0].source_company_key==="company/company-b"&&r.rows[0].historical_recorded_shipments===8,"ranked verified rows");
 assert(r.rows[1].historical_recorded_shipments===7&&!r.rows[1].company_name,"aggregated source counts only");
});
Deno.test("advanced lane refuses truncation, missing counts, failed registry",async()=>{
 for(const [records,registry] of [[Array.from({length:501},(_,i)=>row("co-"+i,1)),true],[[row("company-a",null)],true],[[row("company-a",1)],false]] as [unknown[],boolean][]){
  const {client}=db(records,registry);const r=await executeAdvancedResearch(client,question,async()=>true);
  assert(r?.ok===false,"withheld");
 }
});

Deno.test("historical lane conversation preserves the country and exact scope",()=>{
 const a=resolveHistoricalLaneQuestion("What about Savannah?",question);
 assert(a!==null&&parseHistoricalLane(a)?.country==="Germany"&&parseHistoricalLane(a)?.port==="USSAV","port refinement lost scope");
 const b=resolveHistoricalLaneQuestion("Show 10 instead",a!);
 assert(b!==null&&parseHistoricalLane(b)?.limit===10&&parseHistoricalLane(b)?.port==="USSAV","limit refinement lost port");
 assert(!resolveHistoricalLaneQuestion("Only 10 by TEU",a!),"unsupported ranking accepted");
 assert(!resolveHistoricalLaneQuestion("What about Savannah?","Find companies in Texas"),"unrelated followup accepted");
});
