SET LOCAL lock_timeout='5s';
ALTER TABLE public.trade_stop_history ADD CONSTRAINT stop_history_finite_chk CHECK (stop_price::text NOT IN ('NaN','Infinity','-Infinity') AND isfinite(moved_at));
CREATE FUNCTION tradego_private.guard_trade_stop_history() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE r public.trade_stop_history%ROWTYPE; parent public.trades%ROWTYPE; cycle_status text;
BEGIN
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
END $$;
REVOKE ALL ON FUNCTION tradego_private.guard_trade_stop_history() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trade_stop_history_guard BEFORE INSERT OR UPDATE OR DELETE ON public.trade_stop_history FOR EACH ROW EXECUTE FUNCTION tradego_private.guard_trade_stop_history();
NOTIFY pgrst,'reload schema';
