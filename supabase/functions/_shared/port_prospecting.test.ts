import { loadPortOptions, searchPortProspects } from "./port_prospecting.ts";
function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}
Deno.test("port selector uses IY entity values only", async () => {
  const request = async (url: string) => ({
    data: { data: url.includes("Los+Angeles") || url.includes("Los%20Angeles")
      ? [{ entity: "Los Angeles, Ca", shipments: 900 }, { entity: "Los Angeles, Chile", shipments: 12 }]
      : [{ entity: "Long Beach, Ca", shipments: 500 }, { entity: "Long Beach, Ny", shipments: 12 }] },
  });
  const p = await loadPortOptions(request);
  assert(p[0].id === "USLAX" && p[0].candidates.length === 1 &&
    p[0].candidates[0] === "Los Angeles, Ca", "incorrect LA mapping");
  assert(p[1].id === "USLGB" && p[1].candidates.length === 1 &&
    p[1].candidates[0] === "Long Beach, Ca", "incorrect LB mapping");
});
Deno.test("port counts are filtered doc_count rather than lifetime total", async () => {
  const options = [
    { id: "USLAX" as const, label: "Los Angeles", candidates: ["Los Angeles, Ca"] },
    { id: "USLGB" as const, label: "Long Beach", candidates: ["Long Beach, Ca"] },
  ];
  let n = 0;
  const request = async (url: string) => {
    const u = new URL(url);
    assert(u.searchParams.get("entry_port") !== null, "port missing");
    assert(u.searchParams.has("start_date") && u.searchParams.has("end_date"), "date filter missing");
    n++;
    return {
      requestCost: 1,
      data: { totalCompanies: 1, data: [{
        key: "Example Importer",
        doc_count: n === 1 ? 14 : 13,
        total_shipments: 100000,
        company_link: "/company/example-importer",
      }] },
    };
  };
  const response = await searchPortProspects(request, {
    ports: ["USLAX", "USLGB"],
    providerPortNames: { USLAX: "Los Angeles, Ca", USLGB: "Long Beach, Ca" },
    months: 12, minimumDocuments: 25, page: 1, pageSize: 25,
  }, options, { providerUpdated: "08/04/2026" });
  assert(response.results.length === 1, "expected one importer");
  assert(response.results[0].matchedDocuments === 27, "must count filtered matches");
  assert(response.results[0].sourceCompanyKey === "company/example-importer", "bad identity");
  assert(response.window.endDate === "2026-08-04", "bad freshness parsing");
  assert(response.exhaustive === true, "should be complete");
});
Deno.test("rejects unverified provider port values", async () => {
  let called = false;
  try {
    await searchPortProspects(async () => { called = true; return {}; }, {
      ports: ["USLAX"], providerPortNames: { USLAX: "Los Angeles, Chile" },
      months: 12, minimumDocuments: 25, page: 1, pageSize: 25,
    }, [{ id: "USLAX", label: "Port of Los Angeles", candidates: ["Los Angeles, Ca"] }]);
    throw new Error("expected error");
  } catch (e) {
    assert(String(e).includes("INVALID_PROVIDER_PORT_VALUE"), "wrong rejection");
    assert(!called, "paid upstream request should not be made");
  }
});

Deno.test("port alias lookup rejects hub names and other states", async () => {
 const request = async (url: string) => ({
  data: { data: url.includes("Los+Angeles")
   ? [{entity:"Los Angeles, Ca"},{entity:"Dhl Los Angeles Hub, Ca"},{entity:"Los Angeles, Chile"}]
   : [{entity:"Long Beach, California"},{entity:"Long Beach, Ny"}] }
 });
 const ports = await loadPortOptions(request);
 assert(ports[0].candidates.join() === "Los Angeles, Ca", "Los Angeles candidates should be exact");
 assert(ports[1].candidates.join() === "Long Beach, California", "Long Beach candidates should be exact");
});
Deno.test("a single port with 24 matched documents does not meet the 25 minimum", async () => {
 const ports = [{id:"USLAX" as const,label:"Los Angeles",candidates:["Los Angeles, Ca"]}];
 const response=await searchPortProspects(async () => ({
   data:{totalCompanies:1,data:[{key:"Company",company_link:"/company/company",doc_count:24,total_shipments:50000}]},
 }),{
   ports:["USLAX"],providerPortNames:{USLAX:"Los Angeles, Ca"},
   months:12,minimumDocuments:25,page:1,pageSize:25,
 },ports,{providerUpdated:"08/04/2026"});
 assert(response.results.length===0,"Do not qualify by lifetime total_shipments");
});

Deno.test("accepts explicitly mapped provider port aliases only when returned by IY", async () => {
 const mock = async (url: string) => ({
   data: {data: url.includes("Los+Angeles") ? [
     {entity:"The Port of Los Angeles, Los Angeles, California",shipments:2305},
     {entity:"Dhl Los Angeles Hub, Ca",shipments:3},
   ] : [
     {entity:"Port of Long Beach, Long Beach, California",shipments:1004},
     {entity:"Long Beach, Ny",shipments:17},
   ]},
 });
 const ports=await loadPortOptions(mock,{
   USLAX:["the port of los angeles, los angeles, california"],
   USLGB:["port of long beach, long beach, california"],
 });
 assert(ports[0].candidates.length===1 && ports[0].candidates[0]==="The Port of Los Angeles, Los Angeles, California","incorrect provider LA alias");
 assert(ports[1].candidates.length===1 && ports[1].candidates[0]==="Port of Long Beach, Long Beach, California","incorrect provider LB alias");
});
