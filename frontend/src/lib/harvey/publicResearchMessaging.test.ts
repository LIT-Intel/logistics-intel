import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase",()=>({supabase:{functions:{invoke:vi.fn()}}}));
import {publicResearchErrorMessage,researchPublicWeb} from "../../api/harveyPublicResearch";
import {supabase} from "@/lib/supabase";

describe("Harvey public research diagnostics",()=>{
  it("distinguishes access, rollout, provider and quota failures",()=>{
    expect(publicResearchErrorMessage("public_research_not_enabled")).toContain("not been enabled");
    expect(publicResearchErrorMessage("active_organization_required")).toContain("active workspace");
    expect(publicResearchErrorMessage("public_research_rate_limited")).toContain("request limit");
    expect(publicResearchErrorMessage("research_provider_rate_limited")).toContain("provider");
    expect(publicResearchErrorMessage("public_research_limit_unavailable")).toContain("No web search was sent");
  });
  it("decodes Supabase non-2xx function bodies",async()=>{
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({
      data:null,
      error:{context:new Response(JSON.stringify({error:"public_research_not_enabled"}),{status:403})},
    } as never);
    await expect(researchPublicWeb("Georgia logistics expansions")).rejects.toThrow("not been enabled");
  });
  it("does not imply a successful research result on invalid auth",()=>{
    expect(publicResearchErrorMessage("unauthorized",401)).toContain("Sign in");
  });
});
