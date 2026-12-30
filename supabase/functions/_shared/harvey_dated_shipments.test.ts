import {executeDatedShipmentEvidence,validateDatedShipmentRequest} from "./harvey_dated_shipments.ts";
const assert=(ok:boolean,message:string)=>{if(!ok)throw Error(message)};
const request={companyKey:"spanx",from:"2026-01-01",toExclusive:"2026-04-01",limit:2};
const today=new Date("2026-12-04T00:00:00Z");
Deno.test("rejects invalid date ranges and untrusted company keys",()=>{
  assert(validateDatedShipmentRequest(request,today),"valid request rejected");
  for(const bad of [
    {...request,from:"2026-02-30"}, {...request,toExclusive:"2025-12-31"},
    {...request,toExclusive:"2027-01-01"}, {...request,limit:26},
    {...request,companyKey:"company/other"}, {...request,companyKey:"%"},
    {...request,from:"2025-01-01",toExclusive:"2026-04-01"}
  ])assert(!validateDatedShipmentRequest(bad,today),"invalid query was accepted: "+JSON.stringify(bad));
});
Deno.test("denies all database access without explicit server entitlements",async()=>{
  let touched=false;
  const client={from:()=>{touched=true;throw Error("must not query")}};
  for(const access of [
    {activeOrg:false,entitled:true,featureEnabled:true},
    {activeOrg:true,entitled:false,featureEnabled:true},
    {activeOrg:true,entitled:true,featureEnabled:false},
  ]){
    const result:any=await executeDatedShipmentEvidence(client,request,access,today);
    assert(!result.ok && result.error==="shipment_evidence_not_authorized","missing denial");
  }
  assert(!touched,"unauthorized request reached database");
});
Deno.test("bounded dated BOLs preserve null metrics and provenance",async()=>{
  const events:string[]=[];
  const chain:any={
    select(v:string){events.push("select:"+v);return this},
    eq(k:string,v:string){events.push("eq:"+k+"="+v);return this},
    gte(k:string,v:string){events.push("gte:"+k+"="+v);return this},
    lt(k:string,v:string){events.push("lt:"+k+"="+v);return this},
    order(){return this},
    async limit(n:number){events.push("limit:"+n);return {error:null,data:[
      {id:"a",company_id:"spanx",bol_number:"BOL-1",bol_date:"2026-03-12T00:00:00Z",origin_port:"Shanghai",destination_port:"Savannah",teu:null,transport_mode:"ocean",ingest_source:"snapshot"},
      {id:"b",company_id:"spanx",bol_number:null,bol_date:"2026-03-01T00:00:00Z",origin_port:null,destination_port:null,teu:2,transport_mode:null,ingest_source:"snapshot"},
      {id:"c",company_id:"spanx",bol_number:null,bol_date:"2026-02-01T00:00:00Z",teu:1}
    ]}},
  };
  const result:any=await executeDatedShipmentEvidence({from:(t:string)=>{events.push("table:"+t);return chain}},request,
    {activeOrg:true,entitled:true,featureEnabled:true},today);
  assert(result.ok && result.returned===2 && result.truncated,"bounded page mismatch");
  assert(result.rows[0].reported_teu===null,"null TEU turned into zero");
  assert(result.rows[0].destination_port===null && result.rows[0].reported_destination_location==="Savannah","unverified source location mislabeled as a port");
  assert(result.rows[0].origin_port===null && result.rows[0].reported_origin_location==="Shanghai","unverified origin location mislabeled as a port");
  assert(events.includes("eq:ingest_source=snapshot"),"historical arrival-date rows were not excluded");
  assert(result.evidence.excluded_ingest_sources.includes("history"),"history exclusion not disclosed");
  assert(result.rows[0].ingest_source==="snapshot","missing source");
  assert(result.result_count===null && result.result_set_id===null,"invented total");
  assert(events.includes("table:lit_unified_shipments") && events.includes("eq:company_id=spanx")
    && events.includes("gte:bol_date=2026-01-01T00:00:00Z") &&
    events.includes("lt:bol_date=2026-04-01T00:00:00Z") && events.includes("limit:3"),"query not bounded");
});
Deno.test("database errors fail closed",async()=>{
  const chain:any={select(){return this},eq(){return this},gte(){return this},lt(){return this},order(){return this},
    async limit(){return {data:null,error:{message:"private details"}}}};
  const r:any=await executeDatedShipmentEvidence({from:()=>chain},request,{activeOrg:true,entitled:true,featureEnabled:true},today);
  assert(!r.ok && r.error==="shipment_evidence_query_failed","database details leaked");
});

Deno.test("does not include history rows mislabeled with arrival dates",async()=>{
 const chain:any={select(){return this},eq(){return this},gte(){return this},lt(){return this},order(){return this},
  async limit(){return {error:null,data:[
    {id:"history1",company_id:"spanx",bol_date:"2026-02-03T00:00:00Z",ingest_source:"history",teu:8},
    {id:"snapshot1",company_id:"spanx",bol_date:"2026-02-02T00:00:00Z",ingest_source:"snapshot",teu:null}
  ]}}};
 const out:any=await executeDatedShipmentEvidence({from:()=>chain},request,{activeOrg:true,entitled:true,featureEnabled:true},today);
 assert(out.returned===1 && out.rows[0].source_record_id==="snapshot1","history arrival date surfaced as BOL");
});
