import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {handlePreflight,json,requireUser} from "../_shared/auth.ts";
import {computeScenario,type ScenarioRoute} from "../_shared/drayage_opportunity_scenario.ts";
import {estimateDrayageCost,fetchLatestDieselPrice} from "../_shared/drayage_cost.ts";
import {routeMiles} from "../_shared/osrm_client.ts";

/** Known coastal points for routing only; source port names are historical
 * ImportYeti labels, NOT an independently confirmed POD for any BOL. */
const PORTS:Record<string,{code:string,lat:number,lon:number}>={
 "charleston, south carolina":{code:"USCHS",lat:32.78,lon:-79.93},
 "savannah, georgia":{code:"USSAV",lat:32.13,lon:-81.14},
 "norfolk, virginia":{code:"USORF",lat:36.85,lon:-76.31},
 "new york/newark area, newark, new jersey":{code:"USEWR",lat:40.69,lon:-74.17},
 "new york, new york":{code:"USNYC",lat:40.68,lon:-74.04},
 "houston, texas":{code:"USHOU",lat:29.73,lon:-95.27},
 "miami, florida":{code:"USMIA",lat:25.78,lon:-80.17},
 "los angeles, california":{code:"USLAX",lat:33.74,lon:-118.27},
 "long beach, california":{code:"USLGB",lat:33.77,lon:-118.20},
};
const cap=(text:unknown)=>typeof text==="string"?text.trim():"";
const fail=(reason:string,status=200)=>json({ok:true,available:false,reason},status);
function resolveCity(company:{city:string|null,state:string|null,address_line1:string|null}){
 let city=cap(company.city),state=cap(company.state).toUpperCase();
 const addr=cap(company.address_line1);
 if(!city){
  const match=addr.match(/,\s*([a-z][a-z .'-]{1,65}?)\s*,?\s+([A-Z]{2})\s+\d{5}(?:-\d{4})?(?:,|$)/i);
  if(match){city=match[1].trim();state=match[2].toUpperCase();}
 }
 if(!/^[a-z .'-]{2,65}$/i.test(city)||!/^[A-Z]{2}$/.test(state))return null;
 return {city,state};
}
// Use the Census Bureau's current public-address-range geocoder first.
// An address match is more defensible than routing to a city centroid.
async function geocodeStreet(address:string,city:string,state:string){
 const cleaned=address.replace(/,\s*(US|USA|United States(?: of America)?)\s*$/i,"").trim();
 if(!cleaned||cleaned.length>240||!cleaned.toLowerCase().includes(city.toLowerCase()))
  return null;
 const url=new URL("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress");
 url.searchParams.set("address",cleaned);
 url.searchParams.set("benchmark","Public_AR_Current");
 url.searchParams.set("format","json");
 try{
  const response=await fetch(url,{headers:{Accept:"application/json"},
   signal:AbortSignal.timeout(7000)});
  if(!response.ok)return null;
  const body=await response.json();
  const match=body?.result?.addressMatches?.[0];
  const lat=Number(match?.coordinates?.y),lon=Number(match?.coordinates?.x);
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||
    lat<24||lat>50||lon< -125||lon> -66)return null;
  const components=match?.addressComponents;
  if(String(components?.state??"").toUpperCase()!==state)return null;
  return {lat,lon,precision:"census_street" as const};
 }catch{return null;}
}
async function geocode(city:string,state:string){
 const base="https://nominatim.openstreetmap.org/search";
 const url=new URL(base);
 url.searchParams.set("city",city);
 url.searchParams.set("state",state);
 url.searchParams.set("country","USA");
 url.searchParams.set("format","json");
 url.searchParams.set("limit","1");
 try{
  const res=await fetch(url,{headers:{Accept:"application/json",
   "User-Agent":"LogisticsIntel-DrayageOpportunity/1.0 (ops@logisticintel.com)"},
   signal:AbortSignal.timeout(7000)});
  if(!res.ok)return null;
  const body=await res.json();
  const p=Array.isArray(body)?body[0]:null;
  const lat=Number(p?.lat),lon=Number(p?.lon);
  return Number.isFinite(lat)&&Number.isFinite(lon) &&
    lat>=24&&lat<=50&&lon>=-125&&lon<=-66?{lat,lon,precision:"nominatim_city" as const}:null;
 }catch{return null;}
}
Deno.serve(async(req)=>{
 const preflight=handlePreflight(req);if(preflight)return preflight;
 if(req.method!=="POST")return json({ok:false,error:"method_not_allowed"},405);
 const auth=await requireUser(req);if(auth instanceof Response)return auth;
 // Only active, real organizations. Never accept an organization/user identity
 // from client JSON; a full entitlement rollout can further gate this endpoint.
 const {data:member,error:memberError}=await auth.admin.from("org_members")
   .select("org_id").eq("user_id",auth.user.id).eq("status","active").limit(1).maybeSingle();
 if(memberError||!member?.org_id)return json({ok:false,error:"active_org_required"},403);
 // Limit external Nominatim/OSRM calls. The existing RPC is service-only.
 const {data:allowed,error:rateError}=await auth.admin.rpc("check_rate_limit",{
  p_user_id:auth.user.id,p_endpoint:"drayage-opportunity-scenario",
  p_max_requests:10,p_window_minutes:1440,
 });
 if(rateError || typeof allowed!=="boolean")return json({ok:false,error:"rate_limit_unavailable"},503);
 if(!allowed)return json({ok:false,error:"rate_limit_exceeded"},429);
 let request:unknown;
 try{const raw=await req.text();if(raw.length>350) return json({ok:false,error:"invalid_request"},422);request=JSON.parse(raw);}catch{return json({ok:false,error:"invalid_json"},400);}
 const key=cap((request as Record<string,unknown>)?.source_company_key).replace(/^\/?company\//i,"").toLowerCase();
 if(!/^[a-z0-9][a-z0-9-]{1,119}$/.test(key))return json({ok:false,error:"invalid_company"},422);
 const {data:company,error:companyError}=await auth.admin.from("lit_companies")
  .select("city,state,address_line1,country_code")
  .eq("source_company_key",key).limit(1).maybeSingle();
 if(companyError)return json({ok:false,error:"company_lookup_failed"},503);
 if(!company || company.country_code!=="US")return fail("A U.S. receiving address is required.");
 const destination=resolveCity(company);
 if(!destination)return fail("The company address has no usable receiving city/state; a modeled drayage route cannot be priced.");

 const [monthly,ports]=await Promise.all([
  auth.admin.from("lit_company_time_series_monthly")
    .select("month_date,teu").eq("company_id",key)
    .order("month_date",{ascending:false}).limit(12),
  auth.admin.from("lit_company_port_lanes")
    .select("entry_port,shipments").eq("company_id",key)
    .order("shipments",{ascending:false}).limit(1001),
 ]);
 if(monthly.error || ports.error)return json({ok:false,error:"source_data_unavailable"},503);
 const months=monthly.data??[];
 if(months.length!==12)return fail("Twelve months of reported TEU are needed for an annualized planning estimate.");
 // Require contiguous reported months, not a randomly sparse selection.
 const anchor=new Date(months[0].month_date+"T00:00:00Z");
 if(!Number.isFinite(anchor.getTime()))return fail("Monthly data dates are invalid.");
 let annualTeu=0;
 for(let i=0;i<months.length;i++){
  const wanted=new Date(Date.UTC(anchor.getUTCFullYear(),anchor.getUTCMonth()-i,1));
  if(months[i].month_date!==wanted.toISOString().slice(0,10))return fail("Monthly TEU history has gaps; annual estimate unavailable.");
  const value=Number(months[i].teu);
  if(!Number.isFinite(value)||value<0)return fail("Monthly TEU records contain invalid values.");
  annualTeu+=value;
 }
 if(annualTeu<=0)return fail("Reported annual TEU is missing.");
 if((ports.data??[]).length>1000)return fail("Historical port records exceed safe pagination; estimate unavailable.");

 const all=ports.data??[];
 const counts=new Map<string,{port:string,shipments:number}>();
 let historicalTotal=0;
 for(const item of all){
  const n=Number(item.shipments);
  if(!Number.isFinite(n)||n<=0)continue;
  historicalTotal+=n;
  const name=cap(item.entry_port);
  const normalized=name.toLowerCase();
  if(!PORTS[normalized])continue;
  const row=counts.get(normalized)??{port:name,shipments:0};
  row.shipments+=n;
  counts.set(normalized,row);
 }
 if(!historicalTotal)return fail("ImportYeti has no historical arrival-port mix for this company.");
 const geo=(await geocodeStreet(cap(company.address_line1),destination.city,destination.state))
   ??(await geocode(destination.city,destination.state));
 if(!geo)return fail("Unable to validate the destination city coordinates; no guessed routing cost was calculated.");

 const diesel=await fetchLatestDieselPrice(auth.admin);
 const modeled:ScenarioRoute[]=[];
 // Top five named ports cover the majority of company history in the
 // standard ImportYeti case. The others remain in the denominator.
 let unavailableRoutes=0;
 for(const [name,port] of [...counts.entries()].sort((a,b)=>b[1].shipments-a[1].shipments).slice(0,5)){
  const point=PORTS[name];
  const result=await routeMiles({
   fromLat:point.lat,fromLon:point.lon,toLat:geo.lat,toLon:geo.lon,
  });
  if(result.source!=="osrm"){unavailableRoutes++;continue;}
  if(result.miles>500)continue; // over 500 miles belongs to linehaul/intermodal
  const rate=estimateDrayageCost({
    pod_unloc:point.code,dest_city:destination.city,
    dest_state:destination.state,container_count:1,container_type:"40FT",
    miles:result.miles,diesel_usd_gal:diesel,
  });
  modeled.push({
    port:port.port,code:point.code,historicalShipments:port.shipments,
    miles:result.miles,source:"osrm",costPer40ft:rate.cost,
  });
 }
 const out=computeScenario(annualTeu,historicalTotal,modeled);
 if(!out)return fail("No road-verified drayage lanes within 500 miles could be calculated. No BOL port was inferred.");
 const uncertainty=geo.precision==="census_street"?0.25:0.40;
 return json({
  ok:true,available:true,method:"historical_port_mix_to_company_address",
  confidence:"low", read_only:true, provider:"ImportYeti",
  year_start:months[11].month_date, year_end:months[0].month_date,
  destination_city:destination.city,destination_state:destination.state,
  destination_precision:geo.precision,
  annual_teu:annualTeu, historical_shipments:historicalTotal,
  routes_without_road_distance:unavailableRoutes,
  fuel_rate_source:diesel!=null?"EIA diesel indexed":"flat fuel fallback",
  ...out,
  low:Math.round(out.value*(1-uncertainty)),
  high:Math.round(out.value*(1+uncertainty)),
  disclaimer:"Low-confidence planning scenario: historic company port shares, 12-month TEU, modeled 40FT unit cost and road distance to reported company location (street-matched if Census lookup succeeds; city centroid otherwise). Does not establish actual BOL port, destination facility, carrier charge or quote. Ports over 500 miles excluded.",
 });
});
