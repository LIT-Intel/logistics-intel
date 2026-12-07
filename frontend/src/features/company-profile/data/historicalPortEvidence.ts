/**
 * Historical port-pair evidence from lit_company_port_lanes.
 * These aggregates have NO shipment date. They can describe typical recorded
 * ports by origin country, but may NOT be assigned to any dated BOL.
 */
import type { ProfileView } from "./selectors";

export type HistoricalPortRow = {
  exit_port: string | null;
  exit_port_country: string | null;
  entry_port: string | null;
  entry_port_code: string | null;
  shipments: number | string | null;
};

export type HistoricalPortPair = {
  originCountry: string;
  originPort: string;
  entryPort: string;
  entryPortCode: string | null;
  historicalShipments: number;
};

const cleaned = (v: string | null | undefined) => String(v ?? "").trim();
const norm = (v: string | null | undefined) => cleaned(v).toLowerCase().replace(/[^a-z0-9]/g, "");
const codeName = (code: string) => {
  try { return new Intl.DisplayNames(["en"], {type:"region"}).of(code) ?? code; }
  catch { return code; }
};
const aliases: Record<string,string> = {
  "kr":"Republic of Korea", "tw":"Taiwan", "hk":"Hong Kong",
  "vn":"Vietnam", "cn":"China", "id":"Indonesia", "ph":"Philippines",
  "lk":"Sri Lanka", "th":"Thailand", "sg":"Singapore",
};
export function summarizeHistoricalPortPairs(rows: HistoricalPortRow[]): HistoricalPortPair[] {
  const aggregated = new Map<string,HistoricalPortPair>();
  for (const r of rows) {
    const originCountry=cleaned(r.exit_port_country);
    const originPort=cleaned(r.exit_port);
    const entryPort=cleaned(r.entry_port);
    const n=Number(r.shipments);
    if (!originCountry || !originPort || !entryPort || !Number.isFinite(n) || n<=0) continue;
    const key=[norm(originCountry),norm(originPort),norm(entryPort)].join("|");
    const prior=aggregated.get(key) ?? {
      originCountry,originPort,entryPort,entryPortCode:r.entry_port_code,
      historicalShipments:0,
    };
    prior.historicalShipments+=n;
    if(!prior.entryPortCode && r.entry_port_code) prior.entryPortCode=r.entry_port_code;
    aggregated.set(key,prior);
  }
  return [...aggregated.values()].sort((a,b)=>b.historicalShipments-a.historicalShipments);
}
/** Unique arrival-port destinations grouped across origin ports, for a truthful
 * company-level display. Historical counts are NOT dated-BOL totals. */
export type HistoricalArrivalPort = {
  originCountry: string;
  arrivalPort: string;
  historicalShipments: number;
  originPorts: string[];
};
export function summarizeHistoricalArrivalPorts(
  rows: HistoricalPortRow[], countryCode?: string,
): HistoricalArrivalPort[] {
  const all = summarizeHistoricalPortPairs(rows);
  const code = cleaned(countryCode).toLowerCase();
  const match = code
    ? new Set([norm(code),norm(codeName(code.toUpperCase())),norm(aliases[code])])
    : null;
  const groups = new Map<string,HistoricalArrivalPort>();
  for(const p of all) {
    if(match && !match.has(norm(p.originCountry)))continue;
    const key = norm(p.originCountry)+"|"+norm(p.entryPort);
    const current = groups.get(key) ?? {
      originCountry:p.originCountry, arrivalPort:p.entryPort,
      historicalShipments:0, originPorts:[],
    };
    current.historicalShipments += p.historicalShipments;
    if(!current.originPorts.includes(p.originPort)) current.originPorts.push(p.originPort);
    groups.set(key,current);
  }
  return [...groups.values()].sort((a,b)=>b.historicalShipments-a.historicalShipments ||
    a.arrivalPort.localeCompare(b.arrivalPort));
}
export function historicalTopPortForCountry(rows: HistoricalPortRow[], countryCode: string): HistoricalPortPair | null {
  const normalizedNames = new Set([norm(countryCode),norm(codeName(countryCode)),norm(aliases[countryCode.toLowerCase()])]);
  return summarizeHistoricalPortPairs(rows).find(pair=>normalizedNames.has(norm(pair.originCountry))) ?? null;
}
/** Decorates labels without mutating the dated BOL dataset or metric totals. */
export function withHistoricalPortEvidence<T extends ProfileView>(
  view: T, rows: HistoricalPortRow[],
): T {
  if(!rows.length) return view;
  const lanes=view.lanes.map(l=>{
    const prior=historicalTopPortForCountry(rows,l.oc);
    if(!prior) return {
      ...l,
      label:`${l.origin} → U.S. (port not in historical records)`,
      sub:`${l.oPort ? l.oPort + " (supplier locality) · " : ""}No matching historical port route for this country`,
    };
    const portShort=prior.entryPort.replace(/, (?:California|Georgia|South Carolina|Virginia|Washington|Texas|New Jersey|New York)$/i,"");
    return {
      ...l,
      label:`${l.origin} → ${portShort} (historical top port)`,
      sub:`${prior.originPort} → ${prior.entryPort} · ${prior.historicalShipments.toLocaleString()} historical shipments; dated BOL port not confirmed`,
      historicalOriginPort:prior.originPort,
      historicalEntryPort:prior.entryPort,
      historicalShipments:prior.historicalShipments,
    };
  });
  const oldTop=view.lanes.find(l=>l.label===view.story?.topLane);
  const newTop=oldTop ? lanes.find(l=>l.key===oldTop.key) : null;
  return {
    ...view,
    lanes,
    story:{...view.story,topLane:newTop?.label??view.story?.topLane},
  } as T;
}
export function decorateLaneCards<T extends {lanesD: Array<{oc:string;label:string;route:string}>}>(
  lanesView:T, rows:HistoricalPortRow[],
):T {
  if(!rows.length) return lanesView;
  return {
    ...lanesView,
    lanesD:lanesView.lanesD.map(l=>{
      const prior=historicalTopPortForCountry(rows,l.oc);
      if(!prior)return {
        ...l,
        label:l.label.replace("U.S. (arrival port unverified or mixed)","U.S. (port not recorded)"),
        route:"No matching historical port-pair record for this origin country",
      };
      const portShort=prior.entryPort.replace(/, (?:California|Georgia|South Carolina|Virginia|Washington|Texas|New Jersey|New York)$/i,"");
      return {
        ...l,
        label:`${l.label.split(" → ")[0]} → ${portShort} (historical)`,
        route:`${prior.originPort} → ${prior.entryPort} · ${prior.historicalShipments.toLocaleString()} historical; dated BOL port unknown`,
      };
    }),
  } as T;
}
