-- account-lifecycle-candidate.sql
-- ISOLATED CANDIDATE ONLY. No destructive production RPC.
-- Preview linked/missing/orphan object names within the exact user/trade prefix.
-- Do not execute from a client: this is a read-only snapshot, NOT a durable deletion lock.
CREATE FUNCTION public.preview_trade_image_cleanup(p_trade_id uuid,p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=''
AS $$
DECLARE prefix text; result jsonb;
BEGIN
 PERFORM public.preview_trade_permanent_delete(p_trade_id,p_expected_version);
 prefix:=auth.uid()::text||'/'||p_trade_id::text||'/';
 WITH linked AS (
   SELECT i.storage_path AS path FROM public.trade_images i WHERE i.trade_id=p_trade_id AND i.user_id=auth.uid()
 ), objects AS (
   SELECT o.name AS path FROM storage.objects o WHERE o.bucket_id='trade-images' AND starts_with(o.name,prefix)
 ), paths AS (
   SELECT coalesce(l.path,o.path) AS path,l.path IS NOT NULL AS linked,o.path IS NOT NULL AS present
   FROM linked l FULL JOIN objects o USING(path)
 ), classified AS (
   SELECT p.*,
     (NOT starts_with(p.path,prefix) OR p.path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(entry|position|exit|other)/[0-9a-f-]{36}\.(jpg|png|webp)$'
       OR EXISTS(SELECT 1 FROM public.trade_images i WHERE i.storage_path=p.path AND i.trade_id<>p_trade_id)) AS blocked
   FROM paths p
 )
 SELECT jsonb_build_object('trade_id',p_trade_id,'version',p_expected_version,'execute_enabled',false,
  'paths',coalesce(jsonb_agg(jsonb_build_object('path',path,'linked',linked,'present',present,'blocked',blocked) ORDER BY path),'[]'::jsonb),
  'linked_count',count(*) FILTER(WHERE linked),'object_count',count(*) FILTER(WHERE present),
  'orphan_count',count(*) FILTER(WHERE present AND NOT linked),'missing_count',count(*) FILTER(WHERE linked AND NOT present),
  'blocked_count',count(*) FILTER(WHERE blocked))
 INTO result FROM classified;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.preview_trade_image_cleanup(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.preview_trade_image_cleanup(uuid,integer) TO authenticated;

-- One implemented optional event: an application session revocation. No verification/reset mail suppression.
-- A private outbox contains only event/user identifiers and delivery state, never tokens or email content.
CREATE TABLE tradego_session_api.security_mail_outbox(
 event_id uuid PRIMARY KEY, user_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), claimed_at timestamptz,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','claimed','sent','cancelled','uncertain'))
);
ALTER TABLE tradego_session_api.security_mail_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE tradego_session_api.security_mail_outbox FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION tradego_session_api.enqueue_session_notice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF auth.uid()=NEW.user_id AND EXISTS(SELECT 1 FROM public.user_settings s WHERE s.user_id=NEW.user_id AND s.optional_security_email) THEN
  INSERT INTO tradego_session_api.security_mail_outbox(event_id,user_id) VALUES(NEW.session_id,NEW.user_id) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.enqueue_session_notice() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER session_notice AFTER INSERT ON tradego_session_api.revoked_sessions
 FOR EACH ROW EXECUTE FUNCTION tradego_session_api.enqueue_session_notice();
-- Server worker only. No browser key or direct queue-table access.
GRANT USAGE ON SCHEMA tradego_session_api TO service_role;
CREATE FUNCTION tradego_session_api.claim_security_mail() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE event uuid;
BEGIN
 UPDATE tradego_session_api.security_mail_outbox q SET state='cancelled'
 WHERE q.state='pending' AND NOT EXISTS(SELECT 1 FROM public.user_settings s WHERE s.user_id=q.user_id AND s.optional_security_email);
 SELECT q.event_id INTO event FROM tradego_session_api.security_mail_outbox q
 WHERE q.state='pending' ORDER BY q.created_at,q.event_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF event IS NOT NULL THEN UPDATE tradego_session_api.security_mail_outbox SET state='claimed',claimed_at=now() WHERE event_id=event; END IF;
 RETURN event;
END $$;
CREATE FUNCTION tradego_session_api.security_mail_recipient(p_event uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE recipient text; owner uuid;
BEGIN
 SELECT q.user_id INTO owner FROM tradego_session_api.security_mail_outbox q WHERE q.event_id=p_event AND q.state='claimed' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT u.email INTO recipient FROM auth.users u JOIN public.user_settings s ON s.user_id=u.id
 WHERE u.id=owner AND u.email_confirmed_at IS NOT NULL AND s.optional_security_email;
 IF recipient IS NULL THEN UPDATE tradego_session_api.security_mail_outbox SET state='cancelled' WHERE event_id=p_event; END IF;
 RETURN recipient;
END $$;
CREATE FUNCTION tradego_session_api.finish_security_mail(p_event uuid,p_outcome text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF p_outcome NOT IN ('sent','uncertain') OR p_outcome IS NULL THEN RAISE EXCEPTION 'Invalid outcome'; END IF;
 UPDATE tradego_session_api.security_mail_outbox SET state=p_outcome WHERE event_id=p_event AND state='claimed';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.claim_security_mail(),tradego_session_api.security_mail_recipient(uuid),tradego_session_api.finish_security_mail(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.claim_security_mail(),tradego_session_api.security_mail_recipient(uuid),tradego_session_api.finish_security_mail(uuid,text) TO service_role;
CREATE FUNCTION public.claim_tradego_security_mail() RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.claim_security_mail();
CREATE FUNCTION public.tradego_security_mail_recipient(p_event uuid) RETURNS text LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.security_mail_recipient(p_event);
CREATE FUNCTION public.finish_tradego_security_mail(p_event uuid,p_outcome text) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.finish_security_mail(p_event,p_outcome);
REVOKE ALL ON FUNCTION public.claim_tradego_security_mail(),public.tradego_security_mail_recipient(uuid),public.finish_tradego_security_mail(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_tradego_security_mail(),public.tradego_security_mail_recipient(uuid),public.finish_tradego_security_mail(uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';

-- durable-cleanup-candidate.sql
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

-- final-cleanup-candidate.sql
-- ISOLATED CANDIDATE ONLY. No hosted or browser deletion.
CREATE TABLE tradego_session_api.cleanup_finalization_context(tx xid8 PRIMARY KEY,trade_id uuid NOT NULL,user_id uuid NOT NULL);
ALTER TABLE tradego_session_api.cleanup_finalization_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tradego_session_api.cleanup_finalization_context FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION tradego_session_api.finalizing(p_trade_id uuid,p_user_id uuid) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=''
AS $$ SELECT EXISTS(SELECT 1 FROM tradego_session_api.cleanup_finalization_context c
 WHERE c.tx=pg_current_xact_id_if_assigned() AND c.trade_id=p_trade_id AND c.user_id=p_user_id) $$;
REVOKE ALL ON FUNCTION tradego_session_api.finalizing(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION tradego_private.bump_trade_strategy_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.trade_strategies%ROWTYPE;
BEGIN
IF TG_OP='DELETE' AND tradego_session_api.finalizing(OLD.trade_id,OLD.user_id) THEN RETURN NULL; END IF;

IF TG_OP='DELETE' THEN r:=OLD; ELSE r:=NEW; END IF;
IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM r.user_id THEN RAISE EXCEPTION '无权修改交易策略'; END IF;
UPDATE public.trades SET updated_at=now() WHERE id=r.trade_id AND user_id=r.user_id;
RETURN NULL;
END $function$
;
CREATE OR REPLACE FUNCTION tradego_private.enforce_trade_cycle_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_status text;
        v_user_id uuid;
            v_account_id uuid;
                v_cycle_id uuid;
                BEGIN
IF TG_OP='DELETE' AND tradego_session_api.finalizing(OLD.id,OLD.user_id) THEN RETURN OLD; END IF;

                    IF TG_OP = 'DELETE' THEN
                            v_user_id := OLD.user_id;
                                    v_account_id := OLD.account_id;
                                            v_cycle_id := OLD.cycle_id;
                                                ELSE
                                                        v_user_id := NEW.user_id;
                                                                v_account_id := NEW.account_id;
                                                                        v_cycle_id := NEW.cycle_id;
                                                                            END IF;

                                                                                IF auth.uid() IS NULL
                                                                                       OR auth.uid() IS DISTINCT FROM v_user_id THEN
                                                                                               RAISE EXCEPTION '无权操作该交易';
                                                                                                   END IF;

                                                                                                       IF TG_OP = 'UPDATE' THEN
                                                                                                               IF NEW.user_id IS DISTINCT FROM OLD.user_id
                                                                                                                          OR NEW.account_id IS DISTINCT FROM OLD.account_id
                                                                                                                                     OR NEW.cycle_id IS DISTINCT FROM OLD.cycle_id THEN
                                                                                                                                                 RAISE EXCEPTION '交易所属用户、账户及周期不能修改';
                                                                                                                                                         END IF;
                                                                                                                                                             END IF;

                                                                                                                                                                 IF v_cycle_id IS NULL THEN
                                                                                                                                                                         RAISE EXCEPTION '交易必须关联交易周期';
                                                                                                                                                                             END IF;

                                                                                                                                                                                 SELECT status INTO v_status
                                                                                                                                                                                     FROM public.trading_cycles
                                                                                                                                                                                         WHERE id = v_cycle_id
                                                                                                                                                                                               AND user_id = v_user_id
                                                                                                                                                                                                     AND account_id = v_account_id
                                                                                                                                                                                                         FOR UPDATE;

                                                                                                                                                                                                             IF NOT FOUND THEN
                                                                                                                                                                                                                     RAISE EXCEPTION '交易周期不存在或归属错误';
                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                             IF v_status IS DISTINCT FROM 'active' THEN
                                                                                                                                                                                                                                     RAISE EXCEPTION '已封存周期的交易不能修改或删除';
                                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                                             IF TG_OP = 'DELETE' THEN
                                                                                                                                                                                                                                                     RETURN OLD;
                                                                                                                                                                                                                                                         END IF;

                                                                                                                                                                                                                                                             RETURN NEW;
                                                                                                                                                                                                                                                             END;
                                                                                                                                                                                                                                                             $function$
;
CREATE OR REPLACE FUNCTION tradego_private.enforce_trade_mistake_tag_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_row public.trade_mistake_tags%ROWTYPE;
        v_trade public.trades%ROWTYPE;
            v_status text;
                v_active boolean;
                BEGIN
IF TG_OP='DELETE' AND tradego_session_api.finalizing(OLD.trade_id,OLD.user_id) THEN RETURN OLD; END IF;

                    IF TG_OP='UPDATE' THEN
                            RAISE EXCEPTION '禁止直接修改标签关联';
                                END IF;

                                    IF TG_OP='DELETE' THEN
                                            v_row := OLD;
                                                ELSE
                                                        v_row := NEW;
                                                            END IF;

                                                                IF auth.uid() IS NULL
                                                                    OR auth.uid() IS DISTINCT FROM v_row.user_id THEN
                                                                            RAISE EXCEPTION '无权操作该标签关联';
                                                                                END IF;

                                                                                    SELECT * INTO v_trade
                                                                                        FROM public.trades
                                                                                            WHERE id=v_row.trade_id
                                                                                                AND user_id=v_row.user_id
                                                                                                    FOR UPDATE;

                                                                                                        IF NOT FOUND THEN
                                                                                                                IF TG_OP='DELETE' THEN
                                                                                                                            RETURN OLD;
                                                                                                                                    END IF;
                                                                                                                                            RAISE EXCEPTION '交易不存在或归属错误';
                                                                                                                                                END IF;

                                                                                                                                                    IF v_trade.deleted_at IS NOT NULL THEN
                                                                                                                                                            RAISE EXCEPTION '回收站交易不能修改标签';
                                                                                                                                                                END IF;

                                                                                                                                                                    SELECT status INTO v_status
                                                                                                                                                                        FROM public.trading_cycles
                                                                                                                                                                            WHERE id=v_trade.cycle_id
                                                                                                                                                                                AND user_id=v_row.user_id
                                                                                                                                                                                    AND account_id=v_trade.account_id
                                                                                                                                                                                        FOR UPDATE;

                                                                                                                                                                                            IF NOT FOUND
                                                                                                                                                                                                OR v_status IS DISTINCT FROM 'active' THEN
                                                                                                                                                                                                        RAISE EXCEPTION '非活跃周期不能修改交易标签';
                                                                                                                                                                                                            END IF;

                                                                                                                                                                                                                IF TG_OP='DELETE' THEN
                                                                                                                                                                                                                        RETURN OLD;
                                                                                                                                                                                                                            END IF;

                                                                                                                                                                                                                                SELECT is_active INTO v_active
                                                                                                                                                                                                                                    FROM public.mistake_tags
                                                                                                                                                                                                                                        WHERE id=v_row.tag_id
                                                                                                                                                                                                                                            AND user_id=v_row.user_id
                                                                                                                                                                                                                                                FOR SHARE;

                                                                                                                                                                                                                                                    IF NOT FOUND THEN
                                                                                                                                                                                                                                                            RAISE EXCEPTION '标签不存在或归属错误';
                                                                                                                                                                                                                                                                END IF;

                                                                                                                                                                                                                                                                    IF v_active IS DISTINCT FROM true THEN
                                                                                                                                                                                                                                                                            RAISE EXCEPTION '停用标签不能新增关联';
                                                                                                                                                                                                                                                                                END IF;

                                                                                                                                                                                                                                                                                    RETURN NEW;
                                                                                                                                                                                                                                                                                    END;
                                                                                                                                                                                                                                                                                    $function$
;
CREATE OR REPLACE FUNCTION tradego_private.enforce_trade_strategy_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.trade_strategies%ROWTYPE; t public.trades%ROWTYPE; s text; enabled boolean;
BEGIN
IF TG_OP='DELETE' AND tradego_session_api.finalizing(OLD.trade_id,OLD.user_id) THEN RETURN OLD; END IF;

IF TG_OP='UPDATE' THEN RAISE EXCEPTION '禁止直接修改策略关联'; END IF;
IF TG_OP='DELETE' THEN r:=OLD; ELSE r:=NEW; END IF;
IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM r.user_id THEN RAISE EXCEPTION '无权操作策略关联'; END IF;
SELECT * INTO t FROM public.trades WHERE id=r.trade_id AND user_id=r.user_id FOR UPDATE;
IF NOT FOUND THEN
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RAISE EXCEPTION '交易不存在或归属错误';
END IF;
IF t.deleted_at IS NOT NULL THEN RAISE EXCEPTION '回收站交易不能修改策略'; END IF;
SELECT status INTO s FROM public.trading_cycles WHERE id=t.cycle_id AND user_id=r.user_id AND account_id=t.account_id FOR UPDATE;
IF NOT FOUND OR s IS DISTINCT FROM 'active' THEN RAISE EXCEPTION '非活跃周期不能修改交易策略'; END IF;
IF TG_OP='DELETE' THEN RETURN OLD; END IF;
SELECT is_active AND deleted_at IS NULL INTO enabled FROM public.strategies WHERE id=r.strategy_id AND user_id=r.user_id FOR SHARE;
IF NOT FOUND OR enabled IS DISTINCT FROM true THEN RAISE EXCEPTION '策略不存在、已停用或已删除'; END IF;
RETURN NEW;
END; $function$
;
CREATE OR REPLACE FUNCTION tradego_private.guard_trade_stop_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.trade_stop_history%ROWTYPE; parent public.trades%ROWTYPE; cycle_status text;
BEGIN
IF TG_OP='DELETE' AND tradego_session_api.finalizing(OLD.trade_id,OLD.user_id) THEN RETURN OLD; END IF;

IF TG_OP='DELETE' THEN r:=OLD; ELSE r:=NEW; END IF;
IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM r.user_id THEN RAISE EXCEPTION '无权修改止损历史'; END IF;
IF TG_OP='UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.trade_id IS DISTINCT FROM OLD.trade_id OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
 RAISE EXCEPTION '止损历史所属交易不能修改';
END IF;
SELECT * INTO parent FROM public.trades WHERE id=r.trade_id AND user_id=r.user_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION '交易不存在或无权访问'; END IF;
IF parent.deleted_at IS NOT NULL THEN RAISE EXCEPTION '回收站交易不能修改止损历史'; END IF;
SELECT status INTO cycle_status FROM public.trading_cycles WHERE id=parent.cycle_id AND user_id=parent.user_id AND account_id=parent.account_id FOR UPDATE;
IF NOT FOUND OR cycle_status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION '已封存周期不能修改止损历史'; END IF;
IF TG_OP='DELETE' THEN RETURN OLD; END IF;
RETURN NEW;
END $function$
;

ALTER TABLE tradego_session_api.trade_cleanup_jobs DROP CONSTRAINT trade_cleanup_jobs_state_check;
ALTER TABLE tradego_session_api.trade_cleanup_jobs ADD CONSTRAINT trade_cleanup_jobs_state_check
 CHECK(state IN ('locked','cleaning','retry','verified','completed'));
ALTER TABLE tradego_session_api.trade_cleanup_jobs ADD COLUMN completed_at timestamptz;
CREATE OR REPLACE FUNCTION tradego_session_api.guard_locked_trade() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF TG_OP='DELETE' AND tradego_session_api.finalizing(OLD.id,OLD.user_id) THEN RETURN OLD; END IF;
 IF EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j WHERE j.trade_id=CASE WHEN TG_OP='INSERT' THEN NEW.id ELSE OLD.id END) THEN
  RAISE EXCEPTION 'Trade cleanup locked or completed' USING ERRCODE='42501';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER a_trade_cleanup_lock ON public.trades;
CREATE TRIGGER a_trade_cleanup_lock BEFORE INSERT OR UPDATE OR DELETE ON public.trades
 FOR EACH ROW EXECUTE FUNCTION tradego_session_api.guard_locked_trade();
CREATE OR REPLACE FUNCTION tradego_session_api.guard_locked_cycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 IF (TG_OP='DELETE' OR NEW.status IS DISTINCT FROM OLD.status) AND EXISTS(
 SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j WHERE j.cycle_id=OLD.id AND j.state<>'completed') THEN
  RAISE EXCEPTION 'Cycle contains unfinished trade cleanup' USING ERRCODE='42501';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION tradego_session_api.guard_cleanup_image_metadata() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE target uuid; owner uuid;
BEGIN
 IF TG_OP='DELETE' THEN
 IF tradego_session_api.finalizing(OLD.trade_id,OLD.user_id) THEN RETURN OLD; END IF;
 target:=OLD.trade_id; owner:=OLD.user_id;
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

-- Affected cycle's legacy report remains quarantined even after finalization.
-- A future revision-bound generation protocol must replace this gate, not bypass it.
CREATE FUNCTION tradego_session_api.report_path_allowed(p_path text,p_lock boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $$
DECLARE owner uuid:=auth.uid(); part text; cycle uuid;
BEGIN
 IF owner IS NULL OR split_part(p_path,'/',1)<>owner::text THEN RETURN false; END IF;
 part:=split_part(p_path,'/',2);
 IF part !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN true; END IF;
 cycle:=part::uuid;
 IF p_lock THEN PERFORM 1 FROM public.trading_cycles WHERE id=cycle AND user_id=owner FOR UPDATE; END IF;
 RETURN NOT EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs j WHERE j.cycle_id=cycle AND j.user_id=owner);
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.report_path_allowed(text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.report_path_allowed(text,boolean) TO authenticated;
CREATE POLICY tradego_report_cleanup_select ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING (bucket_id<>'trade-reports' OR tradego_session_api.report_path_allowed(name,false));
CREATE POLICY tradego_report_cleanup_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (bucket_id<>'trade-reports' OR tradego_session_api.report_path_allowed(name,true));
CREATE POLICY tradego_report_cleanup_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (bucket_id<>'trade-reports' OR tradego_session_api.report_path_allowed(name,true))
 WITH CHECK (bucket_id<>'trade-reports' OR tradego_session_api.report_path_allowed(name,true));
CREATE FUNCTION tradego_session_api.finalize_trade_cleanup(p_trade_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE j tradego_session_api.trade_cleanup_jobs%ROWTYPE; t public.trades%ROWTYPE;
BEGIN
 SELECT * INTO j FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=p_trade_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing cleanup job' USING ERRCODE='42501'; END IF;
 IF j.state='completed' THEN RETURN 'completed'; END IF;
 SELECT * INTO t FROM public.trades WHERE id=j.trade_id AND user_id=j.user_id FOR UPDATE;
 IF NOT FOUND THEN
   IF EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=p_trade_id AND state='completed') THEN RETURN 'completed'; END IF;
   RAISE EXCEPTION 'Trade missing before finalization' USING ERRCODE='42501';
 END IF;
 PERFORM 1 FROM public.trading_cycles WHERE id=t.cycle_id AND user_id=t.user_id AND account_id=t.account_id AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active cycle required' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=p_trade_id FOR UPDATE;
 IF j.state<>'verified' OR t.deleted_at IS NULL OR t.version<>j.expected_version OR t.cycle_id<>j.cycle_id THEN
  RAISE EXCEPTION 'Cleanup not verified or stale' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM storage.objects o WHERE
 (o.bucket_id='trade-images' AND starts_with(o.name,j.user_id::text||'/'||j.trade_id::text||'/'))
 OR (o.bucket_id='trade-reports' AND starts_with(o.name,j.user_id::text||'/'||j.cycle_id::text||'/'))) THEN
  RAISE EXCEPTION 'Storage cleanup incomplete' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM public.trade_images i WHERE i.trade_id=j.trade_id AND NOT starts_with(i.storage_path,j.user_id::text||'/'||j.trade_id::text||'/'))
 OR EXISTS(SELECT 1 FROM public.trade_images i WHERE i.trade_id<>j.trade_id AND starts_with(i.storage_path,j.user_id::text||'/'||j.trade_id::text||'/')) THEN
  RAISE EXCEPTION 'Unsafe image reference' USING ERRCODE='42501';
 END IF;
 INSERT INTO tradego_session_api.cleanup_finalization_context(tx,trade_id,user_id) VALUES(pg_current_xact_id(),j.trade_id,j.user_id);
 DELETE FROM public.trades WHERE id=j.trade_id AND user_id=j.user_id AND version=j.expected_version AND deleted_at IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Final delete lost version' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.trade_images WHERE trade_id=j.trade_id)
 OR EXISTS(SELECT 1 FROM public.trade_stop_history WHERE trade_id=j.trade_id)
 OR EXISTS(SELECT 1 FROM public.trade_strategies WHERE trade_id=j.trade_id)
 OR EXISTS(SELECT 1 FROM public.trade_mistake_tags WHERE trade_id=j.trade_id) THEN
  RAISE EXCEPTION 'Dependent cleanup incomplete' USING ERRCODE='42501';
 END IF;
 DELETE FROM tradego_session_api.cleanup_finalization_context WHERE tx=pg_current_xact_id();
 UPDATE tradego_session_api.trade_cleanup_jobs SET state='completed',completed_at=clock_timestamp() WHERE trade_id=j.trade_id;
 RETURN 'completed';
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.finalize_trade_cleanup(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.finalize_trade_cleanup(uuid) TO service_role;
CREATE FUNCTION public.finalize_trade_cleanup(p_trade_id uuid) RETURNS text LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.finalize_trade_cleanup(p_trade_id);
REVOKE ALL ON FUNCTION public.finalize_trade_cleanup(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.finalize_trade_cleanup(uuid) TO service_role;
CREATE OR REPLACE FUNCTION tradego_session_api.claim_trade_cleanup(p_trade_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE j tradego_session_api.trade_cleanup_jobs%ROWTYPE; token uuid:=gen_random_uuid(); paths jsonb; prefix text;
BEGIN
 SELECT * INTO j FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=p_trade_id FOR UPDATE;
 IF NOT FOUND OR j.state IN ('verified','completed') OR (j.state='cleaning' AND j.lease_until>clock_timestamp()) THEN RETURN NULL; END IF;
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

NOTIFY pgrst,'reload schema';

-- report-revision-candidate.sql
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

-- cleanup-worker-candidate.sql
-- ISOLATED CANDIDATE ONLY. No hosted install, no automatic runner.
ALTER TABLE tradego_session_api.trade_cleanup_jobs ADD COLUMN next_check_at timestamptz NOT NULL DEFAULT now();
CREATE FUNCTION tradego_session_api.my_cleanup_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE jobs jsonb; enabled boolean;
BEGIN
 IF NOT tradego_session_api.allowed() THEN RAISE EXCEPTION 'Valid session required' USING ERRCODE='42501'; END IF;
 SELECT c.enabled INTO enabled FROM tradego_session_api.cleanup_control c WHERE singleton;
 SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.created_at DESC),'[]'::jsonb) INTO jobs FROM (
 SELECT trade_id,cycle_id,state,attempts,created_at,completed_at FROM tradego_session_api.trade_cleanup_jobs
 WHERE user_id=auth.uid() AND state<>'completed'
 UNION ALL
 SELECT * FROM (SELECT trade_id,cycle_id,state,attempts,created_at,completed_at FROM tradego_session_api.trade_cleanup_jobs
 WHERE user_id=auth.uid() AND state='completed' ORDER BY completed_at DESC LIMIT 30) recent
 ) j;
 RETURN jsonb_build_object('enabled',coalesce(enabled,false),'jobs',jobs);
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.my_cleanup_status() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.my_cleanup_status() TO authenticated;
CREATE FUNCTION public.my_trade_cleanup_status() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.my_cleanup_status();
REVOKE ALL ON FUNCTION public.my_trade_cleanup_status() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.my_trade_cleanup_status() TO authenticated;
CREATE FUNCTION tradego_session_api.cleanup_worklist() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.next_check_at,j.trade_id),'[]'::jsonb) FROM (
 SELECT trade_id,user_id,cycle_id,state,next_check_at FROM tradego_session_api.trade_cleanup_jobs
 WHERE next_check_at<=now() AND (state<>'cleaning' OR lease_until<=now())
 ORDER BY next_check_at,trade_id LIMIT 20
) j $$;
CREATE FUNCTION tradego_session_api.claim_cleanup_work(p_trade_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE j tradego_session_api.trade_cleanup_jobs%ROWTYPE; plan jsonb; reports jsonb;
BEGIN
 SELECT * INTO j FROM tradego_session_api.trade_cleanup_jobs WHERE trade_id=p_trade_id FOR UPDATE;
 IF NOT FOUND OR j.state='completed' OR (j.state='cleaning' AND j.lease_until>clock_timestamp()) THEN RETURN NULL; END IF;
 IF j.state='verified' THEN UPDATE tradego_session_api.trade_cleanup_jobs SET state='retry' WHERE trade_id=j.trade_id; END IF;
 plan:=tradego_session_api.claim_trade_cleanup(p_trade_id);
 IF plan IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(o.name ORDER BY o.name),'[]'::jsonb) INTO reports FROM storage.objects o
 WHERE o.bucket_id='trade-reports' AND starts_with(o.name,j.user_id::text||'/'||j.cycle_id::text||'/');
 RETURN plan||jsonb_build_object('report_paths',reports);
END $$;
CREATE FUNCTION tradego_session_api.defer_cleanup_check(p_trade_id uuid,p_success boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
 UPDATE tradego_session_api.trade_cleanup_jobs SET next_check_at=clock_timestamp()+CASE
 WHEN state='completed' AND p_success THEN interval '5 minutes' ELSE interval '30 seconds' END WHERE trade_id=p_trade_id;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION tradego_session_api.cleanup_worklist(),tradego_session_api.claim_cleanup_work(uuid),tradego_session_api.defer_cleanup_check(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION tradego_session_api.cleanup_worklist(),tradego_session_api.claim_cleanup_work(uuid),tradego_session_api.defer_cleanup_check(uuid,boolean) TO service_role;
CREATE FUNCTION public.trade_cleanup_worklist() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.cleanup_worklist();
CREATE FUNCTION public.claim_trade_cleanup_work(p_trade_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.claim_cleanup_work(p_trade_id);
CREATE FUNCTION public.defer_trade_cleanup_check(p_trade_id uuid,p_success boolean) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=''
RETURN tradego_session_api.defer_cleanup_check(p_trade_id,p_success);
REVOKE ALL ON FUNCTION public.trade_cleanup_worklist(),public.claim_trade_cleanup_work(uuid),public.defer_trade_cleanup_check(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trade_cleanup_worklist(),public.claim_trade_cleanup_work(uuid),public.defer_trade_cleanup_check(uuid,boolean) TO service_role;
NOTIFY pgrst,'reload schema';
