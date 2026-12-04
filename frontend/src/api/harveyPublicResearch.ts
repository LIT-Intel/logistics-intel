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
  if(error||!data?.ok)throw new Error(data?.error==="public_research_not_enabled"
    ? "Public research is not yet enabled for this workspace."
    : "Brave research is currently unavailable. Your Pulse shipment results have not changed.");
  return data as HarveyPublicResearch;
}
