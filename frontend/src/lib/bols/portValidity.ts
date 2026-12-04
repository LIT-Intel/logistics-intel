/**
 * Source-aware port semantics.
 * A destination country, inland consignee location, or delivery city must never
 * be presented as a verified ocean discharge port.
 * Snapshot source uses generic "destination" fields; only detailed history
 * records can support a specifically reported gateway.
 */
const invalid=new Set([
 "united states of america","united states","usa","u.s.a.","us",
 "canada","mexico","china","vietnam","viet nam","india","portugal",
 "south korea","korea","thailand","sri lanka","germany","france",
 "united kingdom","unknown","not available","n/a","—","-",
]);
// A history row can still contain an INLAND delivery location (Atlanta,
// El Monte, Wilmer, etc). A history label alone is not proof of a seaport.
// Exact known U.S. ocean gateways below come from observed source names;
// unknown strings stay unverified rather than being guessed as ports.
const verifiedUSSeaports = [
 /^los angeles(?:,? (?:ca|california))?$/i,
 /^long beach(?:,? (?:ca|california))?$/i,
 /^savannah(?:,? (?:ga|georgia))?$/i,
 /^charleston(?:,? (?:s\.?c\.?|south carolina))?$/i,
 /^houston(?:,? (?:tx|texas))?$/i,
 /^seattle(?:,? (?:wa|washington))?$/i,
 /^tacoma(?:,? (?:wa|washington))?$/i,
 /^newark(?:,? (?:nj|new jersey))?$/i,
 /^oakland(?:,? (?:ca|california))?$/i,
 /^boston(?:,? (?:mass\.?|ma|massachusetts))?$/i,
 /^norfolk(?:,? (?:va|virginia))?$/i,
 /^new york(?:,? (?:ny|new york))?$/i,
 /^new york\/newark area,? newark,? new jersey$/i,
 /^port everglades(?:,? (?:fl|florida))?$/i,
 /^miami(?:,? (?:fl|florida))?$/i,
 /^jacksonville(?:,? (?:fl|florida))?$/i,
 /^baltimore(?:,? (?:md|maryland))?$/i,
 /^port of los angeles, los angeles, california$/i,
 /^port of long beach, long beach, california$/i,
];
export function normalizedDestination(value:unknown):string|null{
 if(typeof value!=="string")return null;
 const s=value.trim().replace(/\s+/g," ");
 if(!s||invalid.has(s.toLowerCase())||/^(united states|usa|u\.s\.a\.)\s*(of america)?$/i.test(s))return null;
 return s;
}
export function isVerifiedDischargePort(value:unknown,ingestSource:unknown):boolean{
 const name=normalizedDestination(value);
 return Boolean(name && ingestSource==="history" && verifiedUSSeaports.some(pattern=>pattern.test(name.replace(/\.+$/,""))));
}
export function hasOnlyGenericDestination(value:unknown):boolean{
 return normalizedDestination(value)===null;
}
