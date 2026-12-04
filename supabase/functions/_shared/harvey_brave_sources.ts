/**
 * Read-only Brave research contract. Never treats web mentions as verified
 * shipments, freight volumes, customers or carrier relationships.
 */
export type BraveSource = {
  title:string; url:string; description:string; published_at:string|null;
};
export const MAX_PUBLIC_SOURCES=6;
export function safeBraveUrl(input:unknown):string|null {
  if(typeof input!=="string" || input.length>2048) return null;
  try {
    const url=new URL(input);
    if(url.protocol!=="https:" || !url.hostname || url.username || url.password) return null;
    if(url.hostname==="[::1]" || url.hostname==="[::]" || url.hostname==="localhost" || url.hostname.endsWith(".localhost") || url.hostname.endsWith(".local"))return null;
    const host=url.hostname.toLowerCase();
    if(/^(?:127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(host))return null;
    return url.toString();
  } catch{return null;}
}
const clip=(s:unknown,max:number)=>typeof s==="string"?s.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim().slice(0,max):"";
export function normalizeBraveWeb(raw:unknown):BraveSource[] {
  const hits=(raw as {web?:{results?:unknown[]}}|null)?.web?.results;
  if(!Array.isArray(hits))return [];
  const seen=new Set<string>(),out:BraveSource[]=[];
  for(const hit of hits) {
    if(!hit || typeof hit!=="object")continue;
    const h=hit as Record<string,unknown>,url=safeBraveUrl(h.url);
    if(!url)continue;
    const key=url.split("#")[0].replace(/\/$/,"");
    if(seen.has(key))continue;
    seen.add(key);
    out.push({title:clip(h.title,170)||new URL(url).hostname,url,description:clip(h.description,420),
      published_at:typeof h.age==="string"?clip(h.age,80):null});
    if(out.length>=MAX_PUBLIC_SOURCES)break;
  }
  return out;
}
export function researchQuery(question:unknown):string|null {
  if(typeof question!=="string")return null;
  const query=question.trim();
  return query.length>=3 && query.length<=300 ? query : null;
}
