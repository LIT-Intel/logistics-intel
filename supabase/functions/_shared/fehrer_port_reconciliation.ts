/**
 * Exact BOL-to-port evidence reconciliation.
 * No master-only matching: multiple house records may share a master BOL and
 * cannot inherit a master's arrival port without independently reconciled cargo.
 * No inference from inland destination, company historical lanes or carrier.
 */
export type PortSourceRecord={
  bol_number:string|null;
  port_of_unlading:string|null;
  port_of_unlading_code:string|null;
  source:"lit_na_import_shipments";
};
export type TargetBol={
  bol_number:string|null;
  house_bol:string|null;
  master_bol:string|null;
};
export type VerifiedPortIdentity={code:string;name:string;verified_source:"UN/LOCODE"};
export type ReconciledPort={
  bol_number:string;port_name:string;port_code:string;
  evidence_source:"lit_na_import_shipments";match_type:"exact_bol";
};
const bol=(x:unknown):string=>typeof x==="string"?x.replace(/\s+/g,"").toUpperCase():"";
const code=(x:unknown):string=>typeof x==="string"?x.trim().toUpperCase():"";
const normalizedName=(x:unknown):string=>typeof x==="string"?x.toLowerCase().replace(/[^a-z0-9]/g,""):"";
export function reconcileExactBolPorts(
  targets:TargetBol[],
  sourceRecords:PortSourceRecord[],
  verified:VerifiedPortIdentity[],
):ReconciledPort[] {
  const validPorts=new Map(verified.filter(p=>p.verified_source==="UN/LOCODE")
    .map(p=>[code(p.code),p]));
  const sources=new Map<string,Set<string>>();
  const candidates=new Map<string,PortSourceRecord[]>();
  for(const row of sourceRecords){
    const key=bol(row.bol_number);
    if(!key || !row.port_of_unlading || !row.port_of_unlading_code)continue;
    const identity=validPorts.get(code(row.port_of_unlading_code));
    if(!identity || normalizedName(identity.name)!==normalizedName(row.port_of_unlading))continue;
    const list=candidates.get(key)??[];
    list.push(row);
    candidates.set(key,list);
    const codes=sources.get(key)??new Set<string>();
    codes.add(code(row.port_of_unlading_code));
    sources.set(key,codes);
  }
  const matches:ReconciledPort[]=[];
  for(const target of targets){
    // Use the actual house BOL or archive BOL, never master as fallback.
    const keys=[bol(target.bol_number),bol(target.house_bol)].filter(Boolean);
    const matched=new Set(keys);
    if(matched.size===0)continue;
    const resolved=new Set<string>();
    for(const k of matched)for(const c of sources.get(k)??[])resolved.add(c);
    if(resolved.size!==1)continue; // no evidence or conflicting sources
    const matchingCode=[...resolved][0];
    const record=[...matched].flatMap(k=>candidates.get(k)??[])
      .find(r=>code(r.port_of_unlading_code)===matchingCode);
    if(!record)continue;
    matches.push({
      bol_number:bol(target.bol_number)||bol(target.house_bol),
      port_name:record.port_of_unlading!,
      port_code:matchingCode,
      evidence_source:"lit_na_import_shipments",
      match_type:"exact_bol",
    });
  }
  return matches;
}
