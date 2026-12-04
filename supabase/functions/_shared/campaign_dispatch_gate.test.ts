import { isCampaignDispatchable } from "./campaign_dispatch_gate.ts";
const assert=(v:boolean,m:string)=>{if(!v)throw new Error(m)};
for (const [status, expected] of [
 ["active",true],["paused",false],["draft",false],["archived",false],
 ["completed",false],["",false],
] as const) {
 Deno.test("dispatch requires explicit active status: "+(status||"missing"),()=>{
  assert(isCampaignDispatchable({id:"x",status})===expected,"incorrect gate");
 });
}
Deno.test("sample campaigns can never dispatch even if wrongly activated",()=>{
 assert(!isCampaignDispatchable({id:"x",status:"active",is_sample:true}),"sample leaked");
});
Deno.test("Harvey-managed campaigns cannot enter customer dispatcher",()=>{
 assert(!isCampaignDispatchable({id:"x",status:"active",metrics:{internal_agent:"harvey"}}),"internal agent leaked");
});
Deno.test("no campaign metadata is fail closed",()=>{
 assert(!isCampaignDispatchable({id:"x"}),"unset campaign leaked");
});
