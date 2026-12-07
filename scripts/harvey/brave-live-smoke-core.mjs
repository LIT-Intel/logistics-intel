/**
 * Safe live-smoke orchestration. No side effects until explicitly called.
 * Dependency injection makes all failure paths testable without credentials
 * or chargeable Brave provider requests.
 */
const DEFAULT_BASE="https://jkmrfiaefxwgbvftohrb.supabase.co";
export async function runBraveSmoke({fetchImpl=fetch,env=process.env,base=DEFAULT_BASE}={}){
  for(const key of ["LIT_BRAVE_TEST_EMAIL","LIT_BRAVE_TEST_PASSWORD","LIT_SUPABASE_PUBLISHABLE_KEY"])
    if(!env[key])throw Error("Missing protected CI secret: "+key);
  const apiKey=env.LIT_SUPABASE_PUBLISHABLE_KEY;
  const login=await fetchImpl(base+"/auth/v1/token?grant_type=password",{
    method:"POST",headers:{"Content-Type":"application/json",apikey:apiKey},
    body:JSON.stringify({email:env.LIT_BRAVE_TEST_EMAIL,password:env.LIT_BRAVE_TEST_PASSWORD}),
    signal:AbortSignal.timeout(15000),
  });
  if(!login.ok)throw Error("Test account auth failed HTTP "+login.status);
  const session=await login.json();
  if(typeof session?.access_token!=="string"||!session.access_token)
    throw Error("Test account missing authenticated access token");

  // A dedicated fixed query permits a reliable first miss and a second hit.
  // The operator must wait for cache TTL before rerunning the smoke.
  const query="Georgia logistics and freight terminal expansion news";
  async function research(){
    const response=await fetchImpl(base+"/functions/v1/harvey-public-research",{
      method:"POST",
      headers:{authorization:"Bearer "+session.access_token,apikey:apiKey,
        "content-type":"application/json"},
      body:JSON.stringify({question:query}),
      signal:AbortSignal.timeout(20000),
    });
    const body=await response.json().catch(()=>({}));
    if(!response.ok||body?.ok!==true){
      const safeCodes=new Set(["public_research_not_enabled",
        "active_organization_required","research_provider_unavailable",
        "public_research_limit_unavailable","public_research_rate_limited",
        "research_provider_rate_limited","research_provider_timeout",
        "research_provider_invalid_response"]);
      throw Error("Live Brave research failed HTTP "+response.status+": "+
        (safeCodes.has(body?.error)?body.error:"unexpected_error"));
    }
    if(body.mode!=="public_web_research" || body.evidence_class!=="unverified_public_web" ||
       body.read_only!==true || !Array.isArray(body.sources))
      throw Error("Research source contract invalid");
    if(body.sources.length===0||body.sources.length>6)
      throw Error("Expected 1 to 6 usable public source records");
    for(const source of body.sources){
      let url;try{url=new URL(source.url)}catch{throw Error("Invalid source URL");}
      if(url.protocol!=="https:" || url.username || url.password || !source.title)
        throw Error("Invalid public source citation");
    }
    return body;
  }

  const first=await research();
  if(first.cache_hit!==false)
    throw Error("Initial request was cached; wait for 15-minute TTL before live verification");
  const second=await research();
  if(second.cache_hit!==true)
    throw Error("Second request was not served from cache");
  if(JSON.stringify(first.sources)!==JSON.stringify(second.sources))
    throw Error("Cached source evidence changed unexpectedly");
  return {status:"PASS",source_count:first.sources.length,
    first_cache_hit:false,second_cache_hit:true,source_class:first.evidence_class};
}
