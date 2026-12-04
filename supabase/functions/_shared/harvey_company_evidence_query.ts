/**
 * Strict plan for a tenant-authorized company evidence endpoint.
 * Unknown kinds, company IDs, offsets and limits are rejected before any SQL.
 */
export type CompanyEvidenceQuery = {
  kind:"bols"|"ports";
  orgId:string;
  companyKey:string;
  limit:number;
  offset:number;
  sort:"asc"|"desc";
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const slug=/^[a-z0-9][a-z0-9-]{1,119}$/;
export function parseCompanyEvidenceQuery(raw:unknown):CompanyEvidenceQuery|null {
 if(!raw||typeof raw!=="object")return null;
 const q=raw as Record<string,unknown>;
 const kind=q.kind;
 const orgId=q.orgId;
 const companyKey=q.companyKey;
 const limit=q.limit??25,offset=q.offset??0,sort=q.sort??"asc";
 if(kind!=="bols"&&kind!=="ports")return null;
 if(typeof orgId!=="string"||!uuid.test(orgId))return null;
 if(typeof companyKey!=="string"||!slug.test(companyKey))return null;
 if(typeof limit!=="number"||!Number.isInteger(limit)||limit<1||limit>50)return null;
 if(typeof offset!=="number"||!Number.isInteger(offset)||offset<0||offset>10000)return null;
 if(sort!=="asc"&&sort!=="desc")return null;
 return {kind,orgId,companyKey,limit,offset,sort};
}
