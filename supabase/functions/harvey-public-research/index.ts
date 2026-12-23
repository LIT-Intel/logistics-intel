import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { handlePreflight, json, requireUser } from "../_shared/auth.ts";
import { resolveHarveyShipmentGate } from "../_shared/harvey_shipment_gate.ts";
import { normalizeBraveWeb, researchQuery } from "../_shared/harvey_brave_sources.ts";

/**
 * An explicitly user-initiated, read-only public research tool for Pulse.
 * Disabled unless the harvey_brave_research_v1 feature flag is enabled.
 * No automatic email, CRM writes, paid shipment ingestion, or web-page fetch.
 */
Deno.serve(async(req:Request)=>{
  const preflight=handlePreflight(req);
  if(preflight)return preflight;
  if(req.method!=="POST")return json({ok:false,error:"method_not_allowed"},405);
  const auth=await requireUser(req);
  if(auth instanceof Response)return auth;
  const {data:member,error:memberError}=await auth.admin.from("org_members")
    .select("org_id").eq("user_id",auth.user.id).eq("status","active").limit(1).maybeSingle();
  if(memberError||!member?.org_id)return json({ok:false,error:"active_organization_required"},403);

  const {data:flag,error:flagError}=await auth.admin.from("lit_feature_flags")
    .select("global_kill,rollout").eq("key","harvey_brave_research_v1").maybeSingle();
  if(flagError||!flag||flag.global_kill!==false||Number(flag.rollout)!==100)
    return json({ok:false,error:"public_research_not_enabled"},403);

  let input:unknown;
  try{
    const body=await req.text();
    if(body.length>1200)return json({ok:false,error:"request_too_large"},413);
    input=JSON.parse(body);
  } catch {return json({ok:false,error:"invalid_json"},400);}
  const question=researchQuery((input as {question?:unknown}|null)?.question);
  if(!question)return json({ok:false,error:"invalid_question"},400);

  // The browser is not an authorization boundary. Require the existing
  // plan entitlement and persistent rate check before any paid request.
  const gate=await resolveHarveyShipmentGate(auth.admin,auth.user.id,member.org_id,{feature:"pulse_explorer_v1",flag:"harvey_brave_research_v1"});
  if(!gate.activeOrg||!gate.entitled||!gate.featureEnabled)
    return json({ok:false,error:"public_research_not_entitled"},403);
  const ent=await auth.admin.rpc("get_entitlements",{p_org_id:member.org_id,p_user_id:auth.user.id});
  const cap=ent.data?.limits?.pulse_ai;
  const entitled=ent.data?.features?.pulse_explorer_v1===true && (cap===null&&ent.data?.plan==="enterprise" || typeof cap==="number"&&cap>0);
  if(ent.error||!entitled)
    return json({ok:false,error:"public_research_not_entitled"},403);
  const apiKey=Deno.env.get("LIT_SEARCH_API");
  if(!apiKey)return json({ok:false,error:"research_provider_unavailable"},503);
  const rate=await auth.admin.rpc("check_rate_limit",{p_user_id:auth.user.id,p_endpoint:"harvey-public-research",p_max_requests:10,p_window_minutes:60});
  if(rate.error||rate.data!==true)return json({ok:false,error:"public_research_rate_limited"},429);
  const params=new URLSearchParams({q:question,count:"6",search_lang:"en",country:"us"});
  let response:Response;
  try{
    response=await fetch("https://api.search.brave.com/res/v1/web/search?"+params.toString(),{
      method:"GET",
      headers:{"X-Subscription-Token":apiKey,Accept:"application/json"},
      redirect:"error",signal:AbortSignal.timeout(9000),
    });
  }catch{return json({ok:false,error:"research_provider_timeout"},503);}
  if(!response.ok)return json({ok:false,error:"research_provider_error",provider_status:response.status},503);
  let raw:unknown;
  try{raw=await response.json();}catch{return json({ok:false,error:"research_provider_invalid_response"},502);}
  const sources=normalizeBraveWeb(raw);
  return json({
    ok:true,mode:"public_web_research",query:question,
    as_of:new Date().toISOString(),sources,
    summary:sources.length
      ? "I found "+sources.length+" public sources that may help answer your question. Review the linked evidence before treating any claim as verified freight activity."
      : "I couldn't find usable public sources for this search. Try a company name, place, or a narrower question.",
    evidence_class:"unverified_public_web",
    limitations:["Public-web mentions are not proof of shipment volumes, active customers, current carrier contracts, or freight movement."],
    suggested_next_steps:["Compare these sources against the company's LIT shipment profile","Narrow the search by company, location or freight mode"],
    read_only:true,
  });
});
