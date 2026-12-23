import {supabase} from "@/lib/supabase";

export type HarveyWebSource = {
  title:string;
  url:string;
  description:string;
  published_at:string|null;
};
export type HarveyPublicResearch = {
  ok:true;
  query:string;
  summary:string;
  sources:HarveyWebSource[];
  as_of:string;
  evidence_class:"unverified_public_web";
  limitations:string[];
  read_only:true;
};
export async function researchPublicWeb(question:string):Promise<HarveyPublicResearch> {
  const q=question.trim();
  if(q.length<3||q.length>300)throw new Error("Enter a research question of 3–300 characters.");
  const {data,error}=await supabase.functions.invoke("harvey-public-research",{
    body:{question:q},
  });
  if(error||!data?.ok){
    const response=error?.context;
    const body=response instanceof Response ? await response.json().catch(()=>null) : data;
    const code=body?.error;
    throw new Error(code==="public_research_not_enabled" ? "Public research is not yet enabled for this workspace."
      : code==="public_research_not_entitled" ? "Your plan does not include public AI research."
      : code==="public_research_rate_limited" ? "Public research limit reached. Try again later."
      : "Brave research is currently unavailable. Your LIT results have not changed.");
  }
  return data as HarveyPublicResearch;
}

export type HarveySearchResult = {
  ok:boolean; mode?:string; effective_question?:string; returned?:number; request_id?:string;
  truncated?:boolean; clarification?:string; rows?:Record<string,unknown>[];
  summary?:{title?:string;explanation?:string;caveats?:string[]};
  evidence?:{dataset?:string;quality_status?:string;reporting_window?:unknown};
  suggestions?:string[];
};
export async function searchHarvey(question:string, previousQuestion?:string):Promise<HarveySearchResult> {
  const history=previousQuestion?[{role:"user",content:previousQuestion.slice(0,500)}]:[];
  const {data,error}=await supabase.functions.invoke("harvey-copilot",{
    body:{action:"research_search",question:question.trim(),history},
  });
  if(error || !data) {
    // Edge Functions return a non-2xx status for an unsupported predicate.
    // Preserve the user-facing clarification, but never expose raw server errors.
    const response=error?.context;
    if(response instanceof Response && [403,422,429].includes(response.status)) {
      const body=await response.json().catch(()=>null);
      if(body?.error==="research_not_entitled")return {ok:false,clarification:"Harvey research requires a current plan with AI access."};
      if(body?.error==="research_rate_limited")return {ok:false,clarification:"Research request limit reached. Try again later."};
      if(body && body.ok===false && typeof body.clarification==="string")
        return {ok:false,clarification:body.clarification};
    }
    throw new Error("Harvey research is currently unavailable.");
  }
  return data as HarveySearchResult;
}

/** Read-only general Harvey research: source-backed historical directory
 * or interpretation-only plan if no verified execution tool exists. */
export async function interpretHarveyQuestion(question:string, previousQuestion?:string):Promise<string> {
  const data=await searchHarvey(question,previousQuestion);
  if(!data.ok) return data.clarification || "I can interpret that request, but a verified data tool is not available yet.";
  const portLines=data.mode==="historical_company_port_lanes" && Array.isArray(data.rows)
    ? data.rows.slice(0,20).map((r:Record<string,unknown>,i:number)=>
      (i+1)+". "+String(r.exit_port||"Unknown origin")+" → "+String(r.entry_port||"Unknown entry")+
      " · "+(r.historical_recorded_shipments==null?"count unavailable":Number(r.historical_recorded_shipments).toLocaleString()+" historical recorded shipments"))
    : [];
  const text=[data.summary?.explanation,
    ...portLines,
    ...(data.mode!=="historical_company_port_lanes" && Array.isArray(data.rows)?data.rows.slice(0,15).map((r:Record<string,unknown>,i:number)=>{
      const name=String(r.company_name||"Unnamed company").slice(0,120).replace(/[\\[\\]]/g,"");
      const location=[r.city,r.state].filter(Boolean).join(", ");
      const url=typeof r.website==="string" && r.website.startsWith("https://") ? r.website : null;
      return (i+1)+". "+(url?"["+name+"]("+url+")":name)+" — "+location+
        (r.source?" (directory source: "+String(r.source).slice(0,60)+")":"");
    }):[]),
    ...(data.summary?.caveats??[]).slice(0,2).map((x:string)=>"Coverage: "+x),
    ...(data.suggestions??[]).slice(0,2).map((x:string)=>"Next: "+x),
  ].filter(Boolean).join("\n\n");
  return text || "The question was interpreted, but no verified result is available.";
}
