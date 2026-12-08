-- Phase 1 operational lock. Applied to LIT on 2026-12-07.
-- This inserts only a disabled feature row and does not activate Brave.
-- Keep global_kill=true, rollout=0 until restricted E2E is complete.
INSERT INTO public.lit_feature_flags
  (key,label,description,scope,global_kill,rollout,owner,metadata)
VALUES
  ('harvey_brave_research_v1','Harvey Brave Public Research',
   'Protected public-web research. Requires server org allowlist, valid JWT, request budget and approved rollout.',
   'global',true,0,'harvey',
   jsonb_build_object('release_status','locked_pending_authenticated_smoke','default_off',true))
ON CONFLICT (key) DO NOTHING;
