/**
 * Strict read-only ImportYeti BOL port candidate extraction.
 * Source-reported arrival port != independently verified port identity.
 */
export type SourcePortCandidate={
  bol_number:string;
  entry_port:string|null;
  port_code:string|null;
  status:"source_reported_unverified"|"unavailable"|"identity_mismatch";
};
const clean=(v:unknown):string|null=>typeof v==="string"&&v.trim()?v.trim():null;
const id=(v:unknown):string=>(clean(v)??"").replace(/\s+/g,"").toUpperCase();
export function readImportYetiArrivalPort(raw:unknown,requestedBol:string):SourcePortCandidate{
 const target=id(requestedBol);
 const obj=(raw&&typeof raw==="object"?raw:{}) as Record<string,unknown>;
 const d=(obj.data&&typeof obj.data==="object"?obj.data:obj) as Record<string,unknown>;
 const sourceId=id(d.bol_number??d.display_bol_number);
 if(!target || !sourceId || sourceId!==target)return {bol_number:target,entry_port:null,port_code:null,status:"identity_mismatch"};
 const name=clean(d.port_of_unlading)??clean(d.entry_port);
 const code=clean(d.port_of_unlading_code)??clean(d.entry_port_code);
 if(!name || /^(united states( of america)?|usa|us|gadsden|unknown)$/i.test(name))
   return {bol_number:target,entry_port:null,port_code:null,status:"unavailable"};
 return {bol_number:target,entry_port:name,port_code:code,status:"source_reported_unverified"};
}
export function validateAuditRequest(raw:unknown):{company_id:string;bol_numbers:string[]}|null {
 if(!raw || typeof raw!=="object")return null;
 const req=raw as Record<string,unknown>;
 // Fixed scope for Issue #221; expand only after a reviewed entitlement model.
 if(req.company_id!=="fehrer-automotive-north-america"||!Array.isArray(req.bol_numbers)||
    req.bol_numbers.length<1||req.bol_numbers.length>3)return null;
 const ids=req.bol_numbers.map(id);
 if(ids.some(x=>!x||x.length>45||!/^[A-Z0-9-]+$/.test(x)))return null;
 if(new Set(ids).size!==ids.length)return null;
 return {company_id:req.company_id,bol_numbers:ids};
}
