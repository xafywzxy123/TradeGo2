SET LOCAL lock_timeout='5s';
LOCK TABLE public.trades IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.trade_strategies IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
IF EXISTS (SELECT 1 FROM public.trades t WHERE t.strategy_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=t.id AND a.strategy_id=t.strategy_id AND a.user_id=t.user_id)) THEN
RAISE EXCEPTION '发现尚未迁移的旧策略关联，停止兼容升级';
END IF;
END $$;
CREATE FUNCTION tradego_private.sync_legacy_trade_strategy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
IF TG_OP='UPDATE' THEN
 IF NEW.strategy_id IS NOT DISTINCT FROM OLD.strategy_id THEN RETURN NEW; END IF;
END IF;
IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM NEW.user_id THEN RAISE EXCEPTION '无权修改旧版策略关联'; END IF;
IF NEW.deleted_at IS NOT NULL THEN RAISE EXCEPTION '回收站交易不能修改策略'; END IF;
IF TG_OP='UPDATE' THEN
 IF EXISTS(SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=NEW.id AND a.user_id=NEW.user_id AND a.strategy_id IS DISTINCT FROM OLD.strategy_id)
 OR (OLD.strategy_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=NEW.id AND a.user_id=NEW.user_id AND a.strategy_id=OLD.strategy_id)) THEN
 RAISE EXCEPTION '新版策略关联已变更，请刷新并使用新版客户端';
 END IF;
 IF OLD.strategy_id IS NOT NULL THEN
 DELETE FROM public.trade_strategies WHERE trade_id=NEW.id AND user_id=NEW.user_id AND strategy_id=OLD.strategy_id;
 END IF;
END IF;
IF NEW.strategy_id IS NOT NULL THEN
INSERT INTO public.trade_strategies(trade_id,strategy_id,user_id) VALUES(NEW.id,NEW.strategy_id,NEW.user_id);
END IF;
RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION tradego_private.sync_legacy_trade_strategy() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trades_sync_legacy_strategy AFTER INSERT OR UPDATE OF strategy_id ON public.trades FOR EACH ROW EXECUTE FUNCTION tradego_private.sync_legacy_trade_strategy();
NOTIFY pgrst,'reload schema';
