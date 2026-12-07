import {describe,it,expect} from "vitest";
import {buildRevenueOpportunity, type DrayagePlanningScenario} from "../revenueOpportunity";
const scenario:DrayagePlanningScenario={
 method:"historical_port_mix_to_company_address",
 value:475000,low:356250,high:593750,
 annual_teu:830,modeledTeu:720,excludedTeu:110,coveragePct:86.7,
 destination_city:"Duncan",destination_state:"SC",
 fuel_rate_source:"EIA diesel indexed",destination_precision:"census_street",
 year_start:"2025-12-01",year_end:"2026-11-01",
 breakdown:[{port:"Charleston, South Carolina",code:"USCHS",miles:190,
  sharePct:86.7,allocatedTeu:720,estimatedUsd:475000}],
};
describe("Drayage modeled opportunity, no BOL arrival-port fabrication",()=>{
 it("shows a transparently low confidence scenario in annual revenue without inventing BOL matching",()=>{
  const report=buildRevenueOpportunity({companyName:"Fehrer",teu12m:830,drayagePlanningScenario:scenario,benchmarkLanes:[]});
  const line=report.serviceLines.drayage;
  expect(line).toMatchObject({status:"ok",confidence:"low",value:475000});
  expect(line.reason).toMatch(/not observed drayage/);
  expect(line.inputs.some(r=>r.label==="Modeled \/ excluded TEU"&&r.value==="720 / 110")).toBe(true);
  expect(line.breakdown?.[0].route).toContain("Charleston");
  expect(report.totalAddressableSpend).toBeGreaterThanOrEqual(475000);
 });
 it("keeps unavailable state when there is no road-verified modeled scenario",()=>{
  const line=buildRevenueOpportunity({drayageUnavailableReason:"No reliable road-mile evidence",benchmarkLanes:[]}).serviceLines.drayage;
  expect(line.status).toBe("not_calculated");
  expect(line.value).toBeNull();
  expect(line.reason).toContain("No reliable road-mile evidence");
 });
 it("prefers per-BOL rollup to company-level port scenario, never combines both",()=>{
  const line=buildRevenueOpportunity({drayagePlanningScenario:scenario,
   drayageRollupRoutes:[{pod_unloc:"USSAV",destination_city:"Duncan",destination_state:"SC",miles:185,
    containers_eq:1.8,est_cost_usd:1200,est_cost_low_usd:900,est_cost_high_usd:1500,bol_count:1}],
   benchmarkLanes:[]}).serviceLines.drayage;
  expect(line.value).toBe(1200);
  expect(line.confidence).toBe("medium");
 });
});
