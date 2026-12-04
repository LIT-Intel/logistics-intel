-- PROPOSED, NOT APPLIED: server-only organization-scoped Brave response cache.
-- Deploy only after reviewing this SQL and the atomic org budget.
CREATE TABLE IF NOT EXISTS public.lit_harvey_brave_cache (
  org_id uuid NOT NULL,
  query_sha256 text NOT NULL CHECK(query_sha256 ~ '^[0-9a-f]{64}$'),
  response_body jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,query_sha256)
);
ALTER TABLE public.lit_harvey_brave_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lit_harvey_brave_cache FROM PUBLIC, anon, authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.lit_harvey_brave_cache TO service_role;

CREATE OR REPLACE FUNCTION public.lit_harvey_brave_cache_get(
  p_org_id uuid,p_query_sha256 text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=public,pg_temp AS $$
DECLARE found jsonb;
BEGIN
 IF p_org_id IS NULL OR p_query_sha256 !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 SELECT response_body INTO found FROM public.lit_harvey_brave_cache
 WHERE org_id=p_org_id AND query_sha256=p_query_sha256 AND expires_at>now();
 RETURN found;
END; $$;
REVOKE ALL ON FUNCTION public.lit_harvey_brave_cache_get(uuid,text)
 FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lit_harvey_brave_cache_get(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.lit_harvey_brave_cache_put(
 p_org_id uuid,p_query_sha256 text,p_response jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=public,pg_temp AS $$
BEGIN
 IF p_org_id IS NULL OR p_query_sha256 !~ '^[0-9a-f]{64}$'
   OR p_response IS NULL OR jsonb_typeof(p_response) <> 'object'
   OR octet_length(p_response::text)>50000 THEN
   RETURN false;
 END IF;
 INSERT INTO public.lit_harvey_brave_cache(org_id,query_sha256,response_body,expires_at)
 VALUES(p_org_id,p_query_sha256,p_response,now()+interval '15 minutes')
 ON CONFLICT(org_id,query_sha256) DO UPDATE
 SET response_body=excluded.response_body,expires_at=excluded.expires_at,
     created_at=now();
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.lit_harvey_brave_cache_put(uuid,text,jsonb)
 FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lit_harvey_brave_cache_put(uuid,text,jsonb)
 TO service_role;

-- Verify: same org + query returns cached payload within 15m;
-- another org cannot read it; expired record returns null; anon/
-- authenticated have no EXECUTE. Periodically delete expired rows
-- with service role job. No unverified source data joins to freight tables.
