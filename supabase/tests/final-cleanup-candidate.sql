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
