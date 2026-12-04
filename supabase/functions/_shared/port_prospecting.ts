/**
 * Port-based importer discovery. All IY requests remain inside importyeti-proxy.
 * IY value lists are authoritative for entry_port; never infer from UN/LOCODE.
 */
export type PortAlias = "USLAX" | "USLGB";
const TARGETS: Record<PortAlias, { label: string; search: string }> = {
  USLAX: { label: "Port of Los Angeles, CA", search: "Los Angeles" },
  USLGB: { label: "Port of Long Beach, CA", search: "Long Beach" },
};
const API = "https://data.importyeti.com/v1.0";
type IyRequest = (url: string) => Promise<any>;
function rows(body: any): any[] {
  const d = body?.data;
  return Array.isArray(d?.data) ? d.data : Array.isArray(d) ? d : Array.isArray(body?.data?.values) ? body.data.values : [];
}
function valueOf(row: any): string {
  return typeof row === "string" ? row : String(row?.entity ?? row?.key ?? row?.value ?? row?.name ?? "");
}
export async function loadPortOptions(request: IyRequest, knownNames?: Partial<Record<PortAlias,string[]>>) {
  const result = [];
  for (const id of ["USLAX", "USLGB"] as PortAlias[]) {
    const target = TARGETS[id];
    const url = new URL(API + "/values/entry_ports");
    url.searchParams.set("search", target.search);
    url.searchParams.set("page_size", "50");
    const payload = await request(url.toString());
    // Show provider options rather than guess which variations mean the same port.
    const candidates = rows(payload).map(valueOf).filter(name => {
      const normalized = name.toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
      const city = id === "USLAX" ? "los angeles" : "long beach";
      // Exact city + California only. A provider result for an inland,
      // foreign, or ambiguously named port must never appear as this port.
      const inRegistry = (knownNames?.[id] ?? []).some(alias => alias.toLowerCase() === name.toLowerCase());
      return inRegistry || normalized === city + " ca" || normalized === city + " california" || normalized === city + " calif";
    });
    result.push({ id, label: target.label, candidates: [...new Set(candidates)] });
  }
  return result;
}
function isoDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return match[0];
  const m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[1].padStart(2,"0")}-${m[2].padStart(2,"0")}` : null;
}
const mmddyyyy = (d: Date) => `${String(d.getUTCMonth()+1).padStart(2,"0")}/${String(d.getUTCDate()).padStart(2,"0")}/${d.getUTCFullYear()}`;
function keyOf(x: any): string {
  const link = String(x?.company_link ?? "");
  return link.startsWith("/company/") ? "company/" + link.slice("/company/".length) : "";
}
export async function searchPortProspects(
  request: IyRequest,
  body: any,
  options: Awaited<ReturnType<typeof loadPortOptions>>,
  requestMeta?: { providerUpdated?: string | null },
) {
  const ids: PortAlias[] = body?.ports;
  const selected: Record<string, string> = body?.providerPortNames ?? {};
  const page = Number(body?.page ?? 1);
  const pageSize = Number(body?.pageSize ?? 25);
  if (!Array.isArray(ids) || !ids.length || ids.length > 2 ||
      ids.some(id => !(id in TARGETS)) || new Set(ids).size !== ids.length ||
      !Number.isInteger(page) || page < 1 || page > 4 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 25 ||
      body?.months !== 12 || body?.minimumDocuments !== 25) {
    throw new Error("INVALID_PORT_FILTERS");
  }
  for (const id of ids) {
    if (!options.find(o => o.id === id)?.candidates.includes(selected[id])) {
      throw new Error("INVALID_PROVIDER_PORT_VALUE");
    }
  }
  const updated = isoDate(requestMeta?.providerUpdated);
  if (!updated) throw new Error("INVALID_PROVIDER_DATE");
  const end = new Date(updated + "T00:00:00Z");
  if (Number.isNaN(end.getTime())) throw new Error("INVALID_PROVIDER_DATE");
  const start = new Date(end);
  start.setUTCFullYear(start.getUTCFullYear()-1);
  start.setUTCDate(start.getUTCDate()+1);
  // Query a bounded prefix from each port to merge and rank reliably within the window.
  // We deliberately disclose this cap: exact global pagination requires server-side indexing.
  const fetchSize = 50; // Stable, bounded top-50 per selected port across pages.
  const perPort = await Promise.all(ids.map(async id => {
    const url = new URL(API + "/powerquery/us-import/companies");
    url.searchParams.set("entry_port", selected[id]);
    url.searchParams.set("start_date", mmddyyyy(start));
    url.searchParams.set("end_date", mmddyyyy(end));
    url.searchParams.set("page_size", String(fetchSize));
    url.searchParams.set("offset", "0");
    const payload = await request(url.toString());
    if (!Array.isArray(payload?.data?.data)) throw new Error("INVALID_IY_POWERQUERY_RESPONSE");
    return { id, payload, items: payload.data.data as any[] };
  }));
  const map = new Map<string, any>();
  for (const port of perPort) {
    for (const raw of port.items) {
      const sourceCompanyKey = keyOf(raw);
      if (!sourceCompanyKey) continue;
      const identity = sourceCompanyKey.toLowerCase();
      const quantity = Number(raw?.doc_count);
      if (!Number.isFinite(quantity) || quantity < 0) continue;
      const existing = map.get(identity) ?? {
        sourceCompanyKey,
        companyName: String(raw?.key ?? sourceCompanyKey),
        countryCode: typeof raw?.company_country_code === "string" ? raw.company_country_code : null,
        website: Array.isArray(raw?.company_website) ? raw.company_website[0]?.key ?? null : null,
        matchedDocuments: 0,
        portActivity: [],
      };
      // An import record has one entry_port value, therefore counts from
      // distinct exact port filters are additive for the same company.
      existing.matchedDocuments += quantity;
      existing.portActivity.push({ id: port.id, portCode: port.id, portName: TARGETS[port.id as PortAlias].label, providerPortName: selected[port.id], matchedDocuments: quantity });
      map.set(identity, existing);
    }
  }
  const qualified = [...map.values()].filter(row => row.matchedDocuments >= 25)
    .sort((a,b) => b.matchedDocuments - a.matchedDocuments || a.companyName.localeCompare(b.companyName));
  return {
    ok: true,
    source: "importyeti-powerquery",
    countBasis: "provider_documents",
    results: qualified.slice((page-1)*pageSize, page*pageSize),
    allResults: qualified,
    page, pageSize,
    totalWithinFetchedWindow: qualified.length,
    exhaustive: perPort.every(p => typeof p.payload?.data?.totalCompanies === "number" && p.payload.data.totalCompanies <= p.items.length),
    providerTotalByPort: perPort.map(p => ({ id:p.id, portCode:p.id, portName:TARGETS[p.id].label, totalCompanies: p.payload?.data?.totalCompanies ?? null, scanned:p.items.length })),
    window: { startDate: start.toISOString().slice(0,10), endDate: updated },
    providerUpdatedAt: requestMeta?.providerUpdated ?? null,
    retrievedAt: new Date().toISOString(),
    creditsSpent: perPort.reduce((n,p)=>n+Number(p.payload?.requestCost ?? 0),0),
  };
}
