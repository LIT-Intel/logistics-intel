import {describe,it,expect,vi,beforeEach} from "vitest";
vi.mock("@/lib/supabase",()=>({supabase:{functions:{invoke:vi.fn()}}}));
import {supabase} from "@/lib/supabase";
import {getAuthorizedCompanyEvidencePage,getAuthorizedCompanyEvidenceAll} from "./harveyCompanyEvidence";
const org="11111111-1111-4111-8111-111111111111";
const invoke=vi.mocked(supabase.functions.invoke);
describe("authorized company evidence browser adapter",()=>{
 beforeEach(()=>invoke.mockReset());
 it("sends the tenant org and bounded query through the Edge Function",async()=>{
   invoke.mockResolvedValueOnce({data:{ok:true,rows:[{id:"bol1"}],has_more:false,next_offset:null},error:null} as never);
   const result=await getAuthorizedCompanyEvidencePage<{id:string}>("bols","company/tesla",org,0,25);
   expect(result.rows).toEqual([{id:"bol1"}]);
   expect(invoke).toHaveBeenCalledWith("harvey-company-evidence",{
     body:{kind:"bols",companyKey:"tesla",orgId:org,offset:0,limit:25,sort:"asc"}
   });
 });
 it("does not conflate entitlement denial with empty evidence",async()=>{
   invoke.mockResolvedValueOnce({data:{ok:false,error:"shipment_evidence_not_authorized"},error:null} as never);
   await expect(getAuthorizedCompanyEvidencePage("ports","tesla",org,0)).rejects.toThrow("not enabled");
 });
 it("detects invalid cursors instead of returning a partial archive",async()=>{
   invoke.mockResolvedValueOnce({data:{ok:true,rows:[1],has_more:true,next_offset:999},error:null} as never);
   await expect(getAuthorizedCompanyEvidenceAll<number>("bols","tesla",org,50)).rejects.toThrow("pagination");
 });
 it("preserves descending dossier sort",async()=>{
   invoke.mockResolvedValueOnce({data:{ok:true,rows:[{bol_date:"2026-09-25"}],has_more:false,next_offset:null},error:null} as never);
   await getAuthorizedCompanyEvidenceAll("bols","tesla",org,500,"desc");
   expect(invoke).toHaveBeenCalledWith("harvey-company-evidence",{
     body:{kind:"bols",companyKey:"tesla",orgId:org,offset:0,limit:50,sort:"desc"}
   });
 });
});
