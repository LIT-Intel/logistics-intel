import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {handlePreflight,json,requireUser} from "../_shared/auth.ts";
import {resolveHarveyShipmentGate} from "../_shared/harvey_shipment_gate.ts";
import {parseCompanyEvidenceQuery} from "../_shared/harvey_company_evidence_query.ts";

/**
 * Read-only alternative to browser-direct raw shipment and historical-port
 * table access. Gated on ACTIVE membership, current subscription, explicit
 * plan entitlement and feature rollout. This is intentionally disabled
 * while the migration/plan entitlement is unprovisioned.
 */
Deno.serve(async(req:Request)=>{
 const preflight=handlePreflight(req);
 if(preflight)return preflight;
 if(req.method!=="POST")return json({ok:false,error:"method_not_allowed"},405);
 const auth=await requireUser(req);
 if(auth instanceof Response)return auth;

 let body:unknown;
 try {
   const input=await req.text();
   if(input.length>1400)return json({ok:false,error:"request_too_large"},413);
   body=JSON.parse(input);
 }catch {return json({ok:false,error:"invalid_json"},400);}
 const q=parseCompanyEvidenceQuery(body);
 if(!q)return json({ok:false,error:"invalid_query"},422);

 const gate=await resolveHarveyShipmentGate(auth.admin,auth.user.id,q.orgId);
 if(!gate.activeOrg||!gate.entitled||!gate.featureEnabled)
   return json({ok:false,error:"shipment_evidence_not_authorized"},403);

 const table=q.kind==="bols"?"lit_unified_shipments":"lit_company_port_lanes";
 const columns=q.kind==="bols"
   ? "id,bol_number,house_bol,master_bol,bol_date,scac,carrier_name,shipper_name,origin_country,origin_country_code,destination_country_code,origin_port,destination_port,hs_code,product_description,container_count,teu,weight_kg,lcl,load_type,shipping_cost_usd,container_type,transport_mode,ingest_source"
   : "exit_port,exit_port_country,entry_port,entry_port_code,entry_port_region,shipments,weight_kg,teu,updated_at";
 let query=auth.admin.from(table).select(columns).eq("company_id",q.companyKey);
 if(q.kind==="bols") {
   // Stable sorting protects pagination from tie-date displacement.
   query=query.order("bol_date",{ascending:q.sort==="asc"}).order("id",{ascending:q.sort==="asc"});
 } else {
   query=query.order("entry_port",{ascending:true}).order("exit_port",{ascending:true});
 }
 const {data,error}=await query.range(q.offset,q.offset+q.limit);
 if(error){
   console.error("[harvey-company-evidence] source query failed",{kind:q.kind,code:error.code??null});
   return json({ok:false,error:"evidence_query_unavailable"},503);
 }
 const rows=(data??[]).slice(0,q.limit);
 return json({
   ok:true,kind:q.kind,company_key:q.companyKey,
   rows,returned:rows.length,has_more:(data??[]).length>q.limit,
   next_offset:(data??[]).length>q.limit?q.offset+q.limit:null,
   source:table,read_only:true,
   disclaimer:"Source records are not independent proof of shipment totals, TEU, transport mode or the reporting period.",
 });
});
