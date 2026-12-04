/**
 * Display-only source quality classification. No invented port, mode, or TEU.
 * Null fields stay null; suspicious text is retained as raw source text.
 */
const nonPortDestinations = new Set([
  "united states","united states of america","usa","us","u.s.a.",
  "china","people's republic of china","india","vietnam","mexico","canada",
  "port unknown","unknown","not available","n/a"
]);
const clean = (v:unknown):string|null => typeof v==="string" && v.trim() ? v.trim() : null;
export function classifyPort(value:unknown, portCode:unknown=null) {
  const raw=clean(value);
  const code=clean(portCode);
  if(!raw)return {value:null,source_port_code_present:false,reason:"missing_port"};
  if(nonPortDestinations.has(raw.toLowerCase().replace(/\s+/g," ")))
    return {value:raw,source_port_code_present:false,reason:"country_or_generic_location"};
  // A properly formatted source port code is useful evidence, not proof of true port identity.
  if(code && /^[A-Z]{2}[A-Z0-9]{3}$/.test(code.toUpperCase()))
    return {value:raw,source_port_code_present:true,reason:null};
  return {value:raw,source_port_code_present:false,reason:"unverified_port_name"};
}
export function classifyTeu(value:unknown) {
  if(value===null || value===undefined || value==="")
    return {value:null,status:"missing"};
  const n=Number(value);
  if(!Number.isFinite(n) || n<0) return {value:null,status:"invalid"};
  return {value:n,status:"reported_not_independently_verified"};
}
export function classifyMode(value:unknown) {
  const raw=clean(value);
  if(!raw)return {value:null,status:"missing"};
  const normalized=raw.toLowerCase();
  if(["ocean","sea","maritime"].includes(normalized))return {value:raw,status:"source_labeled_ocean"};
  if(["air","air freight","air cargo"].includes(normalized))return {value:raw,status:"source_labeled_air"};
  return {value:raw,status:"unrecognized_source_label"};
}

/**
 * Confirm only codes present in LIT's source-attributed port registry.
 * A syntactically valid UN/LOCODE-looking string does not establish identity.
 * Lookup errors fail closed to an empty set, never to "verified".
 */
export async function verifiedPortCodes(
  userClient:any, proposed:unknown[],
):Promise<Set<string>> {
  const candidates=[...new Set(proposed.filter((x):x is string=>
    typeof x==="string" && /^[A-Z]{2}[A-Z0-9]{3}$/.test(x.trim().toUpperCase())
  ).map(x=>x.trim().toUpperCase()))].slice(0,50);
  if(candidates.length===0)return new Set();
  try {
    const {data,error}=await userClient.from("lit_ports")
      .select("port_code,verified_source")
      .in("port_code",candidates);
    if(error||!Array.isArray(data))return new Set();
    return new Set(data.filter((r:any)=>candidates.includes(r.port_code) &&
      r.verified_source==="UN/LOCODE").map((r:any)=>r.port_code));
  } catch {return new Set();}
}

/** A source code must match BOTH a verified registry entry and its provider alias. */
export async function verifiedPortAliases(
  userClient:any, provider:"importyeti"|"unified",
  locations:Array<{code:unknown;name:unknown}>,
):Promise<Set<string>> {
  const pairs=locations.filter((r):r is {code:string;name:string}=>
    typeof r.code==="string" && typeof r.name==="string" &&
    Boolean(r.name.trim()) && /^[A-Z]{2}[A-Z0-9]{3}$/.test(r.code.trim().toUpperCase())
  ).map(r=>({code:r.code.trim().toUpperCase(),name:r.name.trim().toLowerCase()}));
  const codes=await verifiedPortCodes(userClient,pairs.map(r=>r.code));
  if(!codes.size)return new Set();
  try {
    const {data,error}=await userClient.from("lit_port_aliases")
      .select("port_code,alias_normalized,provider")
      .eq("provider",provider).in("port_code",[...codes]);
    if(error||!Array.isArray(data))return new Set();
    const expected=new Set(pairs.filter(p=>codes.has(p.code)).map(p=>p.code+"|"+p.name));
    return new Set(data.filter((r:any)=>r.provider===provider &&
      expected.has(r.port_code+"|"+r.alias_normalized))
      .map((r:any)=>r.port_code+"|"+r.alias_normalized));
  }catch{return new Set();}
}
