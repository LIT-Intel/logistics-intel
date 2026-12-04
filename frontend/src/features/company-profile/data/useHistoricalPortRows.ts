import {useQuery} from "@tanstack/react-query";
import {supabase} from "@/lib/supabase";
import {useAuth} from "@/auth/AuthProvider";
import {SECURE_COMPANY_EVIDENCE_ENABLED,getAuthorizedCompanyEvidenceAll} from "@/api/harveyCompanyEvidence";
import type {HistoricalPortRow} from "./historicalPortEvidence";
export type PortLaneRow=HistoricalPortRow & {
 teu:number | string | null;
 updated_at:string | null;
};
const PAGE=500,MAX=10000;
export async function getPortRows(companyKey:string,orgId?:string|null) {
 const slug=(companyKey.toLowerCase().startsWith("company/") ? companyKey.slice(8) : companyKey).trim().toLowerCase();
 if(SECURE_COMPANY_EVIDENCE_ENABLED){
   if(!orgId)throw new Error("An active workspace is required for port evidence.");
   return getAuthorizedCompanyEvidenceAll<PortLaneRow>("ports",slug,orgId,MAX);
 }
 const rows:PortLaneRow[]=[];
 for(let offset=0;offset<MAX;offset+=PAGE) {
  const {data,error}=await supabase.from("lit_company_port_lanes")
   .select("exit_port,exit_port_country,entry_port,entry_port_code,shipments,teu,updated_at")
   .eq("company_id",slug)
   .order("entry_port",{ascending:true})
   .order("exit_port",{ascending:true})
   .range(offset,offset+PAGE-1);
  if(error)throw error;
  const batch=(data??[]) as PortLaneRow[];
  rows.push(...batch);
  if(batch.length<PAGE)return {rows,truncated:false};
 }
 return {rows,truncated:true};
}
export function useHistoricalPortRows(companyKey:string|null|undefined,enabled=true) {
 const {orgId}=useAuth();
 return useQuery({
  queryKey:["profile-port-intelligence",companyKey,orgId,SECURE_COMPANY_EVIDENCE_ENABLED],
  enabled:enabled && Boolean(companyKey?.trim()),
  staleTime:5*60*1000,
  queryFn:()=>getPortRows(companyKey!,orgId),
  retry:1,
 });
}
