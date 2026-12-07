import {readImportYetiArrivalPort,validateAuditRequest} from "./fehrer_iy_port_audit.ts";
const check=(x:boolean,m:string)=>{if(!x)throw Error(m);};
const ID="CHSL573730695BUD";
Deno.test("source exact BOL returned port is labeled reported, never independently verified",()=>{
 const r=readImportYetiArrivalPort({data:{bol_number:ID,entry_port:"Charleston, South Carolina"}},ID);
 check(r.bol_number===ID&&r.entry_port==="Charleston, South Carolina","reported port lost");
 check(r.status==="source_reported_unverified","unverified provider name promoted to verified");
});
Deno.test("reject mismatched BOL even if a port is present",()=>{
 const r=readImportYetiArrivalPort({data:{bol_number:"OTHER",entry_port:"Charleston, South Carolina"}},ID);
 check(r.status==="identity_mismatch"&&!r.entry_port,"source BOL identity bypassed");
});
Deno.test("generic country and inland locality are not ports",()=>{
 for(const value of ["United States of America","Gadsden","USA","unknown"]){
   const r=readImportYetiArrivalPort({data:{bol_number:ID,port_of_unlading:value}},ID);
   check(r.status==="unavailable","generic destination was treated as port");
 }
});
Deno.test("platform audit request is hard-scoped to Fehrer and max three exact IDs",()=>{
 const valid=validateAuditRequest({company_id:"fehrer-automotive-north-america",bol_numbers:[ID]});
 check(valid?.bol_numbers[0]===ID,"valid bounded audit rejected");
 for(const bad of [
  {company_id:"another-company",bol_numbers:[ID]},
  {company_id:"fehrer-automotive-north-america",bol_numbers:[ID,ID]},
  {company_id:"fehrer-automotive-north-america",bol_numbers:[]},
  {company_id:"fehrer-automotive-north-america",bol_numbers:[ID,"X","Y","Z"]},
  {company_id:"fehrer-automotive-north-america",bol_numbers:["../metadata"]},
 ])check(validateAuditRequest(bad)===null,"out-of-scope paid lookup allowed");
});
