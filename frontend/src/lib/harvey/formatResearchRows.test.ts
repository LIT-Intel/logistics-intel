import {describe,it,expect} from "vitest";
import {formatHarveyResearchRows} from "./formatResearchRows";
describe("Harvey Pulse evidence presentation",()=>{
 it("retains historical source identities and shipment counts",()=>{
  const [row]=formatHarveyResearchRows("historical_lane_market",[{source_company_key:"company/fehrer",exit_port_country:"Germany",entry_port_code:"USCHS",historical_recorded_shipments:12}]);
  expect(row).toContain("company/fehrer");expect(row).toContain("USCHS");expect(row).toContain("12 historical recorded shipments");expect(row).not.toContain("Unnamed company");
 });
 it("separates unverified BOL locations and missing TEU",()=>{
  const [row]=formatHarveyResearchRows("dated_bol_evidence",[{bol_number:"test-BOL",reported_destination_location:"Atlanta",destination_port_quality:"source_location_not_verified_as_port",reported_teu:null}]);
  expect(row).toContain("Arrival port not verified");expect(row).toContain("Reported destination location: Atlanta");expect(row).toContain("TEU unavailable");
 });
 it("distinguishes historical source labels from verified codes",()=>{
  const [row]=formatHarveyResearchRows("historical_company_port_lanes",[{entry_port:"Charleston, South Carolina",entry_port_quality:"unverified_port_name",historical_recorded_shipments:0}]);
  expect(row).toContain("unverified port name");expect(row).toContain("0 historical recorded shipments");
 });
 it("only emits safe HTTPS website links",()=>{
  const [row]=formatHarveyResearchRows("directory_company_search",[{company_name:"Example [name]",website:"javascript:alert(1)"}]);
  expect(row).not.toContain("javascript:");expect(row).not.toContain("[name]");
 });
});
