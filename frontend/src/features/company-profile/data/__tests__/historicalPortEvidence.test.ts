import {describe,it,expect} from "vitest";
import {historicalTopPortForCountry,summarizeHistoricalPortPairs,withHistoricalPortEvidence,decorateLaneCards} from "../historicalPortEvidence";
import type {ProfileView} from "../selectors";

const data=[
 {exit_port_country:"Vietnam",exit_port:"Vung Tau",entry_port:"Savannah, Georgia",entry_port_code:null,shipments:390},
 {exit_port_country:"Vietnam",exit_port:"Vung Tau",entry_port:"Savannah, Georgia",entry_port_code:null,shipments:1},
 {exit_port_country:"Vietnam",exit_port:"Shanghai",entry_port:"Long Beach, California",entry_port_code:"USLGB",shipments:10},
 {exit_port_country:"Indonesia",exit_port:"Jakarta",entry_port:"Norfolk, Virginia",entry_port_code:null,shipments:27},
];
describe("historical port evidence contract",()=>{
 it("aggregates identical port pairs by origin country without inventing a date",()=>{
  expect(summarizeHistoricalPortPairs(data)).toHaveLength(3);
  expect(historicalTopPortForCountry(data,"VN")).toMatchObject({
   originPort:"Vung Tau",entryPort:"Savannah, Georgia",historicalShipments:391,
  });
  expect(historicalTopPortForCountry(data,"ID")?.entryPort).toBe("Norfolk, Virginia");
  expect(historicalTopPortForCountry(data,"PH")).toBeNull();
 });
 it("preserves dated BOL counts while labeling historical ports separately",()=>{
  const original={
   lanes:[{key:"VN-US",oc:"VN",origin:"Vietnam",label:"Vietnam → U.S. (arrival port unverified or mixed)",sub:"",shipmentsN:33,dPort:"",oPort:""}],
   story:{topLane:"Vietnam → U.S. (arrival port unverified or mixed)",shipments:"427"},
  } as unknown as ProfileView;
  const view=withHistoricalPortEvidence(original,data);
  expect(view.lanes[0].label).toContain("Savannah");
  expect(view.lanes[0].sub).toMatch(/391 historical shipments; dated BOL port not confirmed/);
  expect(view.lanes[0].dPort).toBe("");
  expect(view.lanes[0].shipmentsN).toBe(33);
  expect(view.story.shipments).toBe("427");
  expect(original.lanes[0].label).toMatch(/arrival port unverified/);
 });
 it("shows the same historical port pairing on lane cards",()=>{
  const result=decorateLaneCards({lanesD:[{key:"VN-US",oc:"VN",label:"Vietnam → U.S. (arrival port unverified or mixed)",route:"",valN:33}]},data);
  expect(result.lanesD[0].label).toContain("Savannah");
  expect(result.lanesD[0].route).toContain("Vung Tau");
  expect(result.lanesD[0].valN).toBe(33);
 });
});
