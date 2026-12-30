import {test} from "node:test";
import assert from "node:assert/strict";
import {batchSpec,requestSpec,capture,validateStageCredentials} from "./capture-staging-evals.mjs";
test("bounded eval batches; fixed isolated host and read-only action",()=>{
 assert.throws(()=>batchSpec(0,1000,"lit"));assert.throws(()=>batchSpec(0,6,"brave"));
 const r=requestSpec("lit","Find companies","test-token","test-anon");assert.match(r.url,/^https:\/\/euotiybwjzcjaytmpsyz\.supabase\.co\//);assert.equal(JSON.parse(r.options.body).action,"research_search");assert.equal(r.options.redirect,"error");
 assert.equal(JSON.parse(requestSpec("brave","Official public source","test-token","test-anon").options.body).question,"Official public source");
});
test("rate denial stops after the first actual response, never auto retries",async()=>{
 let count=0;const r=await capture({scenarios:[{id:"one",question:"First"},{id:"two",question:"Second"}],kind:"lit",token:"test-token",anonKey:"test-anon",fetcher:async()=>{count++;return new Response(JSON.stringify({ok:false,error:"rate_limited"}),{status:429})}});
 assert.equal(count,1);assert.equal(r.length,1);assert.equal(r[0].halted,true);assert.equal(r[0].status,429);
 assert.doesNotMatch(JSON.stringify(r),/test-token|test-anon/);
});
test("unexpected side effect halts the read-only test",async()=>{
 const r=await capture({scenarios:[{id:"one",question:"First"},{id:"two",question:"Second"}],kind:"lit",token:"t",anonKey:"a",fetcher:async()=>new Response(JSON.stringify({crm_actions_executed:true}),{status:200})});assert.equal(r.length,1);assert.equal(r[0].halted,true);
});

test("rejects a production or expired login before sending any request",()=>{
 const j=x=>"e30."+Buffer.from(JSON.stringify(x)).toString("base64url")+".signature";const now=Date.now();const p={iss:"https://euotiybwjzcjaytmpsyz.supabase.co/auth/v1",role:"authenticated",sub:"test",exp:Math.floor(now/1000)+60};const k=j({ref:"euotiybwjzcjaytmpsyz",role:"anon"});assert.doesNotThrow(()=>validateStageCredentials(j(p),k,now));assert.throws(()=>validateStageCredentials(j({...p,iss:"https://jkmrfiaefxwgbvftohrb.supabase.co/auth/v1"}),k,now));assert.throws(()=>validateStageCredentials(j({...p,exp:0}),k,now));
});
