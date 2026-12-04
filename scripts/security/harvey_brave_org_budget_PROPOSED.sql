-- PROPOSED, NOT APPLIED: transactional organization-level Brave daily budget.
-- Apply in a reviewed migration BEFORE deploying the Edge Function which calls it.
-- This implementation intentionally charges each accepted provider attempt,
-- including provider failures, to prevent unbounded paid API retries.
CREATE TABLE IF NOT EXISTS public.lit_harvey_brave_org_daily_budget (
  org_id uuid NOT NULL,
  usage_day date NOT NULL,
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id,usage_day)
);
ALTER TABLE public.lit_harvey_brave_org_daily_budget ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lit_harvey_brave_org_daily_budget FROM PUBLIC, anon, authenticated;
GRANT SELECT,INSERT,UPDATE ON TABLE public.lit_harvey_brave_org_daily_budget TO service_role;

-- Only the authenticated Edge Function service client may call this RPC.
-- Do not grant authenticated users direct quota reservations or counter resets.
CREATE OR REPLACE FUNCTION public.lit_reserve_harvey_brave_org_budget(
  p_org_id uuid, p_user_id uuid, p_daily_cap integer DEFAULT 25
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE reservation_count integer;
BEGIN
  IF p_org_id IS NULL OR p_user_id IS NULL OR p_daily_cap NOT BETWEEN 1 AND 100 THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members m WHERE m.org_id=p_org_id
      AND m.user_id=p_user_id AND m.status='active'
  ) THEN
    RETURN false;
  END IF;
  INSERT INTO public.lit_harvey_brave_org_daily_budget (org_id,usage_day,request_count)
    VALUES (p_org_id,(now() AT TIME ZONE 'UTC')::date,1)
    ON CONFLICT (org_id,usage_day) DO UPDATE
      SET request_count=lit_harvey_brave_org_daily_budget.request_count+1,
          updated_at=now()
      WHERE lit_harvey_brave_org_daily_budget.request_count < p_daily_cap
    RETURNING request_count INTO reservation_count;
  RETURN reservation_count IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.lit_reserve_harvey_brave_org_budget(uuid,uuid,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lit_reserve_harvey_brave_org_budget(uuid,uuid,integer)
  TO service_role;

-- Verify in test database: 25 successful reservations, #26 fails, two
-- concurrent reservations at cap=1 yield exactly one success, nonmembers fail,
-- anon/authenticated function EXECUTE denied, and the counter is not SELECTable.
