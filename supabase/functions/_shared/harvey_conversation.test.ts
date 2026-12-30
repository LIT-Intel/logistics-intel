import { resolveScopedQuestion, looksLikeRefinement } from "./harvey_conversation.ts";
function assert(value:unknown,label:string) { if (!value) throw new Error(label); }
Deno.test("Harvey state search and successive refinements preserve criteria",()=>{
 const first=resolveScopedQuestion("Find 25 Georgia companies using DSV; exclude freight forwarders");
 assert(first?.scope.state==="Georgia" && first.scope.exclude && first.scope.provider==="DSV","initial");
 const second=resolveScopedQuestion("What about Texas?",first?.question);
 assert(second?.scope.state==="Texas" && second.scope.exclude && second.scope.provider==="DSV","state");
 const third=resolveScopedQuestion("Only 10",second?.question);
 assert(third?.scope.limit===10 && third.scope.state==="Texas" && third.scope.exclude,"limit");
});
Deno.test("Harvey exact directory searches and limits",()=>{
 const first=resolveScopedQuestion("Find 25 companies in Georgia");
 assert(first?.directory?.state==="Georgia" && first.directory.limit===25,"directory");
 assert(resolveScopedQuestion("Only 5",first?.question)?.directory?.limit===5,"limit");
 assert(!resolveScopedQuestion("Only 99",first?.question),"directory hard cap");
});
Deno.test("Harvey refuses unsupported filters instead of silently dropping them",()=>{
 const previous="Find 25 companies in Georgia using DSV";
 for (const q of ["Only Germany","Only manufacturers","What about Georgia and Texas","Only 10 TEU","Exclude DSV","What about air shipments"]) {
  assert(!resolveScopedQuestion(q,previous) && looksLikeRefinement(q),q);
 }
 assert(!resolveScopedQuestion("Find 25 companies in Georgia using DSV with 100 TEU"),"TEU");
 assert(!resolveScopedQuestion("Find 25 companies in Georgia using DSV and Expeditors"),"multiple providers");
 assert(!resolveScopedQuestion("Only 10","Find companies with current DSV shipments"),"prior unsupported criteria");
 assert(!resolveScopedQuestion("What about Texas?"),"missing prior");
});
Deno.test("Harvey nationwide provider search can be narrowed",()=>{
 const first=resolveScopedQuestion("Find 25 companies using DSV");
 assert(first?.scope.state===null && first.scope.provider==="DSV","nationwide");
 assert(resolveScopedQuestion("Only Georgia",first?.question)?.scope.state==="Georgia","narrow state");
});
