import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase",()=>({supabase:{}}));
import { summarizePorts, canonicalPort } from "./CompanyPortIntelligence";

describe("canonical company port intelligence",()=>{
  it("uses persisted port codes instead of guessing from a display name",()=>{
    const rows=[
      {entry_port:"Long Beach, California",entry_port_code:"USLGB",shipments:239,teu:259,updated_at:null},
      {entry_port:"Long Beach, Ca",entry_port_code:"USLGB",shipments:27,teu:44,updated_at:null},
      {entry_port:"Los Angeles, California",entry_port_code:"USLAX",shipments:40,teu:80,updated_at:null},
    ];
    const result=summarizePorts(rows,{USLGB:"Port of Long Beach",USLAX:"Port of Los Angeles"});
    expect(result).toHaveLength(2);
    expect(result.find(r=>r.code==="USLGB")).toMatchObject({name:"Port of Long Beach",shipments:266,teu:303});
    expect(result.find(r=>r.code==="USLAX")).toMatchObject({name:"Port of Los Angeles",shipments:40,teu:80});
    expect(result.reduce((n,p)=>n+p.share,0)).toBeCloseTo(100);
  });
  it("never assigns a canonical code to an unrecognized port or DHL hub",()=>{
    expect(canonicalPort("Dhl Los Angeles Hub, Ca")?.code).toBeNull();
    expect(canonicalPort("Benito Juarez")?.code).toBeNull();
    expect(canonicalPort("All Other U.S. Ports")).toBeNull();
  });
  it("distinguishes recorded historical rollups from missing TEU",()=>{
    const result=summarizePorts([{entry_port:"Savannah, Georgia",entry_port_code:null,shipments:4,teu:null,updated_at:null}],{});
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({shipments:4,teu:null,code:null});
  });
});
