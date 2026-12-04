import {validateResearchPlan} from "./harvey_intent_planner.ts";
const check=(p:boolean,m:string)=>{if(!p)throw new Error(m)};
const sample={
 version:"harvey_intent_v1",intent:"trade_lane",shipping_mode:"ocean",
 geography:"Georgia",company:null,requested_metric:"verified TEU",
 answerable_by:"verified_shipment_tool_required",
 explanation:"You want Georgia importers with German loading ports and verified TEU.",
 next_question:"Should I exclude freight forwarders?",
};
Deno.test("validates a descriptive query plan but does not invent execution",()=>{
 const plan=validateResearchPlan(sample);
 check(!!plan&&plan.shipping_mode==="ocean","wrong intent");
 check(plan?.answerable_by==="verified_shipment_tool_required","incorrect routing");
});
Deno.test("rejects model-generated SQL, unknown action and absent explanation",()=>{
 check(validateResearchPlan({...sample,answerable_by:"execute_sql"})===null,"unsafe tool route");
 check(validateResearchPlan({...sample,intent:"send_email"})===null,"unknown action");
 check(validateResearchPlan({...sample,explanation:" "})===null,"empty interpretation");
});
