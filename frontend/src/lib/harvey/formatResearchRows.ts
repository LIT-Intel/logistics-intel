// Format only returned evidence; never reinterpret directory locations as freight lanes.
type ResearchRow = Record<string,unknown>;
const txt=(v:unknown,max=160)=>typeof v==="string"?v.trim().slice(0,max).replace(/[\[\]<>\x00-\x1f\x7f]/g,""):"";
const metric=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>=0?v.toLocaleString("en-US"):null;
const link=(v:unknown)=>{if(typeof v!=="string"||v.length>250)return null;try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password?u.toString().replace(/\(/g,"%28").replace(/\)/g,"%29"):null;}catch{return null}};
const join=(values:string[])=>values.filter(Boolean).join(" · ");
export function formatHarveyResearchRows(mode:string|undefined,rows:ResearchRow[]|undefined):string[] {
 if(!Array.isArray(rows))return [];
 return rows.slice(0,mode==="historical_company_port_lanes"?20:15).map((r,i)=>{
  let line:string;
  if(mode==="historical_company_port_lanes"){
   const count=metric(r.historical_recorded_shipments);
   line=join([txt(r.exit_port)||"Unknown origin",txt(r.entry_port)||"Unknown arrival label",txt(r.entry_port_quality).replaceAll("_"," "),count===null?"Historical count unavailable":count+" historical recorded shipments"]);
  }else if(mode==="historical_lane_market"){
   const count=metric(r.historical_recorded_shipments);
   line=join([txt(r.source_company_key)||"Source identity unavailable",txt(r.exit_port_country),txt(r.entry_port_code),count===null?"Historical count unavailable":count+" historical recorded shipments"]);
  }else if(mode==="dated_bol_evidence"){
   line=join([txt(r.bol_number)||"Source BOL record",txt(r.bol_date),
    r.destination_port_quality==="verified_registry_code"?txt(r.destination_port):"Arrival port not verified",
    txt(r.reported_destination_location)?"Reported destination location: "+txt(r.reported_destination_location):"",metric(r.reported_teu)===null?"TEU unavailable":metric(r.reported_teu)+" reported TEU"]);
  }else{
   const name=txt(r.company_name)||txt(r.source_company_key)||"Source identity unavailable",url=link(r.website);
   const location=[txt(r.city),txt(r.state)].filter(Boolean).join(", ");
   line=join([url?"["+name+"]("+url+")":name,location,txt(r.source)?"Directory source: "+txt(r.source,60):""]);
  }
  return (i+1)+". "+line;
 });
}
