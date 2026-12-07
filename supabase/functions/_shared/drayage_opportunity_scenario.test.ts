import {computeScenario} from "./drayage_opportunity_scenario.ts";
const check=(v:boolean,m:string)=>{if(!v)throw Error(m)};
Deno.test("historical mix never reallocates unverified or long-haul port share",()=>{
  const out=computeScenario(830,100,[
    {port:"Charleston",code:"USCHS",historicalShipments:70,miles:195,source:"osrm",costPer40ft:1500},
    {port:"Savannah",code:"USSAV",historicalShipments:10,miles:250,source:"osrm",costPer40ft:1750},
  ]);
  check(out!==null,"scenario missing");
  check(out!.coveragePct===80,"uncovered historical share incorrectly included");
  check(out!.modeledTeu===664 && out!.excludedTeu===166,"uncovered TEU reallocated");
  const expected=Math.round(830*.70*1500/1.8)+Math.round(830*.10*1750/1.8);
  check(out!.value===expected,"incorrect weighted cost");
  check(out!.low===Math.round(expected*.75)&&out!.high===Math.round(expected*1.25),"range invalid");
});
Deno.test("no BOL port identity or bogus route cannot create spend",()=>{
  check(computeScenario(830,100,[])===null,"empty routes created dollars");
  check(computeScenario(0,100,[{port:"Charleston",code:"USCHS",historicalShipments:100,miles:200,source:"osrm",costPer40ft:1000}])===null,"zero TEU priced");
  check(computeScenario(830,100,[{port:"Charleston",code:"USCHS",historicalShipments:100,miles:600,source:"osrm",costPer40ft:1000}])===null,"600 mile domestic linehaul treated as drayage");
  check(computeScenario(830,100,[{port:"Charleston",code:"USCHS",historicalShipments:100,miles:200,source:"haversine" as "osrm",costPer40ft:1000}])===null,"non road-verified mileage accepted");
});
Deno.test("historical counts cannot exceed the reported denominator",()=>{
  check(computeScenario(830,10,[{port:"Charleston",code:"USCHS",historicalShipments:11,miles:200,source:"osrm",costPer40ft:1000}])===null,"bad denominator accepted");
});
