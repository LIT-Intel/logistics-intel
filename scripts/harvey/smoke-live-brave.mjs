#!/usr/bin/env node
/**
 * Manually triggered, opt-in live Brave smoke test.
 * Requires protected CI secrets: LIT_BRAVE_TEST_EMAIL, LIT_BRAVE_TEST_PASSWORD,
 * LIT_SUPABASE_PUBLISHABLE_KEY. Never logs credentials or the access token.
 * The test organization must be explicitly allowlisted on the Edge Function.
 * This script does NOT change feature flags, membership, secrets or quotas.
 */
const base="https://jkmrfiaefxwgbvftohrb.supabase.co";
const vars=["LIT_BRAVE_TEST_EMAIL","LIT_BRAVE_TEST_PASSWORD","LIT_SUPABASE_PUBLISHABLE_KEY"];
for(const name of vars)if(!process.env[name])throw Error("Missing protected CI secret: "+name);
const key=process.env.LIT_SUPABASE_PUBLISHABLE_KEY;
const auth=await fetch(base+"/auth/v1/token?grant_type=password",{
  method:"POST",
  headers:{"Content-Type":"application/json",apikey:key},
  body:JSON.stringify({
    email:process.env.LIT_BRAVE_TEST_EMAIL,
    password:process.env.LIT_BRAVE_TEST_PASSWORD,
  }),
  signal:AbortSignal.timeout(15000),
});
if(!auth.ok)throw Error("Test account auth failed; HTTP "+auth.status+" (no credentials logged)");
const session=await auth.json();
if(typeof session.access_token!=="string"||!session.access_token)throw Error("No valid test access token");
const query="Georgia logistics and freight terminal expansion news";
async function search(){
  const res=await fetch(base+"/functions/v1/harvey-public-research",{
    method:"POST",
    headers:{
      authorization:"Bearer "+session.access_token,apikey:key,
      "content-type":"application/json",
    },
    body:JSON.stringify({question:query}),
    signal:AbortSignal.timeout(20000),
  });
  const body=await res.json().catch(()=>({}));
  if(!res.ok||body.ok!==true){
    const allowedErrors=new Set(["public_research_not_enabled",
      "active_organization_required","research_provider_unavailable",
      "public_research_limit_unavailable","public_research_rate_limited",
      "research_provider_rate_limited","research_provider_timeout",
      "research_provider_invalid_response"]);
    const safe=allowedErrors.has(body.error)?body.error:"unexpected_error";
    throw Error("Live Brave research failed HTTP "+res.status+": "+safe);
  }
  if(body.mode!=="public_web_research"||body.evidence_class!=="unverified_public_web"
     ||!Array.isArray(body.sources)||body.read_only!==true)
    throw Error("Research source contract invalid");
  if(!body.sources.length)throw Error("Provider returned zero usable HTTPS source records");
  for(const source of body.sources){
    let url;try{url=new URL(source.url)}catch{throw Error("Invalid returned source URL")}
    if(url.protocol!=="https:")throw Error("Non-HTTPS public source returned");
    if(!source.title)throw Error("Missing source title");
  }
  return body;
}
const first=await search();
if(first.cache_hit!==false)throw Error("Initial search was cached; cannot verify live provider. Re-run after 15-minute TTL.");
const second=await search();
if(second.cache_hit!==true)throw Error("Second identical request was not cached");
if(JSON.stringify(first.sources)!==JSON.stringify(second.sources))
  throw Error("Cached source list differed from original response");
console.log(JSON.stringify({
  status:"PASS",source_count:first.sources.length,first_cache_hit:first.cache_hit,
  second_cache_hit:second.cache_hit,source_class:first.evidence_class,
  check:"live authenticated Brave research and tenant scoped cache",
}));
