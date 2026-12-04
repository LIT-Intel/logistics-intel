/**
 * Server-authoritative Harvey shipment access.
 * Deliberately fails closed until BOTH the plan entitlement and rollout flag
 * exist. Do not use search_access or user-controlled JWT metadata as a shortcut.
 */
export const HARVEY_SHIPMENT_FEATURE = "harvey_shipment_evidence_v1";
export type HarveyShipmentGate = {
  activeOrg: boolean; entitled: boolean; featureEnabled: boolean;
};
const DENIED: HarveyShipmentGate = {activeOrg:false,entitled:false,featureEnabled:false};

export async function resolveHarveyShipmentGate(
  admin: any,userId: string,orgId: string,
): Promise<HarveyShipmentGate> {
  if (!userId || !orgId) return {...DENIED};
  try {
    const membership = await admin.from("org_members")
      .select("org_id").eq("org_id",orgId).eq("user_id",userId)
      .eq("status","active").maybeSingle();
    if (membership.error || !membership.data) return {...DENIED};
    const [ent,flag] = await Promise.all([
      admin.rpc("get_entitlements",{p_org_id:orgId,p_user_id:userId}),
      admin.from("lit_feature_flags").select("global_kill,rollout")
        .eq("key",HARVEY_SHIPMENT_FEATURE).maybeSingle(),
    ]);
    if (ent.error || flag.error) return {...DENIED};
    const features = ent.data && typeof ent.data === "object"
      ? (ent.data as Record<string,unknown>).features : null;
    const entitled = Boolean(features && typeof features === "object" &&
      (features as Record<string,unknown>)[HARVEY_SHIPMENT_FEATURE] === true);
    // Explicit 100% rollout required until per-org canary and rate controls land.
    const featureEnabled = flag.data?.global_kill === false &&
      Number(flag.data?.rollout) === 100;
    return {activeOrg:true,entitled,featureEnabled};
  } catch {return {...DENIED};}
}
