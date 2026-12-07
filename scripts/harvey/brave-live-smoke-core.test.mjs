import test from "node:test";
import assert from "node:assert/strict";
import {runBraveSmoke} from "./brave-live-smoke-core.mjs";
const env={LIT_BRAVE_TEST_EMAIL:"test@example.invalid",LIT_BRAVE_TEST_PASSWORD:"fake",LIT_SUPABASE_PUBLISHABLE_KEY:"fake-key"};
const make=(body,status=200)=>({ok:status>=200&&status<300,status,async json(){return body;}});
const sources=[{title:"Example freight article",url:"https://example.org/freight",description:"source"}];
const hit=(cache_hit)=>make({ok:true,mode:"public_web_research",evidence_class:"unverified_public_web",
 read_only:true,cache_hit,sources});
function harness(responses){
 const calls=[];
 const fetchImpl=async(url,opts)=>{
  calls.push({url,opts});
  const next=responses.shift();
  if(!next)throw Error("Unexpected extra provider request");
  return next;
 };
 return {calls,fetchImpl};
}
test("one uncached provider response then matching cached result succeeds",async()=>{
 const h=harness([make({access_token:"fake-jwt"}),hit(false),hit(true)]);
 const result=await runBraveSmoke({fetchImpl:h.fetchImpl,env});
 assert.equal(result.status,"PASS");
 assert.equal(result.source_count,1);
 assert.equal(h.calls.length,3);
 assert.equal(h.calls[1].opts.headers.authorization,"Bearer fake-jwt");
 assert.deepEqual(JSON.parse(h.calls[2].opts.body),JSON.parse(h.calls[1].opts.body));
});
test("missing protected credentials fails before outbound traffic",async()=>{
 let sent=false;
 await assert.rejects(runBraveSmoke({fetchImpl:async()=>{sent=true;},env:{}}),/Missing protected CI secret/);
 assert.equal(sent,false);
});
test("wrong workspace flag denies first search and prevents repeated request",async()=>{
 const h=harness([make({access_token:"fake-jwt"}),make({ok:false,error:"public_research_not_enabled"},403)]);
 await assert.rejects(runBraveSmoke({fetchImpl:h.fetchImpl,env}),/public_research_not_enabled/);
 assert.equal(h.calls.length,2);
});
test("cached first result cannot be mistaken for a live provider test",async()=>{
 const h=harness([make({access_token:"fake-jwt"}),hit(true)]);
 await assert.rejects(runBraveSmoke({fetchImpl:h.fetchImpl,env}),/Initial request was cached/);
 assert.equal(h.calls.length,2);
});
test("second uncached result fails cache check",async()=>{
 const h=harness([make({access_token:"fake-jwt"}),hit(false),hit(false)]);
 await assert.rejects(runBraveSmoke({fetchImpl:h.fetchImpl,env}),/not served from cache/);
});
test("invalid HTTP source or empty evidence fails live acceptance",async()=>{
 for(const sourceList of [[],[{title:"Bad",url:"http://example.org"}]]){
  const h=harness([make({access_token:"fake-jwt"}),make({ok:true,mode:"public_web_research",
   evidence_class:"unverified_public_web",read_only:true,cache_hit:false,sources:sourceList})]);
  await assert.rejects(runBraveSmoke({fetchImpl:h.fetchImpl,env}),/source|citation/i);
 }
});
