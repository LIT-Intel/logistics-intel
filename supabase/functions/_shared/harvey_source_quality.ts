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
