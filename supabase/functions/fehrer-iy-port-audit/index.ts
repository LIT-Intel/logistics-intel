import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {handlePreflight,json,requireUser,isUserAdmin} from "../_shared/auth.ts";
import {readImportYetiArrivalPort,validateAuditRequest} from "../_shared/fehrer_iy_port_audit.ts";
import {recordProviderUsage,updateProviderBalance} from "../_shared/provider_ledger.ts";
import {PROVIDERS,PROVIDER_OPERATIONS,TRIGGER_TYPES} from "../_shared/provider_operations.ts";

/**
 * Fehrer P0 controlled diagnostic; NEVER a customer-facing endpoint.
 * Disabled unless IY_PORT_BOL_AUDIT_ENABLED=true and invoked by a platform admin.
 * Max 3 known Fehrer BOLs/request, max 3 admin requests/day. Audits only:
 * no mutation of lit_unified_shipments or the port identity registry.
 */
Deno.serve(async(req:Request)=>{
 const preflight=handlePreflight(req);if(preflight)return preflight;
 if(req.method!=="POST")return json({ok:false,error:"method_not_allowed"},405);
 const auth=await requireUser(req);if(auth instanceof Response)return auth;
 const roles=await isUserAdmin(auth.admin,auth.user.id);
 if(!roles.isPlatformAdmin)return json({ok:false,error:"platform_admin_required"},403);
 if(Deno.env.get("IY_PORT_BOL_AUDIT_ENABLED")!=="true")
   return json({ok:false,error:"port_audit_disabled"},403);
 let payload:unknown;
 try {
   const text=await req.text();
   if(text.length>1000)return json({ok:false,error:"request_too_large"},413);
   payload=JSON.parse(text);
 }catch{return json({ok:false,error:"invalid_json"},400);}
 const request=validateAuditRequest(payload);
 if(!request)return json({ok:false,error:"invalid_audit_scope"},422);
 const apiKey=["IYApiKey","IY_DMA_API_KEY","IY_API_KEY","IMPORTYETI_API_KEY"]
   .map(k=>Deno.env.get(k)?.trim()).find(Boolean);
 if(!apiKey)return json({ok:false,error:"provider_not_configured"},503);
 const {data:eligible,error:queryError}=await auth.admin.from("lit_unified_shipments")
   .select("bol_number").eq("company_id",request.company_id)
   .in("bol_number",request.bol_numbers);
 if(queryError)return json({ok:false,error:"source_unavailable"},503);
 const valid=new Set((eligible??[]).map((r:{bol_number:string|null})=>r.bol_number?.toUpperCase()));
 if(request.bol_numbers.some(id=>!valid.has(id)))
   return json({ok:false,error:"bol_not_found_in_company"},404);

 const {data:quota,error:quotaError}=await auth.admin.rpc("check_rate_limit",{
   p_user_id:auth.user.id,p_endpoint:"fehrer-iy-port-audit",
   p_max_requests:3,p_window_minutes:1440,
 });
 if(quotaError || typeof quota!=="boolean")return json({ok:false,error:"quota_check_unavailable"},503);
 if(!quota)return json({ok:false,error:"audit_quota_exceeded"},429);

 const base=(Deno.env.get("IY_DMA_BASE_URL")??"https://data.importyeti.com/v1.0")
   .replace(/\/+$/,"");
 if(!/^https:\/\/data\.importyeti\.com\/v1\.0$/i.test(base))
   return json({ok:false,error:"unexpected_provider_host"},503);

 const results=[];
 for(const bolId of request.bol_numbers){
   let responseData:unknown=null,fromCache=false;
   const cacheKey="boldetail:"+bolId;
   const {data:cached,error:cacheError}=await auth.admin.from("lit_importyeti_cache")
     .select("response_data,expires_at").eq("cache_key",cacheKey).maybeSingle();
   if(cacheError)return json({ok:false,error:"cache_unavailable"},503);
   if(cached?.expires_at&&new Date(cached.expires_at).getTime()>Date.now()){
     responseData=cached.response_data;
     fromCache=true;
   }else{
     let response:Response;
     try {
       response=await fetch(base+"/bol/"+encodeURIComponent(bolId),{
         headers:{IYApiKey:apiKey,Accept:"application/json"},
         signal:AbortSignal.timeout(12000),
       });
     }catch{
       return json({ok:false,error:"provider_timeout",completed:results.length},503);
     }
     if(!response.ok){
       await recordProviderUsage(auth.admin,{
         provider:PROVIDERS.IMPORTYETI,operation:PROVIDER_OPERATIONS.DEEP_HISTORY,
         trigger_type:TRIGGER_TYPES.ADMIN,source:"fehrer-port-audit",
         user_id:auth.user.id,company_id:request.company_id,
         status:response.status===404?"not_found":"error",metadata:{bol_id:bolId},
         credits_consumed:null, // Conservative: upstream may charge even for unsuccessful lookups.
       });
       return json({ok:false,error:"provider_error",status:response.status,completed:results.length},503);
     }
     try{responseData=await response.json();}catch{
       return json({ok:false,error:"invalid_provider_payload",completed:results.length},502);
     }
     const envelope=responseData as {requestCost?:number;creditsRemaining?:number};
     const credits=Number(envelope?.requestCost);
     await recordProviderUsage(auth.admin,{
       provider:PROVIDERS.IMPORTYETI,operation:PROVIDER_OPERATIONS.DEEP_HISTORY,
       trigger_type:TRIGGER_TYPES.ADMIN,source:"fehrer-port-audit",
       user_id:auth.user.id,company_id:request.company_id,status:"success",
       credits_consumed:Number.isFinite(credits)&&credits>=0?credits:0.1,
       metadata:{bol_id:bolId},
     });
     if(typeof envelope?.creditsRemaining==="number")
       await updateProviderBalance(auth.admin,PROVIDERS.IMPORTYETI,envelope.creditsRemaining);
     const {error:cacheWriteError}=await auth.admin.from("lit_importyeti_cache").upsert({
       cache_key:cacheKey,endpoint:"bol/detail",params_hash:cacheKey,
       request_params:{bol_id:bolId},response_data:responseData,status_code:200,
       expires_at:new Date(Date.now()+7*86400000).toISOString(),
     },{onConflict:"cache_key"});
     if(cacheWriteError)console.warn("[fehrer-port-audit] cache write error",{code:cacheWriteError.code??null});
   }
   results.push({...readImportYetiArrivalPort(responseData,bolId),from_cache:fromCache});
 }
 return json({ok:true,read_only:true,company_id:request.company_id,
   results,verified_arrival_ports:0,
   note:"Provider-reported ports require authoritative port identity and exact BOL review before any validated backfill. No shipment rows were changed.",
 });
});
