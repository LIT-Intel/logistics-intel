import { classifyMode, classifyPort, classifyTeu, verifiedPortAliases } from "./harvey_source_quality.ts";
/**
 * Harvey 3.0: dated shipment evidence, staged adapter.
 * Not routed from harvey-copilot until the server verifies per-org entitlement.
 * Reads only caller-RLS-visible BOLs. Never uses a service-role client.
 */
export type DatedShipmentRequest = {
  companyKey: string; from: string; toExclusive: string; limit?: number;
};
export type ShipmentAccess = { activeOrg: boolean; entitled: boolean; featureEnabled: boolean };
const iso = /^\d{4}-\d{2}-\d{2}$/;
const safe = (x: unknown, max = 160): string | null =>
  typeof x === "string" && x.trim() ? x.trim().slice(0, max) : null;
export function validateDatedShipmentRequest(input: DatedShipmentRequest, today = new Date()): boolean {
  if (!input || typeof input.companyKey !== "string" ||
      !/^[a-z0-9][a-z0-9-]{1,119}$/.test(input.companyKey)) return false;
  if (!iso.test(input.from) || !iso.test(input.toExclusive)) return false;
  const from = Date.parse(input.from + "T00:00:00Z");
  const to = Date.parse(input.toExclusive + "T00:00:00Z");
  if (!Number.isFinite(from) || !Number.isFinite(to)) return false;
  if (new Date(from).toISOString().slice(0,10) !== input.from ||
      new Date(to).toISOString().slice(0,10) !== input.toExclusive) return false;
  const days = (to - from) / 86400000;
  const tomorrowUtc = Date.parse(today.toISOString().slice(0,10)+"T00:00:00Z") + 86400000;
  return days >= 1 && days <= 366 && from <= today.getTime() && to <= tomorrowUtc &&
    (input.limit === undefined || (Number.isInteger(input.limit) && input.limit >= 1 && input.limit <= 25));
}
export async function executeDatedShipmentEvidence(
  userClient: any, input: DatedShipmentRequest, access: ShipmentAccess,
  today = new Date(),
) {
  // Check server-provided entitlement BEFORE any SQL; never accept access from a user request body.
  if (!access?.activeOrg || !access?.entitled || !access?.featureEnabled)
    return {ok:false,error:"shipment_evidence_not_authorized"};
  if (!validateDatedShipmentRequest(input,today)) return {ok:false,error:"invalid_shipment_query"};
  const limit = input.limit ?? 25;
  const {data,error} = await userClient.from("lit_unified_shipments")
    .select("id,company_id,bol_number,bol_date,origin_port,destination_port,destination_port_code,teu,transport_mode,ingest_source")
    .eq("company_id",input.companyKey)
    // Deep-history ingestion currently maps arrival_date into bol_date.
    // Exclude those records until upstream event-date provenance is corrected.
    .eq("ingest_source","snapshot")
    .gte("bol_date",input.from+"T00:00:00Z")
    .lt("bol_date",input.toExclusive+"T00:00:00Z")
    .order("bol_date",{ascending:false})
    .limit(limit+1);
  if (error) return {ok:false,error:"shipment_evidence_query_failed"};
  const records = (data ?? []) as Record<string,unknown>[];
  const verifiedAliases = await verifiedPortAliases(userClient,"unified",
    records.slice(0,limit).map(r=>({code:r.destination_port_code,name:r.destination_port})));
  const rows = records.slice(0,limit).filter(r =>
    r.company_id === input.companyKey && r.ingest_source === "snapshot" && typeof r.id === "string" &&
    typeof r.bol_date === "string" &&
    r.bol_date.slice(0,10) >= input.from && r.bol_date.slice(0,10) < input.toExclusive
  ).map(r => {
    const destinationVerified=verifiedAliases.has(String(r.destination_port_code ?? "").trim().toUpperCase()+"|"+String(r.destination_port ?? "").trim().toLowerCase());
    return {
    source_record_id:safe(r.id,80), bol_number:safe(r.bol_number,120),
    bol_date:safe(r.bol_date,40),
    // Snapshot source stores many address localities in the legacy port columns.
    // Preserve source text without treating a consignee city as a seaport.
    origin_port:null,
    destination_port:destinationVerified?safe(r.destination_port):null,
    reported_origin_location:safe(r.origin_port),
    reported_destination_location:safe(r.destination_port),
    reported_teu:classifyTeu(r.teu).value,
    teu_quality:classifyTeu(r.teu).status,
    transport_mode:safe(r.transport_mode,40),
    transport_mode_quality:classifyMode(r.transport_mode).status,
    origin_port_quality:r.origin_port?"source_location_not_verified_as_port":"missing_port",
    destination_port_code:destinationVerified?safe(r.destination_port_code,16):null,
    destination_port_quality:destinationVerified?"verified_registry_code":(classifyPort(r.destination_port,r.destination_port_code).reason==="missing_port"?"missing_port":"source_location_not_verified_as_port"),
    ingest_source:safe(r.ingest_source,100),
    };
  });
  return {
    ok:true,version:"harvey_dated_shipment_evidence_v1",mode:"dated_bol_evidence",
    executed_tool:"dated_shipment_evidence",read_only:true,crm_actions_executed:false,
    returned:rows.length,truncated:records.length>limit,
    result_count:null,result_count_status:"not_computed",result_set_id:null,rows,
    summary:{
      title:"Dated shipment source records",
      explanation:"Returned "+rows.length+" source records in the requested date interval. This page is not an exhaustive total.",
      caveats:["BOL date is the source event date, not necessarily delivery or arrival date.",
      "Reported TEU is retained per source row only; null is unknown, not zero.",
      "No overall shipment count or TEU ranking is inferred from a limited page.",
      "Transport mode is shown only when present in the source.",
      "Legacy snapshot port columns may contain address localities. Unverified location text is shown separately; a historical company lane cannot establish an individual BOL port."]
    },
    evidence:{dataset:"lit_unified_shipments",source_date_field:"bol_date",
      period_start:input.from,period_end_exclusive:input.toExclusive,
      company_key:input.companyKey,quality_status:"snapshot_bol_date_source_not_independently_verified",
      included_ingest_sources:["snapshot"],excluded_ingest_sources:["history"],
      quality_counts:{missing_teu:rows.filter(r=>r.teu_quality==="missing").length,
        missing_mode:rows.filter(r=>r.transport_mode_quality==="missing").length,
        unverified_destination_port:rows.filter(r=>r.destination_port_quality!=="verified_registry_code").length}},
  };
}
