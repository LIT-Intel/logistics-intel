import {useQuery} from "@tanstack/react-query";
import {supabase} from "@/lib/supabase";
import type {HistoricalPortRow} from "./historicalPortEvidence";
import {toArchiveSlug} from "./useCompanyShipments";
export type PortLaneRow=HistoricalPortRow & {
 teu:number | string | null;
 updated_at:string | null;
};
const PAGE=500,MAX=10000;
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function getPortRows(companyKey:string) {
 const slug=toArchiveSlug(companyKey)?.toLowerCase();
 if(!slug)throw new Error("Missing company key for port evidence");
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
 const slug=toArchiveSlug(companyKey)?.toLowerCase() ?? null;
 const isUuid=Boolean(slug && UUID_RE.test(slug));
 // Shipment archives resolve UUID company identities to their source slug.
 // Historical ports must use that SAME identity, or valid records disappear.
 const identity=useQuery({
   queryKey:["profile-port-identity",slug],
   enabled:enabled && isUuid,
   staleTime:5*60*1000,
   queryFn:async()=>{
     const {data,error}=await supabase.from("lit_companies")
       .select("source_company_key").eq("id",slug!).maybeSingle();
     if(error)throw error;
     return toArchiveSlug(data?.source_company_key) ?? slug;
   },
   retry:1,
 });
 const sourceKey=isUuid ? identity.data : slug;
 const portRows=useQuery({
  queryKey:["profile-port-intelligence",sourceKey ?? slug],
  enabled:enabled && Boolean(sourceKey),
  // A company snapshot can be materialized after this query first returns.
  // Never cache an empty result as fresh for five minutes during a live search.
  staleTime:query=>query.state.data?.rows.length ? 5*60*1000 : 0,
  refetchOnMount:query=>query.state.data?.rows.length===0 ? "always" : true,
  // Bounded retry of the DB read only; never triggers a paid provider request.
  refetchInterval:query=>query.state.status==="success" &&
    query.state.data?.rows.length===0 && query.state.dataUpdateCount<6 ? 3000 : false,
  queryFn:()=>getPortRows(sourceKey!),
  retry:1,
 });
 return {
  ...portRows,
  isError:identity.isError || portRows.isError,
  isPending:(isUuid && identity.isPending) || portRows.isPending,
  isFetching:identity.isFetching || portRows.isFetching,
 };
}
