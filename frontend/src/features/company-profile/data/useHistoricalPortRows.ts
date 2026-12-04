import {useQuery} from "@tanstack/react-query";
import {supabase} from "@/lib/supabase";
import type {HistoricalPortRow} from "./historicalPortEvidence";
export type PortLaneRow=HistoricalPortRow & {
 teu:number | string | null;
 updated_at:string | null;
};
const PAGE=500,MAX=10000;
export async function getPortRows(companyKey:string) {
 const slug=(companyKey.toLowerCase().startsWith("company/") ? companyKey.slice(8) : companyKey).trim().toLowerCase();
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
 return useQuery({
  queryKey:["profile-port-intelligence",companyKey],
  enabled:enabled && Boolean(companyKey?.trim()),
  staleTime:5*60*1000,
  queryFn:()=>getPortRows(companyKey!),
  retry:1,
 });
}
