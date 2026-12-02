-- ISOLATED CANDIDATE ONLY. Requires atomic-workspace snapshot and cleanup lifecycle.
-- Immutable generation paths; SQL owns visibility, Storage API owns object bytes.
CREATE TABLE tradego_session_api.report_publications(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL,cycle_id uuid NOT NULL,epoch text NOT NULL,
 base_id uuid,source_fingerprint text NOT NULL CHECK(source_fingerprint ~ '^[0-9a-f]{64}$'),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','published','retired')),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '30 minutes',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX report_publications_one_current ON tradego_session_api.report_publications(cycle_id,epoch) WHERE state='published';
ALTER TABLE tradego_session_api.report_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tradego_session_api.report_publications FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION tradego_session_api.publication_state(p_cycle uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_owner uuid:=auth.uid(); v_epoch text; v_current_id uuid;
BEGIN
 v_epoch:=tradego_session_api.report_revision(p_cycle);
 SELECT p.id INTO v_current_id FROM tradego_session_api.report_publications p
 WHERE p.cycle_id=p_cycle AND p.user_id=v_owner AND p.epoch=v_epoch AND p.state='published';
 RETURN jsonb_build_object('epoch',v_epoch,'generation',v_current_id,
 'filename',CASE WHEN v_current_id IS NULL THEN v_epoch ELSE 'report-pub-'||v_current_id::text||'.pdf' END);
END $$;
CREATE FUNCTION tradego_session_api.reserve_publication(p_cycle uuid,p_epoch text,p_base uuid,p_fingerprint text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_owner uuid:=auth.uid(); v_current_state jsonb; v_reservation uuid;
BEGIN
 IF NOT tradego_session_api.allowed() OR v_owner IS NULL THEN RAISE EXCEPTION 'Valid session required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.trading_cycles WHERE id=p_cycle AND user_id=v_owner FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Own cycle required' USING ERRCODE='42501'; END IF;
 v_current_state:=tradego_session_api.publication_state(p_cycle);
 IF v_current_state->>'epoch' IS DISTINCT FROM p_epoch OR (v_current_state->>'generation')::uuid IS DISTINCT FROM p_base THEN RAISE EXCEPTION 'Report generation conflict' USING ERRCODE='40001'; END IF;
 IF p_fingerprint IS NULL OR p_fingerprint !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid fingerprint'; END IF;
 -- Bound outstanding reservations without bounding trade/image counts.
 IF (SELECT count(*) FROM tradego_session_api.report_publications WHERE cycle_id=p_cycle AND user_id=v_owner AND epoch=p_epoch AND state='pending' AND expires_at>clock_timestamp())>=8 THEN RAISE EXCEPTION 'Too many pending report publications'; END IF;
 INSERT INTO tradego_session_api.report_publications(user_id,cycle_id,epoch,base_id,source_fingerprint)
 VALUES(v_owner,p_cycle,p_epoch,p_base,p_fingerprint) RETURNING id INTO v_reservation;
 RETURN jsonb_build_object('id',v_reservation,'filename','report-pub-'||v_reservation::text||'.pdf');
END $$;
CREATE FUNCTION tradego_session_api.commit_publication(p_cycle uuid,p_id uuid,p_size bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_owner uuid:=auth.uid(); v_reservation tradego_session_api.report_publications%ROWTYPE; v_current_state jsonb; v_actual_size bigint;
BEGIN
 IF NOT tradego_session_api.allowed() OR v_owner IS NULL THEN RAISE EXCEPTION 'Valid session required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.trading_cycles WHERE id=p_cycle AND user_id=v_owner FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Own cycle required' USING ERRCODE='42501'; END IF;
 v_current_state:=tradego_session_api.publication_state(p_cycle);
 SELECT * INTO v_reservation FROM tradego_session_api.report_publications WHERE id=p_id AND cycle_id=p_cycle AND user_id=v_owner FOR UPDATE;
 IF NOT FOUND OR v_reservation.epoch IS DISTINCT FROM v_current_state->>'epoch' THEN RAISE EXCEPTION 'Report reservation unavailable' USING ERRCODE='42501'; END IF;
 -- Lost response may be retried only if this generation is still latest.
 IF v_reservation.state='published' AND (v_current_state->>'generation')::uuid=p_id THEN RETURN v_current_state; END IF;
 IF v_reservation.state<>'pending' OR v_reservation.expires_at<=clock_timestamp() OR v_reservation.base_id IS DISTINCT FROM (v_current_state->>'generation')::uuid THEN RAISE EXCEPTION 'Report generation conflict' USING ERRCODE='40001'; END IF;
 IF p_size IS NULL OR p_size<=0 OR p_size>52428800 THEN RAISE EXCEPTION 'Invalid PDF size'; END IF;
 SELECT (o.metadata->>'size')::bigint INTO v_actual_size FROM storage.objects o
 WHERE o.bucket_id='trade-reports' AND o.name=v_owner::text||'/'||p_cycle::text||'/report-pub-'||p_id::text||'.pdf';
 IF v_actual_size IS DISTINCT FROM p_size THEN RAISE EXCEPTION 'Report object not confirmed'; END IF;
 -- The publication CAS controls which immutable object is current. Business
 -- data freshness is a separate client snapshot check, not a security boundary.
 UPDATE tradego_session_api.report_publications SET state='retired' WHERE cycle_id=p_cycle AND user_id=v_owner AND epoch=v_reservation.epoch AND state='published';
 UPDATE tradego_session_api.report_publications SET state='published' WHERE id=p_id;
 -- All competing reservations in this epoch now have a stale base. Retire
 -- under the same cycle lock, so their paths can never become current.
 UPDATE tradego_session_api.report_publications SET state='retired' WHERE cycle_id=p_cycle AND user_id=v_owner AND epoch=v_reservation.epoch AND state='pending';
 RETURN tradego_session_api.publication_state(p_cycle);
END $$;
-- The fingerprint is provenance metadata supplied by the owner. It is not
-- an integrity signature or proof of business data freshness; owners may upload PDFs.
CREATE FUNCTION public.my_report_publication_state(p_cycle uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' RETURN tradego_session_api.publication_state(p_cycle);
CREATE FUNCTION public.reserve_my_report_publication(p_cycle uuid,p_epoch text,p_base uuid,p_fingerprint text) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' RETURN tradego_session_api.reserve_publication(p_cycle,p_epoch,p_base,p_fingerprint);
CREATE FUNCTION public.commit_my_report_publication(p_cycle uuid,p_id uuid,p_size bigint) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' RETURN tradego_session_api.commit_publication(p_cycle,p_id,p_size);
REVOKE ALL ON FUNCTION tradego_session_api.publication_state(uuid),tradego_session_api.reserve_publication(uuid,text,uuid,text),tradego_session_api.commit_publication(uuid,uuid,bigint),public.my_report_publication_state(uuid),public.reserve_my_report_publication(uuid,text,uuid,text),public.commit_my_report_publication(uuid,uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.publication_state(uuid),tradego_session_api.reserve_publication(uuid,text,uuid,text),tradego_session_api.commit_publication(uuid,uuid,bigint),public.my_report_publication_state(uuid),public.reserve_my_report_publication(uuid,text,uuid,text),public.commit_my_report_publication(uuid,uuid,bigint) TO authenticated;

-- Retain the previous report cleanup epoch logic. Once a reservation exists
-- in the epoch, legacy writes are frozen, but its last report is readable
-- until a new generation is successfully committed.
CREATE OR REPLACE FUNCTION tradego_session_api.report_path_allowed(p_path text,p_lock boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_owner uuid:=auth.uid(); v_part text; v_cycle uuid; v_epoch text; v_filename text; v_managed boolean; v_current_id uuid;
BEGIN
 IF v_owner IS NULL OR split_part(p_path,'/',1)<>v_owner::text THEN RETURN false; END IF;
 v_part:=split_part(p_path,'/',2);
 IF v_part !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN p_path !~ '/report-pub-'; END IF;
 v_cycle:=v_part::uuid;
 IF p_lock THEN PERFORM 1 FROM public.trading_cycles WHERE id=v_cycle AND user_id=v_owner FOR UPDATE; END IF;
 IF EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j WHERE j.cycle_id=v_cycle AND j.user_id=v_owner AND j.state<>'completed') THEN RETURN false; END IF;
 SELECT 'report-'||j.report_epoch::text||'.pdf' INTO v_epoch FROM tradego_session_api.trade_cleanup_jobs j WHERE j.cycle_id=v_cycle AND j.user_id=v_owner AND j.state='completed' ORDER BY j.completed_at DESC,j.trade_id DESC LIMIT 1;
 v_epoch:=coalesce(v_epoch,'report.pdf');
 v_filename:=split_part(p_path,'/',3);
 IF v_filename LIKE 'report-pub-%' THEN
  RETURN EXISTS(SELECT 1 FROM tradego_session_api.report_publications p WHERE p.cycle_id=v_cycle AND p.user_id=v_owner AND p.epoch=v_epoch
    AND p_path=v_owner::text||'/'||v_cycle::text||'/report-pub-'||p.id::text||'.pdf'
    AND ((p.state='pending' AND p.expires_at>clock_timestamp()) OR (NOT p_lock AND p.state='published')));
 END IF;
 SELECT EXISTS(SELECT 1 FROM tradego_session_api.report_publications p WHERE p.cycle_id=v_cycle AND p.user_id=v_owner AND p.epoch=v_epoch) INTO v_managed;
 IF v_managed THEN
  SELECT p.id INTO v_current_id FROM tradego_session_api.report_publications p WHERE p.cycle_id=v_cycle AND p.user_id=v_owner AND p.epoch=v_epoch AND p.state='published';
  RETURN NOT p_lock AND v_current_id IS NULL AND p_path=v_owner::text||'/'||v_cycle::text||'/'||v_epoch;
 END IF;
 RETURN v_epoch='report.pdf' OR p_path=v_owner::text||'/'||v_cycle::text||'/'||v_epoch;
END $$;
-- Restrictive UPDATE protects even a still-pending immutable generation.
CREATE POLICY tradego_report_publication_immutable ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(bucket_id<>'trade-reports' OR name NOT LIKE '%/report-pub-%')
 WITH CHECK(bucket_id<>'trade-reports' OR name NOT LIKE '%/report-pub-%');

-- Completed-trade residue worker must not delete current or still-eligible
-- reservations in the current epoch. Retired/expired paths are never reused.
CREATE OR REPLACE FUNCTION tradego_session_api.completed_cleanup_residue(p_trade_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE j tradego_session_api.trade_cleanup_jobs%ROWTYPE; v_epoch text; v_imgs jsonb; v_reports jsonb; v_current_path text; v_current_id uuid;
BEGIN
 SELECT * INTO j FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=p_trade_id AND state='completed';
 IF NOT FOUND THEN RAISE EXCEPTION 'Completed cleanup required' USING ERRCODE='42501'; END IF;
 SELECT 'report-'||z.report_epoch::text||'.pdf' INTO v_epoch FROM tradego_session_api.trade_cleanup_jobs z WHERE z.cycle_id=j.cycle_id AND z.user_id=j.user_id AND z.state='completed' ORDER BY z.completed_at DESC,z.trade_id DESC LIMIT 1;
 SELECT p.id INTO v_current_id FROM tradego_session_api.report_publications p WHERE p.cycle_id=j.cycle_id AND p.user_id=j.user_id AND p.epoch=v_epoch AND p.state='published';
 v_current_path:=j.user_id::text||'/'||j.cycle_id::text||'/'||CASE WHEN v_current_id IS NULL THEN v_epoch ELSE 'report-pub-'||v_current_id::text||'.pdf' END;
 SELECT coalesce(jsonb_agg(o.name ORDER BY o.name),'[]'::jsonb) INTO v_imgs FROM storage.objects o
 WHERE o.bucket_id='trade-images' AND starts_with(o.name,j.user_id::text||'/'||j.trade_id::text||'/') AND NOT EXISTS(SELECT 1 FROM public.trade_images i WHERE i.storage_path=o.name);
 SELECT coalesce(jsonb_agg(o.name ORDER BY o.name),'[]'::jsonb) INTO v_reports FROM storage.objects o
 WHERE o.bucket_id='trade-reports' AND starts_with(o.name,j.user_id::text||'/'||j.cycle_id::text||'/') AND o.name<>v_current_path
 AND NOT EXISTS(SELECT 1 FROM tradego_session_api.report_publications p WHERE p.user_id=j.user_id AND p.cycle_id=j.cycle_id AND p.epoch=v_epoch AND p.state='pending'
 AND o.name=j.user_id::text||'/'||j.cycle_id::text||'/report-pub-'||p.id::text||'.pdf');
 RETURN jsonb_build_object('image_paths',v_imgs,'report_paths',v_reports);
END $$;
-- Service-only garbage collection manifest; never mutate storage.objects via SQL.
CREATE FUNCTION tradego_session_api.retired_report_objects() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE c record; v_result jsonb;
BEGIN
 -- Never select a merely expired pending file for deletion. Fence expiration
 -- with the same cycle lock used by commit and Storage INSERT. A GC manifest
 -- can contain only terminal generations that can never become current.
 FOR c IN SELECT x.id FROM public.trading_cycles x
 WHERE EXISTS(SELECT 1 FROM tradego_session_api.report_publications p WHERE p.cycle_id=x.id AND p.state='pending' AND p.expires_at<=clock_timestamp())
 ORDER BY x.id LIMIT 20 FOR UPDATE OF x SKIP LOCKED LOOP
  UPDATE tradego_session_api.report_publications SET state='retired'
  WHERE cycle_id=c.id AND state='pending' AND expires_at<=clock_timestamp();
 END LOOP;
 SELECT coalesce(jsonb_agg(name ORDER BY name),'[]'::jsonb) INTO v_result FROM (
 SELECT o.name FROM storage.objects o JOIN tradego_session_api.report_publications p ON o.name=p.user_id::text||'/'||p.cycle_id::text||'/report-pub-'||p.id::text||'.pdf'
 WHERE o.bucket_id='trade-reports' AND p.state='retired'
 UNION
 SELECT o.name FROM storage.objects o JOIN tradego_session_api.report_publications p ON o.name=p.user_id::text||'/'||p.cycle_id::text||'/'||p.epoch
 WHERE o.bucket_id='trade-reports' AND p.state='published'
 ORDER BY name LIMIT 100
 ) q;
 RETURN v_result;
END $$;
CREATE FUNCTION public.retired_report_objects() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' RETURN tradego_session_api.retired_report_objects();
REVOKE ALL ON FUNCTION tradego_session_api.retired_report_objects(),public.retired_report_objects() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.retired_report_objects(),public.retired_report_objects() TO service_role;
-- Exact readback of this pass's selected paths, independent of next bounded
-- manifest. This exposes counts only and is service-role-only.
CREATE FUNCTION tradego_session_api.report_gc_remaining(p_paths text[]) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_paths IS NULL OR cardinality(p_paths)>100 OR EXISTS(SELECT 1 FROM unnest(p_paths) AS u(path) WHERE u.path IS NULL OR length(u.path)>128) THEN
  RAISE EXCEPTION 'Invalid report GC verification paths';
 END IF;
 RETURN (SELECT count(*)::integer FROM storage.objects o WHERE o.bucket_id='trade-reports' AND o.name=ANY(p_paths));
END $$;
CREATE FUNCTION public.report_gc_remaining(p_paths text[]) RETURNS integer
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' RETURN tradego_session_api.report_gc_remaining(p_paths);
REVOKE ALL ON FUNCTION tradego_session_api.report_gc_remaining(text[]),public.report_gc_remaining(text[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.report_gc_remaining(text[]),public.report_gc_remaining(text[]) TO service_role;
NOTIFY pgrst,'reload schema';
