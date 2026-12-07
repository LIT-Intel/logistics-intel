import {reconcileExactBolPorts} from "./fehrer_port_reconciliation.ts";
const check=(x:boolean,m:string)=>{if(!x)throw Error(m);};
const registry=[{code:"USLAX",name:"Port of Los Angeles",verified_source:"UN/LOCODE" as const},
 {code:"USLGB",name:"Port of Long Beach",verified_source:"UN/LOCODE" as const}];
const target=[{bol_number:"CHSL573730695BUD",house_bol:null,master_bol:"HLCUBUD261002431"}];
Deno.test("exact BOL with verified code and port name qualifies",()=>{
 const out=reconcileExactBolPorts(target,[{bol_number:"CHSL573730695BUD",port_of_unlading:"Port of Los Angeles",
  port_of_unlading_code:"USLAX",source:"lit_na_import_shipments"}],registry);
 check(out.length===1 && out[0].port_code==="USLAX" && out[0].match_type==="exact_bol","exact verified port not selected");
});
Deno.test("master-only BOL never assigns an arrival port to houses",()=>{
 const out=reconcileExactBolPorts(target,[{bol_number:"HLCUBUD261002431",
  port_of_unlading:"Port of Los Angeles",port_of_unlading_code:"USLAX",
  source:"lit_na_import_shipments"}],registry);
 check(out.length===0,"master-only record contaminated house BOL");
});
Deno.test("inland and country labels cannot inherit a verified port code",()=>{
 for(const label of ["Gadsden","United States of America","Charleston, South Carolina"]){
 const out=reconcileExactBolPorts(target,[{bol_number:target[0].bol_number,
  port_of_unlading:label,port_of_unlading_code:"USLAX",source:"lit_na_import_shipments"}],registry);
 check(out.length===0,"unknown name given unrelated code was falsely verified");
 }
});
Deno.test("conflicting exact-match destination codes fail closed",()=>{
 const out=reconcileExactBolPorts(target,[
 {bol_number:target[0].bol_number,port_of_unlading:"Port of Los Angeles",port_of_unlading_code:"USLAX",source:"lit_na_import_shipments"},
 {bol_number:target[0].bol_number,port_of_unlading:"Port of Long Beach",port_of_unlading_code:"USLGB",source:"lit_na_import_shipments"},
 ],registry);
 check(out.length===0,"conflicting ports were accepted");
});
Deno.test("no source records yield zero verified ports",()=>{
 check(reconcileExactBolPorts(target,[],registry).length===0,"fabricated port in empty source");
});
