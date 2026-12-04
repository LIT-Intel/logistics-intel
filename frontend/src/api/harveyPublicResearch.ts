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
/** Clear failure categories; never describe an authorization error as a data gap. */
export function publicResearchErrorMessage(code:unknown, status?:number):string {
  if(status===401 || code==="unauthorized")return "Your session has expired. Sign in again to use public research.";
  if(code==="active_organization_required")return "Select an active workspace to use public research.";
  if(code==="public_research_not_enabled")return "Public web research has not been enabled for this workspace.";
  if(code==="public_research_rate_limited")return "You have reached the public research request limit for this period. Try again later.";
  if(code==="public_research_limit_unavailable")return "Public research quota checks are temporarily unavailable. No web search was sent.";
  if(code==="research_provider_rate_limited")return "The research provider is rate-limiting requests. Try again later.";
  if(status===429)return "Public research is rate-limited. Try again later.";
  if(code==="research_provider_timeout")return "The web research provider timed out. Try a narrower question.";
  if(code==="research_provider_unavailable")return "The web research provider is not configured yet.";
  if(code==="research_provider_invalid_response")return "The provider returned an unreadable response. No results were saved.";
  return "Public web research is unavailable. Your existing shipment and company data have not changed.";
}

export async function researchPublicWeb(question:string):Promise<HarveyPublicResearch> {
  const q=question.trim();
  if(q.length<3||q.length>300)throw new Error("Enter a research question of 3–300 characters.");
  const {data,error}=await supabase.functions.invoke("harvey-public-research",{
    body:{question:q},
  });
  if(error||!data?.ok) {
    const context = (error as {context?:unknown}|null)?.context;
    const response = context instanceof Response ? context : null;
    const status = response?.status;
    let code:unknown = data?.error;
    if(!code && response) {
      // supabase.functions.invoke generally returns data=null on non-2xx.
      // Read the structured error from the response instead of hiding 403/429.
      try {
        const body:unknown = await response.clone().json();
        if(body && typeof body==="object" && "error" in body)
          code=(body as {error:unknown}).error;
      }catch { /* non-JSON errors use the status fallback */ }
    }
    throw new Error(publicResearchErrorMessage(code,status));
  }
  return data as HarveyPublicResearch;
}

/** Read-only general Harvey research: source-backed historical directory
 * or interpretation-only plan if no verified execution tool exists. */
export async function interpretHarveyQuestion(question:string, previousQuestion?:string):Promise<string> {
  const history=previousQuestion?[{role:"user",content:previousQuestion.slice(0,500)}]:[];
  const {data,error}=await supabase.functions.invoke("harvey-copilot",{
    body:{action:"research_search",question:question.trim(),history},
  });
  if(error || !data)throw new Error("Harvey research is currently unavailable.");
  if(!data.ok) return data.clarification || "I can interpret that request, but a verified data tool is not available yet.";
  const portLines=data.mode==="historical_company_port_lanes" && Array.isArray(data.rows)
    ? data.rows.slice(0,20).map((r:Record<string,unknown>,i:number)=>
      (i+1)+". "+String(r.exit_port||"Unknown origin")+" → "+String(r.entry_port||"Unknown entry")+
      " · "+(r.historical_recorded_shipments==null?"count unavailable":Number(r.historical_recorded_shipments).toLocaleString()+" historical recorded shipments"))
    : [];
  const text=[data.mode==="restricted_historical_port" ? "**Access restricted — historical port evidence was not queried.**" : null, data.summary?.explanation,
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
