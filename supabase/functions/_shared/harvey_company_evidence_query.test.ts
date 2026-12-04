import {parseCompanyEvidenceQuery} from "./harvey_company_evidence_query.ts";
const org="11111111-1111-4111-8111-111111111111";
const valid={kind:"bols",orgId:org,companyKey:"tesla",limit:25,offset:0};
const assert=(x:boolean,m:string)=>{if(!x)throw Error(m)};
Deno.test("accepts bounded, org-scoped BOL and port queries",()=>{
 const a=parseCompanyEvidenceQuery(valid);
 assert(a?.kind==="bols"&&a.limit===25&&a.offset===0,"valid BOL query rejected");
 const b=parseCompanyEvidenceQuery({...valid,kind:"ports",limit:50,offset:100});
 assert(b?.kind==="ports"&&b.offset===100,"valid port query rejected");
});
Deno.test("rejects missing tenant identity, injection and bulk retrieval",()=>{
 const bad=[{...valid,orgId:""},{...valid,orgId:"another-org"},
  {...valid,companyKey:"tesla;drop table"},{...valid,companyKey:"company/tesla"},
  {...valid,companyKey:""},{...valid,kind:"admin"},{...valid,limit:51},
  {...valid,limit:0},{...valid,limit:5.5},{...valid,offset:-1},
  {...valid,offset:10001},{...valid,offset:1.1},null,{}];
 for(const q of bad)assert(parseCompanyEvidenceQuery(q)===null,"bad input accepted");
});
