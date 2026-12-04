// Fail closed: the scheduler can enqueue recipients before a campaign is
// paused, archived or marked as a sample. Authorization is at send time.
export type DispatchCampaign = {
 id:string;
 status?:string|null;
 is_sample?:boolean|null;
 metrics?:Record<string,unknown>|null;
};
export function isCampaignDispatchable(c:DispatchCampaign):boolean {
 return c.status === "active" &&
   c.is_sample !== true &&
   c.metrics?.internal_agent !== "harvey";
}
