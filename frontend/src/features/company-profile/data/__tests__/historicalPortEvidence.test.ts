import {describe,it,expect} from "vitest";
import {historicalTopPortForCountry,summarizeHistoricalPortPairs,summarizeHistoricalArrivalPorts,withHistoricalPortEvidence,decorateLaneCards} from "../historicalPortEvidence";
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

describe("Fehrer historical port provenance regression (#221)",()=>{
 const fehrer=[
  {exit_port_country:"Germany",exit_port:"Bremerhaven",entry_port:"Charleston, South Carolina",entry_port_code:null,shipments:3795},
  {exit_port_country:"Germany",exit_port:"Stade",entry_port:"Charleston, South Carolina",entry_port_code:null,shipments:1906},
  {exit_port_country:"Germany",exit_port:"Hamburg",entry_port:"Charleston, South Carolina",entry_port_code:null,shipments:156},
  {exit_port_country:"Germany",exit_port:"Bremerhaven",entry_port:"New York/Newark Area, Newark, New Jersey",entry_port_code:null,shipments:153},
  {exit_port_country:"Germany",exit_port:"Stade",entry_port:"New York/Newark Area, Newark, New Jersey",entry_port_code:null,shipments:25},
  {exit_port_country:"Germany",exit_port:"Bremerhaven",entry_port:"Savannah, Georgia",entry_port_code:null,shipments:109},
  {exit_port_country:"Taiwan",exit_port:"Taipei",entry_port:"Charleston, South Carolina",entry_port_code:null,shipments:102},
 ];
 it("groups all German historic arrival-port names without double-listing Charleston",()=>{
  const ports=summarizeHistoricalArrivalPorts(fehrer,"DE");
  expect(ports).toHaveLength(3);
  expect(ports[0]).toMatchObject({
   originCountry:"Germany", arrivalPort:"Charleston, South Carolina",
   historicalShipments:5857,
  });
  expect(ports[0].originPorts).toEqual(["Bremerhaven","Stade","Hamburg"]);
  expect(ports[1].arrivalPort).toContain("New York/Newark");
  expect(ports[1].historicalShipments).toBe(178);
  expect(ports[2].arrivalPort).toBe("Savannah, Georgia");
  expect(ports[2].historicalShipments).toBe(109);
  expect(summarizeHistoricalArrivalPorts(fehrer,"TW")).toHaveLength(1);
 });
 it("shows a historical German-origin Charleston route but never fills the dated BOL port",()=>{
  const view={lanes:[{key:"DE-US",oc:"DE",origin:"Germany",label:"Germany → U.S. · arrival port unverified",sub:"",shipmentsN:21,dPort:"",oPort:""}],story:{topLane:"Germany → U.S. · arrival port unverified",shipments:"21"}} as unknown as ProfileView;
  const decorated=withHistoricalPortEvidence(view,fehrer);
  expect(decorated.lanes[0].label).toContain("Charleston");
  expect(decorated.lanes[0].sub).toContain("3,795 historical shipments");
  expect(decorated.lanes[0].dPort).toBe("");
  expect(decorated.lanes[0].shipmentsN).toBe(21);
  expect(decorated.story.shipments).toBe("21");
  expect(fehrer.every(x=>x.entry_port_code===null)).toBe(true);
 });
});
