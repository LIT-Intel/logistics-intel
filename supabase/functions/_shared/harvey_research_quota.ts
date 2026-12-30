/** Existing service-role-only atomic counter, with separate scope keys.
 * These are request safety ceilings, not subscription credit debits.
 * No user controlled limit, org ID, scope or key may reach this helper.
 */
export async function reserveHarveyResearchQuota(admin:any,userId:string,orgId:string,kind:"web"|"lit"){
 if(!userId||!orgId)return false;
 const ceiling=kind==="web"?{user:10,org:60}:{user:60,org:300};
 try{
  const user=await admin.rpc("check_anon_rate_limit",{p_scope:"harvey-"+kind+"-user",p_key:userId,p_magnet:"",p_limit:ceiling.user,p_window_secs:3600});
  if(user.error||user.data!==true)return false;
  const org=await admin.rpc("check_anon_rate_limit",{p_scope:"harvey-"+kind+"-org",p_key:orgId,p_magnet:"",p_limit:ceiling.org,p_window_secs:3600});
  return !org.error&&org.data===true;
 }catch{return false;}
}
