import {describe,it,expect,vi} from "vitest";
vi.mock("@/components/LaneMap",()=>({default:()=>null}));
import {normalizeUnifiedShipments} from "../normalizeShipments";
import {computeView,match} from "../selectors";
import {toGlobeLanes} from "../../components/overview/LaneMap";
import {withHistoricalPortEvidence} from "../historicalPortEvidence";
import type {ProfileActions, ProfileState} from "../types";

const base={
 id:"one",bol_number:"BOL-1",house_bol:null,master_bol:null,
 bol_date:"2026-10-20",scac:"ZIMU",carrier_name:"ZIM",shipper_name:"Supplier",
 origin_country:"Vietnam",origin_country_code:"VN",destination_country_code:"US",
 origin_port:"Xa Hai Phong",destination_port:"Atlanta",
 hs_code:null,product_description:"Textiles",container_count:1,teu:2,
 weight_kg:null,lcl:false,load_type:"FCL",shipping_cost_usd:2000,
 container_type:"40HC",ingest_source:"snapshot",
};
const actions:ProfileActions={toggle(){},preset(){},range(){},metric(){},brushStart(){},brushMove(){},hover(){},trace(){},pin(){}};
const state=(m0:number,m1:number):ProfileState=>({m0,m1,preset:null,metric:"shipments",f:{},trace:null,hover:null,pins:[],intro:false,disp:null});

describe("exact-port integrity",()=>{
 it("preserves supplier locality but does not label inland Atlanta an ocean port",()=>{
  const ds=normalizeUnifiedShipments([base],new Date("2026-12-04"));
  expect(ds.rows[0].originLocality).toBe("Xa Hai Phong");
  expect(ds.rows[0].entryPort).toBe("");
  expect(ds.rows[0].dPort).toBe("");
  const v=computeView(ds,state(0,ds.lastMi),actions);
  expect(v.entryPorts).toHaveLength(0);
  expect(v.originLocalities.map(x=>x.key)).toContain("Xa Hai Phong");
  expect(v.lanes[0].label).toMatch(/arrival port unverified/i);
  const corridors=toGlobeLanes(v.lanes);
  expect(corridors).toHaveLength(1);
  expect(corridors[0].toMeta?.label).toMatch(/country centroid.*port unknown/i);
  expect(corridors[0].fromMeta?.label).toMatch(/illustrative country origin/i);
 });
 it("uses recorded historical Vung Tau to Savannah for the map without claiming a dated BOL port",()=>{
  const ds=normalizeUnifiedShipments([base],new Date("2026-12-04"));
  const plain=computeView(ds,state(0,ds.lastMi),actions);
  const withPorts=withHistoricalPortEvidence(plain,[{
    exit_port_country:"Vietnam",exit_port:"Vung Tau",entry_port:"Savannah, Georgia",entry_port_code:null,shipments:391
  }]);
  expect(withPorts.lanes[0].dPort).toBe("");
  expect(withPorts.lanes[0].label).toContain("Savannah");
  expect(withPorts.lanes[0].sub).toMatch(/historical/);
  const mapped=toGlobeLanes(withPorts.lanes);
  expect(mapped[0].fromMeta?.label).toContain("Vung Tau");
  expect(mapped[0].toMeta?.label).toContain("Savannah");
  expect(mapped[0].toMeta?.label).toContain("historical route");
 });
 it("offers a verified history arrival port as an exact-match filter",()=>{
  const source={...base,id:"two",bol_number:"BOL-2",ingest_source:"history",destination_port:"Long Beach, Ca"};
  const ds=normalizeUnifiedShipments([base,source],new Date("2026-12-04"));
  const v=computeView(ds,state(0,ds.lastMi),actions);
  expect(v.entryPorts.map(x=>x.key)).toEqual(["Long Beach, Ca"]);
  const st=state(0,ds.lastMi);st.f.entryPort=["Long Beach, Ca"];
  expect(ds.rows.filter(r=>match(r,st,null)).map(r=>r.id)).toEqual(["BOL-2"]);
  const filtered=computeView(ds,st,actions);
  expect(filtered.lanes[0].label).toContain("Long Beach, Ca");
  expect(filtered.S.shipments).toBe(1);
 });
 it("does not mistake similarly named country or inland destinations for a port",()=>{
  const rows=[
   {...base,id:"x",bol_number:"X",ingest_source:"history",destination_port:"El Monte"},
   {...base,id:"y",bol_number:"Y",ingest_source:"history",destination_port:"United States of America"},
  ];
  const ds=normalizeUnifiedShipments(rows,new Date("2026-12-04"));
  expect(ds.rows.every(r=>!r.entryPort)).toBe(true);
 });
});
