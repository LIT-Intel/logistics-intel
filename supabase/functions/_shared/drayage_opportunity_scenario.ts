/**
 * A planning scenario, NOT a BOL-reconciled estimate.
 *
 * Historical ImportYeti port shares are applied to the latest 12 complete
 * company-month TEU, using one 40FT container (1.8 TEU-equivalent) as a
 * transparent unit-rate proxy. Never place scenario rows in BOL estimate tables.
 */
export type ScenarioRoute = {
  port: string;
  code: string;
  historicalShipments: number;
  miles: number;
  source: "osrm";
  costPer40ft: number;
};
export type ScenarioBreakdown = {
  port: string;
  code: string;
  miles: number;
  sharePct: number;
  allocatedTeu: number;
  estimatedUsd: number;
};
export type ScenarioResult = {
  value: number;
  low: number;
  high: number;
  modeledTeu: number;
  excludedTeu: number;
  coveragePct: number;
  breakdown: ScenarioBreakdown[];
};
export function computeScenario(
  annualTeu: number,
  allHistoricalShipments: number,
  routes: ScenarioRoute[],
): ScenarioResult | null {
  if(!Number.isFinite(annualTeu) || annualTeu<=0 ||
     !Number.isFinite(allHistoricalShipments) || allHistoricalShipments<=0)return null;
  const valid=routes.filter(r=>r.source==="osrm" && r.miles>0 && r.miles<=500 &&
    r.historicalShipments>0 && Number.isFinite(r.costPer40ft) && r.costPer40ft>0);
  const modeledHistorical=valid.reduce((s,r)=>s+r.historicalShipments,0);
  if(!modeledHistorical || modeledHistorical>allHistoricalShipments)return null;
  // All historical routes remain in the denominator; excluding remote ports
  // must never redistribute their volume onto Charleston or another port.
  const breakdown=valid.map(r=>{
    const share=r.historicalShipments/allHistoricalShipments;
    const allocatedTeu=annualTeu*share;
    const estimatedUsd=allocatedTeu*r.costPer40ft/1.8;
    return {port:r.port,code:r.code,miles:Math.round(r.miles),
      sharePct:Math.round(share*1000)/10,allocatedTeu,estimatedUsd:Math.round(estimatedUsd)};
  }).sort((a,b)=>b.estimatedUsd-a.estimatedUsd);
  const value=Math.round(breakdown.reduce((s,r)=>s+r.estimatedUsd,0));
  return {
    value,
    low:Math.round(value*.75),
    high:Math.round(value*1.25),
    modeledTeu:Math.round(annualTeu*modeledHistorical/allHistoricalShipments),
    excludedTeu:Math.round(annualTeu*(1-modeledHistorical/allHistoricalShipments)),
    coveragePct:Math.round(modeledHistorical/allHistoricalShipments*1000)/10,
    breakdown,
  };
}
