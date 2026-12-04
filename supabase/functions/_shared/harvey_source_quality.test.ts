import {classifyPort,classifyTeu,classifyMode,verifiedPortCodes,verifiedPortAliases} from "./harvey_source_quality.ts";
const ok=(v:boolean,m:string)=>{if(!v)throw Error(m)};
Deno.test("country destinations are not ports",()=>{
 const r=classifyPort("United States of America");
 ok(r.value==="United States of America" && r.source_port_code_present===false && r.reason==="country_or_generic_location","country claimed port");
 ok(classifyPort("Savannah, Ga.").reason==="unverified_port_name","name-only port trusted");
 const coded=classifyPort("Los Angeles, Ca","USLAX");
 ok(coded.source_port_code_present && coded.reason===null,"valid source port code not recognized");
});
Deno.test("missing TEU is null and never zero",()=>{
 ok(classifyTeu(null).value===null && classifyTeu(null).status==="missing","null converted to zero");
 ok(classifyTeu("").value===null,"empty TEU converted to zero");
 ok(classifyTeu(-2).status==="invalid","negative TEU accepted");
 ok(classifyTeu("7.5").value===7.5,"reported TEU lost");
});
Deno.test("transport mode is not inferred from BOL existence",()=>{
 ok(classifyMode(null).value===null && classifyMode(null).status==="missing","invented mode");
 ok(classifyMode("ocean").status==="source_labeled_ocean","source mode not retained");
 ok(classifyMode("unknown-format").status==="unrecognized_source_label","unknown mode accepted");
});

Deno.test("port registry verification only trusts exact source-attributed codes",async()=>{
 const calls:string[]=[];
 const chain:any={select(v:string){calls.push("select:"+v);return this},
   async in(k:string,values:string[]){calls.push("in:"+k+"="+values.join(","));
     return {data:[{port_code:"USLAX",verified_source:"UN/LOCODE"},
       {port_code:"USLGB",verified_source:"unverified"}],error:null};}};
 const result=await verifiedPortCodes({from:(t:string)=>{calls.push(t);return chain}},
   ["USLAX","USLGB","XXZZZ","invalid","USLAX"]);
 ok(result.has("USLAX")&&!result.has("USLGB")&&!result.has("XXZZZ"),
   "unverified or unknown code considered verified");
 ok(calls.includes("lit_ports"),"canonical reference not queried");
});
Deno.test("port registry outage fails closed",async()=>{
 const chain:any={select(){return this},async in(){return {data:null,error:{message:"offline"}}}};
 const out=await verifiedPortCodes({from:()=>chain},["USLAX"]);
 ok(out.size===0,"registry outage incorrectly marked ports verified");
});

Deno.test("valid port codes still require the correct provider alias",async()=>{
 const client={
  from(table:string){
    const chain:any={select(){return this},eq(){return this},
      async in(){
        return table==="lit_ports"
          ? {data:[{port_code:"USLAX",verified_source:"UN/LOCODE"}],error:null}
          : {data:[{port_code:"USLAX",alias_normalized:"los angeles, ca",provider:"importyeti"}],error:null};
      }};
    return chain;
  }
 };
 const allowed=await verifiedPortAliases(client,"importyeti",[
  {code:"USLAX",name:"Los Angeles, Ca"},
  {code:"USLAX",name:"United States of America"}
 ]);
 ok(allowed.has("USLAX|los angeles, ca")&&!allowed.has("USLAX|united states of america"),
   "mismatched country label accepted as verified port");
 const wrong=await verifiedPortAliases(client,"unified",[{code:"USLAX",name:"Los Angeles, Ca"}]);
 ok(wrong.size===0,"alias from a different provider was trusted");
});
