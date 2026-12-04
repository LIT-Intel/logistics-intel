import {normalizeBraveWeb,researchQuery,safeBraveUrl} from "./harvey_brave_sources.ts";
const assert=(v:boolean,msg:string)=>{if(!v)throw new Error(msg)};
Deno.test("brave sources reject unsafe schemes and credentials",()=>{
  for(const url of ["javascript:alert(1)","http://example.com","https://user:pass@example.com","https://127.0.0.1/path","https://localhost/private"]){
    assert(safeBraveUrl(url)===null,"unsafe URL accepted: "+url);
  }
  assert(safeBraveUrl("https://example.com/story")!==null,"valid HTTPS rejected");
});
Deno.test("brave source normalization deduplicates and clips web results",()=>{
 const raw={web:{results:[
  {title:"<b>Company news</b>",url:"https://example.com/news#first",description:"<span>New warehouse</span>"},
  {title:"duplicate",url:"https://example.com/news#second",description:"dup"},
  {title:"internal",url:"http://intranet.local"},
  ...Array.from({length:30},(_,i)=>({title:"Title "+i,url:"https://source.example/"+i,description:"Public information"})),
 ]}};
 const sources=normalizeBraveWeb(raw);
 assert(sources.length===6,"incorrect source limit");
 assert(sources[0].title==="Company news","HTML not removed");
 assert(sources[0].description==="New warehouse","description HTML not removed");
 assert(sources.filter(s=>s.url.includes("/news")).length===1,"hash duplicate");
});
Deno.test("brave query bounds and missing response",()=>{
 assert(researchQuery("  freight markets  ")==="freight markets","trim required");
 assert(researchQuery("a")===null,"single-character query");
 assert(researchQuery("x".repeat(301))===null,"oversized query");
 assert(normalizeBraveWeb({}).length===0,"missing results should be empty");
});
