import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { handlePreflight, json, requireUser } from "../_shared/auth.ts";
import { normalizeBraveWeb, researchQuery } from "../_shared/harvey_brave_sources.ts";
import {workspaceWebResearchAllowed, providerResearchError, PUBLIC_RESEARCH_USER_HOURLY_LIMIT} from "../_shared/harvey_public_research_limits.ts";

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
    .select("org_id").eq("user_id",auth.user.id).eq("status","active")
    .order("joined_at",{ascending:true}).limit(1).maybeSingle();
  if(memberError||!member?.org_id)return json({ok:false,error:"active_organization_required"},403);

  const {data:flag,error:flagError}=await auth.admin.from("lit_feature_flags")
    .select("global_kill,rollout").eq("key","harvey_brave_research_v1").maybeSingle();
  if(flagError||!flag||flag.global_kill!==false||Number(flag.rollout)!==100)
    return json({ok:false,error:"public_research_not_enabled"},403);

  // No public rollout until an operator explicitly names eligible workspaces.
  // The allowlist is server-only; never expose it or infer permission from JWT user metadata.
  if(!workspaceWebResearchAllowed(Deno.env.get("HARVEY_BRAVE_ALLOWED_ORGS"),member.org_id))
    return json({ok:false,error:"public_research_not_enabled"},403);

  let input:unknown;
  try{
    const body=await req.text();
    if(body.length>1200)return json({ok:false,error:"request_too_large"},413);
    input=JSON.parse(body);
  } catch {return json({ok:false,error:"invalid_json"},400);}
  const question=researchQuery((input as {question?:unknown}|null)?.question);
  if(!question)return json({ok:false,error:"invalid_question"},400);

  const apiKey=Deno.env.get("LIT_SEARCH_API");
  if(!apiKey)return json({ok:false,error:"research_provider_unavailable"},503);
  // Cached public-web responses avoid a second chargeable Brave request.
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(question.toLowerCase()));
  const queryHash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
  const {data:cached,error:cacheError}=await auth.admin.rpc("lit_harvey_brave_cache_get",{
    p_org_id:member.org_id,p_query_sha256:queryHash,
  });
  // Missing cache RPC (pending migration) must never trigger a paid fallback.
  if(cacheError)return json({ok:false,error:"public_research_limit_unavailable"},503);
  if(cached && typeof cached==="object" &&
      cached.mode==="public_web_research" && Array.isArray(cached.sources))
    return json({...cached,cache_hit:true});
  // Reserve per-user capacity before any chargeable provider request.
  // Existing check_rate_limit RPC is a best-effort limiter; do not enable
  // broad production rollout until atomic org quotas and caching are available.
  const {data:allowed,error:quotaError}=await auth.admin.rpc("check_rate_limit",{
    p_user_id:auth.user.id,
    p_endpoint:"harvey-public-research",
    p_max_requests:PUBLIC_RESEARCH_USER_HOURLY_LIMIT,
    p_window_minutes:60,
  });
  if(quotaError || typeof allowed!=="boolean")
    return json({ok:false,error:"public_research_limit_unavailable"},503);
  if(!allowed)return json({ok:false,error:"public_research_rate_limited"},429);
  // Organization-wide paid lookup budget: the RPC performs an atomic
  // INSERT ... ON CONFLICT UPDATE with a restrictive WHERE clause.
  // Until its reviewed migration is applied, an unknown RPC fails closed.
  const {data:orgAllowed,error:orgQuotaError}=await auth.admin.rpc(
    "lit_reserve_harvey_brave_org_budget",{
      p_org_id:member.org_id,p_user_id:auth.user.id,p_daily_cap:25,
    });
  if(orgQuotaError || typeof orgAllowed!=="boolean")
    return json({ok:false,error:"public_research_limit_unavailable"},503);
  if(!orgAllowed)
    return json({ok:false,error:"public_research_rate_limited"},429);
  const params=new URLSearchParams({q:question,count:"6",search_lang:"en",country:"us"});
  let response:Response;
  try{
    response=await fetch("https://api.search.brave.com/res/v1/web/search?"+params.toString(),{
      method:"GET",
      headers:{"X-Subscription-Token":apiKey,Accept:"application/json"},
      redirect:"error",signal:AbortSignal.timeout(9000),
    });
  }catch{return json({ok:false,error:"research_provider_timeout"},503);}
  if(!response.ok){
    const failure=providerResearchError(response.status);
    return json({ok:false,error:failure.error},failure.http);
  }
  let raw:unknown;
  try{raw=await response.json();}catch{return json({ok:false,error:"research_provider_invalid_response"},502);}
  const sources=normalizeBraveWeb(raw);
  const payload={
    ok:true,mode:"public_web_research",query:question,
    as_of:new Date().toISOString(),sources,
    summary:sources.length
      ? "I found "+sources.length+" public sources that may help answer your question. Review the linked evidence before treating any claim as verified freight activity."
      : "I couldn't find usable public sources for this search. Try a company name, place, or a narrower question.",
    evidence_class:"unverified_public_web",
    limitations:["Public-web mentions are not proof of shipment volumes, active customers, current carrier contracts, or freight movement."],
    suggested_next_steps:["Compare these sources against the company's LIT shipment profile","Narrow the search by company, location or freight mode"],
    read_only:true,
  };
  const {error:cacheWriteError}=await auth.admin.rpc("lit_harvey_brave_cache_put",{
    p_org_id:member.org_id,p_query_sha256:queryHash,p_response:payload,
  });
  if(cacheWriteError)
    console.error("[harvey-public-research] cache_write_failed",{code:cacheWriteError.code??null});
  return json({...payload,cache_hit:false});
});
