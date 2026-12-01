SET LOCAL lock_timeout='5s';
ALTER TABLE public.strategies ADD COLUMN is_active boolean NOT NULL DEFAULT true;
CREATE FUNCTION tradego_private.enforce_trade_strategy_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.trade_strategies%ROWTYPE; t public.trades%ROWTYPE; s text; enabled boolean;
BEGIN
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
END; $$;
REVOKE ALL ON FUNCTION tradego_private.enforce_trade_strategy_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trade_strategies_guard BEFORE INSERT OR UPDATE OR DELETE ON public.trade_strategies FOR EACH ROW EXECUTE FUNCTION tradego_private.enforce_trade_strategy_guard();
NOTIFY pgrst,'reload schema';
