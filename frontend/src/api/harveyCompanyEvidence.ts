import {supabase} from "@/lib/supabase";

/**
 * Off by default. Only enable after server deployment, plan entitlements,
 * signed-in tier regression tests, and direct Data API policy cutover.
 */
export const SECURE_COMPANY_EVIDENCE_ENABLED =
  import.meta.env.VITE_LIT_SECURE_COMPANY_EVIDENCE === "true";

export type CompanyEvidenceKind="bols"|"ports";
export async function getAuthorizedCompanyEvidencePage<T>(
  kind:CompanyEvidenceKind,companyKey:string,orgId:string,offset:number,limit=50,sort:"asc"|"desc"="asc",
):Promise<{rows:T[];has_more:boolean;next_offset:number|null}> {
  const slug=companyKey.trim().toLowerCase().replace(/^company\//,"");
  const {data,error}=await supabase.functions.invoke("harvey-company-evidence",{
    body:{kind,companyKey:slug,orgId,offset,limit,sort},
  });
  if(error || !data?.ok) {
    const message=data?.error==="shipment_evidence_not_authorized"
      ? "Shipment evidence is not enabled for your workspace."
      : "The secure company evidence service is currently unavailable.";
    throw new Error(message);
  }
  if(!Array.isArray(data.rows))throw new Error("Invalid evidence response");
  return {rows:data.rows as T[],has_more:data.has_more===true,
    next_offset:typeof data.next_offset==="number"?data.next_offset:null};
}

export async function getAuthorizedCompanyEvidenceAll<T>(
 kind:CompanyEvidenceKind,companyKey:string,orgId:string,maxRows=10000,sort:"asc"|"desc"="asc",
):Promise<{rows:T[];truncated:boolean}> {
 const rows:T[]=[];
 for(let offset=0;offset<maxRows;offset+=50) {
   const result=await getAuthorizedCompanyEvidencePage<T>(
     kind,companyKey,orgId,offset,Math.min(50,maxRows-offset),sort);
   rows.push(...result.rows);
   if(!result.has_more)return {rows,truncated:false};
   if(result.next_offset!==offset+Math.min(50,maxRows-offset))
     throw new Error("Invalid evidence pagination");
 }
 return {rows,truncated:true};
}
