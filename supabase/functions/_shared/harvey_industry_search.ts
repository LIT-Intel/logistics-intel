import {exactState} from "./harvey_company_tool.ts";
const VERTICALS=["Electronics","Industrial Machinery & Equipment","Building Materials","Plastic, Packaging & Containers","Grocery Retail","Furniture","Food & Beverage","Medical Devices & Equipment","Automotive Parts","Pharmaceuticals","Textiles & Apparel","Custom Software & IT Services","Consumer Electronics & Computers Retail"];
type IndustryPlan={vertical:string;state:string;limit:number};
function initial(question:string):IndustryPlan|null{
 const q=question.trim().replace(/[?.!]$/,"").replace(/\s+/g," ");
 const m=q.match(/^(?:find|show|list|get) (?:(\d{1,2}) )?(.+?) companies in ([a-z ]+)$/i);
 if(!m)return null;
 const vertical=VERTICALS.find(v=>v.toLowerCase()===m[2].toLowerCase()), state=exactState(m[3]),limit=m[1]?Number(m[1]):25;
 return vertical&&typeof state==="string"&&limit>=1&&limit<=50?{vertical,state,limit}:null;
}
export function parseIndustrySearch(question:string,previous?:string):IndustryPlan|null{
 const direct=initial(question);if(direct)return direct;
 const p=previous?initial(previous):null;if(!p)return null;
 const q=question.trim().replace(/[?.!]$/,"");
 const l=q.match(/^(?:only|show|limit to) (\d{1,2})(?: companies| results)?$/i);
 if(l){const limit=Number(l[1]);return limit>=1&&limit<=50?{...p,limit}:null;}
 const s=q.match(/^(?:only|what about|switch to|in) ([a-z ]+)$/i);
 const state=s?exactState(s[1]):null;
 return typeof state==="string"?{...p,state}:null;
}
export async function executeIndustrySearch(client:any,p:IndustryPlan){
 const {data,error}=await client.from("lit_company_directory")
  .select("id,company_name,city,state,vertical,website,source,source_company_key,latitude,longitude")
  .eq("is_active",true).eq("vertical",p.vertical).ilike("state",p.state).order("company_name").order("id").limit(p.limit+1);
 if(error)return {ok:false,error:"directory_query_failed",clarification:"Industry directory lookup failed."};
 const records=Array.isArray(data)?data:[];
 const rows=records.slice(0,p.limit).map((r:any)=>({id:r.id,company_name:r.company_name,city:r.city,state:r.state,vertical:r.vertical,source:r.source,source_company_key:r.source_company_key,latitude:r.latitude,longitude:r.longitude,website:typeof r.website==="string"&&r.website.startsWith("https://")?r.website:null}));
 return {ok:true,version:"harvey_industry_directory_v1",mode:"directory_industry_search",plan:p,effective_question:"Find "+p.limit+" "+p.vertical+" companies in "+p.state,
  returned:rows.length,truncated:records.length>p.limit,result_count:null,result_count_status:"not_computed",rows,
  summary:{title:p.vertical+" companies in "+p.state,explanation:"Returned "+rows.length+" directory matches using the exact recorded industry and state.",caveats:["Listed vertical and state are directory attributes, not verified shipping activity or headquarters.","This alphabetical page is not a complete market count or freight opportunity ranking."]},
  evidence:{dataset:"lit_company_directory",quality_status:"directory_vertical_state",reporting_window:null},read_only:true,crm_actions_executed:false};
}
