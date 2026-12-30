import {reserveHarveyResearchQuota} from "./harvey_research_quota.ts";
const assert=(v:unknown,m:string)=>{if(!v)throw new Error(m)};
Deno.test("quota reserves user and workspace independently before paid requests",async()=>{
 const calls:any[]=[];const admin={rpc:(name:string,args:any)=>{calls.push({name,...args});return Promise.resolve({data:true,error:null})}};
 assert(await reserveHarveyResearchQuota(admin,"user","org","web"),"allowed");
 assert(calls.length===2&&calls[0].name==="check_anon_rate_limit"&&calls[0].p_scope==="harvey-web-user"&&calls[0].p_key==="user"&&calls[0].p_limit===10&&calls[1].p_scope==="harvey-web-org"&&calls[1].p_key==="org"&&calls[1].p_limit===60,"independent fixed counters");
});
Deno.test("quota denial or RPC error prevents provider call",async()=>{
 let n=0;const denied={rpc:()=>{n++;return Promise.resolve({data:false,error:null})}};
 assert(!(await reserveHarveyResearchQuota(denied,"user","org","web"))&&n===1,"user exceeded");
 const orgDenied={rpc:(_name:string,args:any)=>Promise.resolve({data:args.p_scope.endsWith("user"),error:null})};
 assert(!(await reserveHarveyResearchQuota(orgDenied,"user","org","web")),"org exceeded");
 assert(!(await reserveHarveyResearchQuota({rpc:()=>Promise.reject(new Error("outage"))},"user","org","lit")),"outage fail closed");
});
