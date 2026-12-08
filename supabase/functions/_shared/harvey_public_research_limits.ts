/** Pure, fail-closed Harvey public-web rollout checks. */
export const PUBLIC_RESEARCH_USER_HOURLY_LIMIT = 5;

export function workspaceWebResearchAllowed(rawAllowlist:unknown, orgId:unknown):boolean {
  if(typeof rawAllowlist!=="string" || typeof orgId!=="string" || !orgId.trim())return false;
  const eligible=new Set(rawAllowlist.split(",").map(x=>x.trim()).filter(Boolean));
  return eligible.has(orgId);
}

export function providerResearchError(status:number):{error:string;http:number} {
  if(status===429)return {error:"research_provider_rate_limited",http:429};
  if(status===401||status===403)return {error:"research_provider_unavailable",http:503};
  return {error:"research_provider_error",http:503};
}
