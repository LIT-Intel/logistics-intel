-- STAGING ONLY. Never apply to production or merge staging database into main.
-- Explicit allowlist remains empty until real test identities are provisioned.
-- Staging only: no production subscriber identities, no publicly accessible allowlist.
CREATE SCHEMA harvey_staging_private;
REVOKE ALL ON SCHEMA harvey_staging_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA harvey_staging_private TO authenticated;
CREATE TABLE harvey_staging_private.test_access (user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE, directory boolean NOT NULL DEFAULT false, shipments boolean NOT NULL DEFAULT false);
ALTER TABLE harvey_staging_private.test_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON harvey_staging_private.test_access FROM PUBLIC, anon, authenticated;
CREATE FUNCTION harvey_staging_private.can_read_source(p_kind text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog, public AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (SELECT 1 FROM harvey_staging_private.test_access a WHERE a.user_id=auth.uid()
      AND CASE p_kind WHEN 'directory' THEN a.directory WHEN 'shipment' THEN a.shipments ELSE false END)
    AND EXISTS (SELECT 1 FROM public.lit_feature_flags f WHERE f.key=CASE p_kind WHEN 'directory' THEN 'harvey_contextual_copilot' WHEN 'shipment' THEN 'harvey_shipment_evidence_v1' ELSE null END AND f.global_kill=false AND f.rollout=100);
$$;
REVOKE ALL ON FUNCTION harvey_staging_private.can_read_source(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION harvey_staging_private.can_read_source(text) TO authenticated;
INSERT INTO public.lit_feature_flags(key,label,scope,global_kill,rollout)
VALUES ('harvey_contextual_copilot','Staging Harvey context','global',true,0),('harvey_shipment_evidence_v1','Staging shipment evidence','global',true,0),('harvey_brave_research_v1','Staging Brave research','global',true,0)
ON CONFLICT (key) DO NOTHING;
GRANT SELECT (id,company_name,city,state,vertical,website,source,source_company_key,latitude,longitude,is_active,industry,company_type,top_forwarders,updated_at) ON public.lit_company_directory TO authenticated;
GRANT SELECT (company_id,exit_port,exit_port_country,entry_port,entry_port_code,shipments,teu,updated_at) ON public.lit_company_port_lanes TO authenticated;
GRANT SELECT (id,company_id,bol_number,bol_date,origin_port,destination_port,destination_port_code,teu,transport_mode,ingest_source) ON public.lit_unified_shipments TO authenticated;
GRANT SELECT (port_code,verified_source) ON public.lit_ports TO authenticated;
GRANT SELECT (port_code,alias_normalized,provider) ON public.lit_port_aliases TO authenticated;
CREATE POLICY harvey_staging_allowlist_read ON public.lit_company_directory FOR SELECT TO authenticated USING ((SELECT harvey_staging_private.can_read_source('directory')));
CREATE POLICY harvey_staging_allowlist_read ON public.lit_company_port_lanes FOR SELECT TO authenticated USING ((SELECT harvey_staging_private.can_read_source('shipment')));
CREATE POLICY harvey_staging_allowlist_read ON public.lit_unified_shipments FOR SELECT TO authenticated USING ((SELECT harvey_staging_private.can_read_source('shipment')));
CREATE POLICY harvey_staging_allowlist_read ON public.lit_ports FOR SELECT TO authenticated USING ((SELECT harvey_staging_private.can_read_source('shipment')));
CREATE POLICY harvey_staging_allowlist_read ON public.lit_port_aliases FOR SELECT TO authenticated USING ((SELECT harvey_staging_private.can_read_source('shipment')));
