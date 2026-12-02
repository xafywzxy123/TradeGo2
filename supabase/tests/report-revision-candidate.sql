-- ISOLATED CANDIDATE. Report revision is a deletion epoch, not proof of PDF content.
-- Before any cleanup, keep the existing fixed path. After cleanup, use one new path
-- per epoch; repeated generation overwrites that epoch's object, not a history list.
-- Random private epoch, not predictable from the public trade ID.
ALTER TABLE tradego_session_api.trade_cleanup_jobs ADD COLUMN report_epoch uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE FUNCTION tradego_session_api.report_revision(p_cycle_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE owner uuid:=auth.uid(); epoch uuid;
BEGIN
 IF NOT tradego_session_api.allowed() OR NOT EXISTS(
 SELECT 1 FROM public.trading_cycles c WHERE c.id=p_cycle_id AND c.user_id=owner) THEN
 RAISE EXCEPTION 'Own cycle required' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j WHERE j.cycle_id=p_cycle_id AND j.user_id=owner AND j.state<>'completed') THEN
 RAISE EXCEPTION 'Cycle report unavailable during cleanup' USING ERRCODE='42501'; END IF;
 SELECT j.report_epoch INTO epoch FROM tradego_session_api.trade_cleanup_jobs j
 WHERE j.cycle_id=p_cycle_id AND j.user_id=owner AND j.state='completed'
 ORDER BY j.completed_at DESC,j.trade_id DESC LIMIT 1;
 RETURN CASE WHEN epoch IS NULL THEN 'report.pdf' ELSE 'report-'||epoch::text||'.pdf' END;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.report_revision(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.report_revision(uuid) TO authenticated;
CREATE FUNCTION public.my_cycle_report_revision(p_cycle_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.report_revision(p_cycle_id);
REVOKE ALL ON FUNCTION public.my_cycle_report_revision(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.my_cycle_report_revision(uuid) TO authenticated;
CREATE OR REPLACE FUNCTION tradego_session_api.report_path_allowed(p_path text,p_lock boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE owner uuid:=auth.uid(); part text; cycle uuid; epoch uuid; filename text;
BEGIN
 IF owner IS NULL OR split_part(p_path,'/',1)<>owner::text THEN RETURN false; END IF;
 part:=split_part(p_path,'/',2);
 -- Preserve existing behavior of non-cycle fixture/legacy paths, without granting access.
 IF part !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN true; END IF;
 cycle:=part::uuid;
 IF p_lock THEN PERFORM 1 FROM public.trading_cycles WHERE id=cycle AND user_id=owner FOR UPDATE; END IF;
 IF NOT EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j WHERE j.cycle_id=cycle AND j.user_id=owner) THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j WHERE j.cycle_id=cycle AND j.user_id=owner AND j.state<>'completed') THEN RETURN false; END IF;
 SELECT j.report_epoch INTO epoch FROM tradego_session_api.trade_cleanup_jobs j WHERE j.cycle_id=cycle AND j.user_id=owner AND j.state='completed'
 ORDER BY j.completed_at DESC,j.trade_id DESC LIMIT 1;
 filename:='report-'||epoch::text||'.pdf';
 RETURN p_path=owner::text||'/'||cycle::text||'/'||filename;
END $$;

-- Quarantine even objects recreated by a previously issued signed upload.
-- Signed requests themselves can bypass RLS; this protects normal authenticated reads,
-- NOT previously issued signed downloads. No storage.objects mutation by SQL.
CREATE FUNCTION tradego_session_api.image_path_readable(p_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT NOT EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j
 WHERE j.user_id=auth.uid() AND starts_with(p_path,j.user_id::text||'/'||j.trade_id::text||'/')) $$;
REVOKE ALL ON FUNCTION tradego_session_api.image_path_readable(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.image_path_readable(text) TO authenticated;
CREATE POLICY tradego_cleanup_read ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING (bucket_id<>'trade-images' OR tradego_session_api.image_path_readable(name));

-- Worker-only reconciliation for late objects after finalization. No arbitrary paths.
-- Never remove the current report or files of a different trade.
CREATE FUNCTION tradego_session_api.completed_cleanup_residue(p_trade_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE j tradego_session_api.trade_cleanup_jobs%ROWTYPE; epoch uuid; imgs jsonb; reports jsonb; current_path text;
BEGIN
 SELECT * INTO j FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=p_trade_id AND state='completed';
 IF NOT FOUND THEN RAISE EXCEPTION 'Completed cleanup required' USING ERRCODE='42501'; END IF;
 SELECT z.report_epoch INTO epoch FROM tradego_session_api.trade_cleanup_jobs z
 WHERE z.cycle_id=j.cycle_id AND z.user_id=j.user_id AND z.state='completed' ORDER BY z.completed_at DESC,z.trade_id DESC LIMIT 1;
 current_path:=j.user_id::text||'/'||j.cycle_id::text||'/report-'||epoch::text||'.pdf';
 SELECT coalesce(jsonb_agg(o.name ORDER BY o.name),'[]'::jsonb) INTO imgs FROM storage.objects o
 WHERE o.bucket_id='trade-images' AND starts_with(o.name,j.user_id::text||'/'||j.trade_id::text||'/')
 AND NOT EXISTS(SELECT 1 FROM public.trade_images i WHERE i.storage_path=o.name);
 SELECT coalesce(jsonb_agg(o.name ORDER BY o.name),'[]'::jsonb) INTO reports FROM storage.objects o
 WHERE o.bucket_id='trade-reports' AND starts_with(o.name,j.user_id::text||'/'||j.cycle_id::text||'/')
 AND o.name<>current_path;
 RETURN jsonb_build_object('image_paths',imgs,'report_paths',reports);
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.completed_cleanup_residue(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.completed_cleanup_residue(uuid) TO service_role;
CREATE FUNCTION public.completed_cleanup_residue(p_trade_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.completed_cleanup_residue(p_trade_id);
REVOKE ALL ON FUNCTION public.completed_cleanup_residue(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.completed_cleanup_residue(uuid) TO service_role;
NOTIFY pgrst,'reload schema';
