import {PUBLIC_RESEARCH_USER_HOURLY_LIMIT,providerResearchError,workspaceWebResearchAllowed}
  from "./harvey_public_research_limits.ts";
const check=(condition:boolean,msg:string)=>{if(!condition)throw Error(msg);};

Deno.test("only explicitly listed orgs can trigger a chargeable research request",()=>{
 check(workspaceWebResearchAllowed("org1,org2","org2"),"listed org denied");
 for(const [raw,id] of [[null,"org1"],["","org1"],["org1","org10"],["org2","org1"],
   ["org1",null],["org1",""]]){
   check(!workspaceWebResearchAllowed(raw,id),"unlisted org authorized");
 }
});
Deno.test("upstream errors do not leak credentials or raw provider details",()=>{
 check(providerResearchError(429).http===429,"provider throttle must be retained");
 check(providerResearchError(401).error==="research_provider_unavailable","credential rejection leaked");
 check(providerResearchError(403).error==="research_provider_unavailable","provider denial leaked");
 check(providerResearchError(500).http===503,"provider outage not handled");
 check(PUBLIC_RESEARCH_USER_HOURLY_LIMIT===5,"unexpected paid lookup budget");
});
