import {HARVEY_SHIPMENT_FEATURE,resolveHarveyShipmentGate} from "./harvey_shipment_gate.ts";
const check=(ok:boolean,msg:string)=>{if(!ok)throw Error(msg)};
const admin=(membership:any,ent:any,flag:any,
 subscription:any={data:{status:"active",organization_id:"org-1",expires_at:null,trial_ends_at:null},error:null},
 orgSubscription:any={data:[],error:null})=>{
 const calls:string[]=[];
 const mk=(response:any,table:string)=>({
   select(){return this},
   eq(k:string,v:string){calls.push(k+":"+v);return this},
   in(k:string,v:any[]){calls.push("in:"+k+"="+v.join(","));return this},
   async maybeSingle(){return response},
   async limit(n:number){calls.push("limit:"+n);return orgSubscription},
 });
 return {calls,client:{
   from(table:string){calls.push("table:"+table);
    return mk(table==="org_members"?membership:table==="subscriptions"?subscription:flag,table)},
   rpc(name:string,args:any){calls.push("rpc:"+name);calls.push("args:"+JSON.stringify(args));return Promise.resolve(ent)},
 }};
};
const ID="user-1",ORG="org-1";
Deno.test("unauthenticated or inactive membership never reads other access tables",async()=>{
 const a=admin({data:null,error:null},{data:{features:{[HARVEY_SHIPMENT_FEATURE]:true}},error:null},{data:{global_kill:false,rollout:100},error:null});
 const result=await resolveHarveyShipmentGate(a.client,ID,ORG);
 check(!result.activeOrg && !result.entitled && !result.featureEnabled,"unverified member granted access");
 check(!a.calls.includes("rpc:get_entitlements"),"queried entitlements for nonmember");
});
Deno.test("missing plan feature fails closed despite permissive search access",async()=>{
 const a=admin({data:{org_id:ORG},error:null},{data:{features:{search_access:true}},error:null},{data:{global_kill:false,rollout:100},error:null});
 const result=await resolveHarveyShipmentGate(a.client,ID,ORG);
 check(result.activeOrg && !result.entitled,"search_access incorrectly granted premium evidence");
});
Deno.test("requires plan feature true and explicit full rollout",async()=>{
 for(const flag of [{data:null,error:null},{data:{global_kill:true,rollout:100},error:null},{data:{global_kill:false,rollout:50},error:null}]){
   const a=admin({data:{org_id:ORG},error:null},{data:{features:{[HARVEY_SHIPMENT_FEATURE]:true}},error:null},flag);
   const r=await resolveHarveyShipmentGate(a.client,ID,ORG);
   check(!r.featureEnabled,"off/partial flag opened gate");
 }
 const a=admin({data:{org_id:ORG},error:null},{data:{features:{[HARVEY_SHIPMENT_FEATURE]:true}},error:null},{data:{global_kill:false,rollout:100},error:null});
 const r=await resolveHarveyShipmentGate(a.client,ID,ORG);
 check(r.activeOrg && r.entitled && r.featureEnabled,"fully provisioned access rejected");
 check(a.calls.includes("rpc:get_entitlements"),"canonical entitlement RPC not called");
});
Deno.test("RPC errors fail closed",async()=>{
 const a=admin({data:{org_id:ORG},error:null},{data:null,error:{message:"failed"}},{data:{global_kill:false,rollout:100},error:null});
 const r=await resolveHarveyShipmentGate(a.client,ID,ORG);
 check(!r.entitled && !r.featureEnabled,"RPC failure granted access");
});

Deno.test("expired, cancelled, wrong-org and missing billing deny shipment access",async()=>{
 const ent={data:{features:{[HARVEY_SHIPMENT_FEATURE]:true}},error:null};
 const flag={data:{global_kill:false,rollout:100},error:null};
 for(const sub of [
  {data:null,error:null},
  {data:{status:"expired",organization_id:ORG},error:null},
  {data:{status:"cancelled",organization_id:ORG},error:null},
  {data:{status:"active",organization_id:"another-org"},error:null},
  {data:{status:"active",organization_id:ORG,expires_at:"2020-01-01T00:00:00Z"},error:null},
  {data:{status:"trialing",organization_id:ORG,trial_ends_at:"2020-01-01T00:00:00Z"},error:null},
  {data:null,error:{message:"billing service unavailable"}}
 ]) {
  const a=admin({data:{org_id:ORG},error:null},ent,flag,sub);
  const r=await resolveHarveyShipmentGate(a.client,ID,ORG);
  check(!r.activeOrg&&!r.entitled&&!r.featureEnabled,"non-current billing granted access");
  check(!a.calls.includes("rpc:get_entitlements"),"bypassed billing check");
 }
});

Deno.test("invited active team members may use only their own org's active billing",async()=>{
 const feature={data:{features:{[HARVEY_SHIPMENT_FEATURE]:true}},error:null};
 const flag={data:{global_kill:false,rollout:100},error:null};
 const noOwn={data:null,error:null};
 const matching={data:[{status:"active",organization_id:ORG,expires_at:null}],error:null};
 const a=admin({data:{org_id:ORG},error:null},feature,flag,noOwn,matching);
 const good=await resolveHarveyShipmentGate(a.client,ID,ORG);
 check(good.activeOrg&&good.entitled&&good.featureEnabled,"valid org billing rejected");
 check(a.calls.includes("organization_id:"+ORG),"org-scoped billing was not checked");
 const wrong=admin({data:{org_id:ORG},error:null},feature,flag,noOwn,
  {data:[{status:"active",organization_id:"another-org"}],error:null});
 const denied=await resolveHarveyShipmentGate(wrong.client,ID,ORG);
 check(!denied.entitled&&!denied.featureEnabled,"other org billed member gained access");
});
