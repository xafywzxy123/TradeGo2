-- ISOLATED ONLY. Durable freeze and retryable screenshot phase, not hard-delete execution.
CREATE TABLE tradego_session_api.trade_cleanup_jobs(
 trade_id uuid PRIMARY KEY, user_id uuid NOT NULL, cycle_id uuid NOT NULL, expected_version integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'locked' CHECK(state IN ('locked','cleaning','retry','verified')),
 attempts integer NOT NULL DEFAULT 0, lease_token uuid, lease_until timestamptz,
 verified_at timestamptz
);
ALTER TABLE tradego_session_api.trade_cleanup_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tradego_session_api.trade_cleanup_jobs FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE tradego_session_api.cleanup_control(singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false);
INSERT INTO tradego_session_api.cleanup_control(singleton) VALUES(true);
ALTER TABLE tradego_session_api.cleanup_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tradego_session_api.cleanup_control FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION tradego_session_api.lock_trade_cleanup(p_trade_id uuid,p_expected_version integer,p_confirm text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE t public.trades%ROWTYPE; existing tradego_session_api.trade_cleanup_jobs%ROWTYPE; plan jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM tradego_session_api.cleanup_control WHERE singleton AND enabled) THEN RAISE EXCEPTION 'Permanent deletion disabled' USING ERRCODE='42501'; END IF;
 IF NOT tradego_session_api.allowed() OR p_confirm IS DISTINCT FROM 'PERMANENT_DELETE' THEN
  RAISE EXCEPTION 'Valid session and explicit confirmation required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO t FROM public.trades WHERE id=p_trade_id AND user_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR t.deleted_at IS NULL OR t.version IS DISTINCT FROM p_expected_version THEN
  RAISE EXCEPTION 'Trade unavailable, not recycled, or stale' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.trading_cycles WHERE id=t.cycle_id AND user_id=t.user_id AND account_id=t.account_id AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active cycle required' USING ERRCODE='42501'; END IF;
 SELECT * INTO existing FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=t.id;
 IF FOUND THEN RETURN jsonb_build_object('trade_id',t.id,'state',existing.state,'final_delete_enabled',false); END IF;
 -- Definer can see any conflicting reference, but never returns another user's path.
 plan:=public.preview_trade_image_cleanup(t.id,t.version);
 IF (plan->>'blocked_count')::bigint<>0 THEN RAISE EXCEPTION 'Unsafe image manifest' USING ERRCODE='42501'; END IF;
 INSERT INTO tradego_session_api.trade_cleanup_jobs(trade_id,user_id,cycle_id,expected_version)
 VALUES(t.id,t.user_id,t.cycle_id,t.version);
 RETURN jsonb_build_object('trade_id',t.id,'state','locked','final_delete_enabled',false);
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.lock_trade_cleanup(uuid,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.lock_trade_cleanup(uuid,integer,text) TO authenticated;
CREATE FUNCTION public.lock_my_trade_cleanup(p_trade_id uuid,p_expected_version integer,p_confirm text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.lock_trade_cleanup(p_trade_id,p_expected_version,p_confirm);
REVOKE ALL ON FUNCTION public.lock_my_trade_cleanup(uuid,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lock_my_trade_cleanup(uuid,integer,text) TO authenticated;

-- Row lock order: trade then cycle, same as existing trade guard. Never unlock after file deletion.
CREATE FUNCTION tradego_session_api.guard_locked_trade() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j WHERE j.trade_id=OLD.id) THEN
  RAISE EXCEPTION 'Trade cleanup locked' USING ERRCODE='42501';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.guard_locked_trade() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_trade_cleanup_lock BEFORE UPDATE OR DELETE ON public.trades
 FOR EACH ROW EXECUTE FUNCTION tradego_session_api.guard_locked_trade();

CREATE FUNCTION tradego_session_api.guard_locked_cycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF (TG_OP='DELETE' OR NEW.status IS DISTINCT FROM OLD.status) AND EXISTS(
 SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j WHERE j.cycle_id=OLD.id) THEN
  RAISE EXCEPTION 'Cycle contains unfinished trade cleanup' USING ERRCODE='42501';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.guard_locked_cycle() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_cycle_cleanup_lock BEFORE UPDATE OR DELETE ON public.trading_cycles
 FOR EACH ROW EXECUTE FUNCTION tradego_session_api.guard_locked_cycle();

-- New screenshot metadata must use its exact owner/trade prefix. Lock the parent before checking job state.
-- Existing noncanonical paths are not rewritten; they block cleanup and need review.
CREATE FUNCTION tradego_session_api.guard_cleanup_image_metadata() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE target uuid; owner uuid;
BEGIN
 IF TG_OP='DELETE' THEN target:=OLD.trade_id; owner:=OLD.user_id;
 ELSE target:=NEW.trade_id; owner:=NEW.user_id; END IF;
 IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM owner THEN RAISE EXCEPTION 'Image owner required' USING ERRCODE='42501'; END IF;
 IF TG_OP='UPDATE' AND (NEW.trade_id IS DISTINCT FROM OLD.trade_id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.storage_path IS DISTINCT FROM OLD.storage_path) THEN
  RAISE EXCEPTION 'Image identity immutable' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.trades WHERE id=target AND user_id=owner FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=target) THEN
  RAISE EXCEPTION 'Image parent unavailable or locked' USING ERRCODE='42501';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NOT starts_with(NEW.storage_path,owner::text||'/'||target::text||'/') OR
 NEW.storage_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(entry|position|exit|other)/[0-9a-f-]{36}\.(jpg|png|webp)$' THEN
  RAISE EXCEPTION 'Image path must match trade' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.guard_cleanup_image_metadata() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER a_image_cleanup_lock BEFORE INSERT OR UPDATE OR DELETE ON public.trade_images
 FOR EACH ROW EXECUTE FUNCTION tradego_session_api.guard_cleanup_image_metadata();

-- Policy-only Storage protection. Do not update/delete storage.objects using SQL.
-- Serialize normal user mutations with the parent trade lock where the path refers to an existing trade.
-- Old loose paths remain outside this task; a manifest with a noncanonical linked path is blocked.
CREATE FUNCTION tradego_session_api.storage_path_unlocked(p_path text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE second_part text; target uuid; owner uuid:=auth.uid();
BEGIN
 IF owner IS NULL OR split_part(p_path,'/',1)<>owner::text THEN RETURN false; END IF;
 second_part:=split_part(p_path,'/',2);
 IF second_part !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN true; END IF;
 target:=second_part::uuid;
 PERFORM 1 FROM public.trades WHERE id=target AND user_id=owner FOR UPDATE;
 RETURN NOT EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j WHERE j.trade_id=target AND j.user_id=owner);
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.storage_path_unlocked(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.storage_path_unlocked(text) TO authenticated;
CREATE POLICY tradego_cleanup_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (bucket_id<>'trade-images' OR tradego_session_api.storage_path_unlocked(name));
CREATE POLICY tradego_cleanup_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (bucket_id<>'trade-images' OR tradego_session_api.storage_path_unlocked(name))
 WITH CHECK (bucket_id<>'trade-images' OR tradego_session_api.storage_path_unlocked(name));
CREATE POLICY tradego_cleanup_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING (bucket_id<>'trade-images' OR tradego_session_api.storage_path_unlocked(name));

-- Service-only claim and fencing token. Retry by explicit negative acknowledgement or expired lease.
-- Storage deletion is idempotent, but a lease alone cannot fence an already-running object request.
CREATE FUNCTION tradego_session_api.claim_trade_cleanup(p_trade_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE j tradego_session_api.trade_cleanup_jobs%ROWTYPE; token uuid:=gen_random_uuid(); paths jsonb; prefix text;
BEGIN
 SELECT * INTO j FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=p_trade_id FOR UPDATE;
 IF NOT FOUND OR j.state='verified' OR (j.state='cleaning' AND j.lease_until>clock_timestamp()) THEN RETURN NULL; END IF;
 prefix:=j.user_id::text||'/'||j.trade_id::text||'/';
 IF NOT EXISTS(SELECT 1 FROM public.trades t JOIN public.trading_cycles c ON c.id=t.cycle_id AND c.user_id=t.user_id
 WHERE t.id=j.trade_id AND t.user_id=j.user_id AND t.deleted_at IS NOT NULL AND t.version=j.expected_version AND c.status='active') THEN
  RAISE EXCEPTION 'Cleanup state changed' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM public.trade_images i WHERE i.trade_id=j.trade_id AND NOT starts_with(i.storage_path,prefix))
 OR EXISTS(SELECT 1 FROM public.trade_images i WHERE starts_with(i.storage_path,prefix) AND i.trade_id<>j.trade_id)
 OR EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='trade-images' AND starts_with(o.name,prefix)
 AND o.name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(entry|position|exit|other)/[0-9a-f-]{36}\.(jpg|png|webp)$') THEN
  RAISE EXCEPTION 'Unsafe cleanup path' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(jsonb_agg(DISTINCT o.name),'[]'::jsonb) INTO paths FROM storage.objects o WHERE o.bucket_id='trade-images' AND starts_with(o.name,prefix);
 UPDATE tradego_session_api.trade_cleanup_jobs SET state='cleaning',attempts=attempts+1,lease_token=token,lease_until=clock_timestamp()+interval '5 minutes' WHERE trade_id=j.trade_id;
 RETURN jsonb_build_object('trade_id',j.trade_id,'lease_token',token,'paths',paths,'attempt',j.attempts+1,'bucket','trade-images');
END $$;
CREATE FUNCTION tradego_session_api.finish_trade_cleanup(p_trade_id uuid,p_token uuid,p_success boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE j tradego_session_api.trade_cleanup_jobs%ROWTYPE; outcome text;
BEGIN
 SELECT * INTO j FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=p_trade_id FOR UPDATE;
 IF NOT FOUND OR j.state<>'cleaning' OR j.lease_token IS DISTINCT FROM p_token OR j.lease_until<=clock_timestamp() THEN
  RAISE EXCEPTION 'Stale cleanup lease' USING ERRCODE='42501';
 END IF;
 outcome:='retry';
 IF p_success IS TRUE AND NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='trade-images' AND starts_with(o.name,j.user_id::text||'/'||j.trade_id::text||'/')) THEN outcome:='verified'; END IF;
 UPDATE tradego_session_api.trade_cleanup_jobs SET state=outcome,lease_token=NULL,lease_until=NULL,
 verified_at=CASE WHEN outcome='verified' THEN clock_timestamp() ELSE NULL END WHERE trade_id=j.trade_id;
 RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.claim_trade_cleanup(uuid),tradego_session_api.finish_trade_cleanup(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.claim_trade_cleanup(uuid),tradego_session_api.finish_trade_cleanup(uuid,uuid,boolean) TO service_role;
CREATE FUNCTION public.claim_trade_cleanup(p_trade_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.claim_trade_cleanup(p_trade_id);
CREATE FUNCTION public.finish_trade_cleanup(p_trade_id uuid,p_token uuid,p_success boolean) RETURNS text LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.finish_trade_cleanup(p_trade_id,p_token,p_success);
REVOKE ALL ON FUNCTION public.claim_trade_cleanup(uuid),public.finish_trade_cleanup(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_trade_cleanup(uuid),public.finish_trade_cleanup(uuid,uuid,boolean) TO service_role;

-- Never blindly resend a claimed email after a worker crash. Mark aged claims uncertain for reconciliation.
CREATE FUNCTION tradego_session_api.reconcile_stale_security_mail() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE n integer;
BEGIN
 UPDATE tradego_session_api.security_mail_outbox SET state='uncertain'
 WHERE state='claimed' AND claimed_at<clock_timestamp()-interval '15 minutes';
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.reconcile_stale_security_mail() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.reconcile_stale_security_mail() TO service_role;
CREATE FUNCTION public.reconcile_stale_tradego_security_mail() RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.reconcile_stale_security_mail();
REVOKE ALL ON FUNCTION public.reconcile_stale_tradego_security_mail() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_stale_tradego_security_mail() TO service_role;
NOTIFY pgrst,'reload schema';
