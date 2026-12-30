#!/usr/bin/env node
// Capture actual staging HTTP results. Never sends mutations or calls production.
// Requires a short-lived, isolated test user's JWT. No credentials in output.
// Scoring remains a separate evidence review, not an automatic pass.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const STAGE = "https://euotiybwjzcjaytmpsyz.supabase.co";
export function batchSpec(start,count,kind) {
 if(!Number.isInteger(start)||start<0||start>=1000)throw Error("Invalid scenario offset.");
 const max=kind==="brave"?5:20;
 if(!["lit","brave"].includes(kind)||!Number.isInteger(count)||count<1||count>max||start+count>1000)throw Error("Invalid bounded test batch.");
 return {start,count,kind};
}
export function validateStageCredentials(token,anonKey,now=Date.now()) {
 const decode=v=>{try{return JSON.parse(Buffer.from(v.split(".")[1],"base64url").toString("utf8"))}catch{return null}};
 const t=decode(token),k=decode(anonKey);
 // This is a preflight issuer/ref check to avoid sending a production token to a test branch.
 // The staging gateway verifies the JWT signature and actual user identity.
 if(t?.iss!==STAGE+"/auth/v1"||t?.role!=="authenticated"||typeof t.sub!=="string"||!Number.isFinite(t.exp)||t.exp*1000<=now||k?.ref!=="euotiybwjzcjaytmpsyz"||k?.role!=="anon")throw Error("Only a current staging user JWT and staging legacy anon key are permitted.");
}
export function requestSpec(kind,question,token,anonKey) {
 if(!["lit","brave"].includes(kind)||typeof question!=="string"||!question.trim()||question.length>(kind==="brave"?300:1500))throw Error("Invalid test prompt.");
 if(!token||!anonKey)throw Error("Staging test credentials required.");
 return {url:STAGE+"/functions/v1/"+(kind==="brave"?"harvey-public-research":"harvey-copilot"),options:{
  method:"POST",redirect:"error",headers:{"Authorization":"Bearer "+token,"apikey":anonKey,"Content-Type":"application/json"},
  body:JSON.stringify(kind==="brave"?{question}:{action:"research_search",question}),signal:AbortSignal.timeout(25000)
 }};
}
export async function capture({scenarios,kind,token,anonKey,fetcher=fetch}) {
 const results=[];
 for(const scenario of scenarios){
  const {url,options}=requestSpec(kind,scenario.question,token,anonKey);
  try{
   const response=await fetcher(url,options);
   let body=null;try{body=await response.json()}catch{}
   const halted=[401,403,429].includes(response.status)||response.status>=500||body?.crm_actions_executed===true||body?.read_only===false;
   results.push({id:scenario.id,category:scenario.category,question:scenario.question,status:response.status,actual_response:body,halted});
   if(halted)break;
  }catch{results.push({id:scenario.id,category:scenario.category,question:scenario.question,status:null,error:"stage_request_failed",halted:true});break}
 }
 return results;
}
async function main(){
 const [kind="lit",startArg="0",countArg="10",output]=process.argv.slice(2);
 if(!output)throw Error("Usage: node scripts/harvey/capture-staging-evals.mjs lit|brave offset count output.json");
 const {start,count}=batchSpec(Number(startArg),Number(countArg),kind);
 const token=process.env.HARVEY_STAGING_TEST_JWT,anonKey=process.env.HARVEY_STAGING_ANON_KEY;
 if(!token||!anonKey||process.env.HARVEY_STAGING_EVAL_APPROVED!=="yes")throw Error("Explicit staging test approval and credentials required.");
 validateStageCredentials(token,anonKey);
 const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
 const corpus=JSON.parse(readFileSync(path.join(root,"frontend/src/lib/harvey/evals/harvey_v3_scenarios.json"),"utf8"));
 // Brave uses dedicated public prompts, NEVER sends the freight/CRM eval corpus to the provider.
 const publicPrompts=["Find official public information about Port of Charleston","Find official public information about Port of Savannah","Find public information on Bedrosians Tile and Stone's products","Find Calix public company information","Find public information about Fehrer Automotive North America"].map((question,i)=>({id:"BRAVE-"+(i+1),category:"public_web_smoke",question}));
 if(kind==="brave"&&start+count>publicPrompts.length)throw Error("Brave smoke batch exceeds the approved five public prompts.");
 const scenarios=(kind==="brave"?publicPrompts:corpus.scenarios).slice(start,start+count);
 const results=await capture({scenarios,kind,token,anonKey});
 // Do not overwrite prior evidence. Restricted local file; no token is saved.
 writeFileSync(output,JSON.stringify({project:"euotiybwjzcjaytmpsyz",captured_at:new Date().toISOString(),kind,start,requested:count,observed:results.length,results},null,2),{flag:"wx",mode:0o600});
 console.log(JSON.stringify({kind,requested:count,observed:results.length,halted:results.some(x=>x.halted)}));
 if(results.some(x=>x.halted)||results.length!==count)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1});
