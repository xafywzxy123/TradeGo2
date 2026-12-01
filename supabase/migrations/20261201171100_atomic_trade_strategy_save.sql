SET LOCAL lock_timeout='5s';
CREATE FUNCTION tradego_private.bump_trade_strategy_version() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.trade_strategies%ROWTYPE;
BEGIN
IF TG_OP='DELETE' THEN r:=OLD; ELSE r:=NEW; END IF;
IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM r.user_id THEN RAISE EXCEPTION '无权修改交易策略'; END IF;
UPDATE public.trades SET updated_at=now() WHERE id=r.trade_id AND user_id=r.user_id;
RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION tradego_private.bump_trade_strategy_version() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER trade_strategies_bump_parent AFTER INSERT OR DELETE ON public.trade_strategies FOR EACH ROW EXECUTE FUNCTION tradego_private.bump_trade_strategy_version();
CREATE FUNCTION public.save_trade_with_strategies(p_trade_id uuid,p_expected_version integer,p_payload jsonb,p_strategy_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); t public.trades%ROWTYPE; v public.trades%ROWTYPE; new_version integer;
BEGIN
IF u IS NULL OR p_trade_id IS NULL THEN RAISE EXCEPTION '无权保存交易'; END IF;
IF p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('account_id','cycle_id','symbol_code','direction','final_net_pnl','initial_risk_amount','opened_at','closed_at','open_price','close_price','quantity','quantity_unit','initial_stop_price','review_notes')) THEN RAISE EXCEPTION '交易字段不合法'; END IF;
IF p_strategy_ids IS NULL OR coalesce(array_ndims(p_strategy_ids),1)<>1 OR EXISTS(SELECT 1 FROM unnest(p_strategy_ids) x WHERE x IS NULL) OR cardinality(p_strategy_ids)<>(SELECT count(DISTINCT x) FROM unnest(p_strategy_ids) x) THEN RAISE EXCEPTION '策略列表不合法'; END IF;
IF p_expected_version IS NULL THEN
 v:=jsonb_populate_record(NULL::public.trades,p_payload);
 INSERT INTO public.trades(id,account_id,cycle_id,symbol_code,direction,final_net_pnl,initial_risk_amount,opened_at,closed_at,open_price,close_price,quantity,quantity_unit,initial_stop_price,review_notes) VALUES(p_trade_id,v.account_id,v.cycle_id,v.symbol_code,v.direction,v.final_net_pnl,v.initial_risk_amount,v.opened_at,v.closed_at,v.open_price,v.close_price,v.quantity,v.quantity_unit,v.initial_stop_price,v.review_notes);
ELSE
 SELECT * INTO t FROM public.trades WHERE id=p_trade_id AND user_id=u FOR UPDATE;
 IF NOT FOUND OR t.version IS DISTINCT FROM p_expected_version THEN RAISE EXCEPTION '交易已在其他设备更新，请刷新后重试'; END IF;
 IF t.deleted_at IS NOT NULL THEN RAISE EXCEPTION '回收站交易不能修改'; END IF;
 v:=jsonb_populate_record(t,p_payload);
 IF v.account_id IS DISTINCT FROM t.account_id OR v.cycle_id IS DISTINCT FROM t.cycle_id THEN RAISE EXCEPTION '交易所属账户及周期不能修改'; END IF;
 UPDATE public.trades SET symbol_code=v.symbol_code,direction=v.direction,final_net_pnl=v.final_net_pnl,initial_risk_amount=v.initial_risk_amount,opened_at=v.opened_at,closed_at=v.closed_at,open_price=v.open_price,close_price=v.close_price,quantity=v.quantity,quantity_unit=v.quantity_unit,initial_stop_price=v.initial_stop_price,review_notes=v.review_notes WHERE id=p_trade_id AND user_id=u;
END IF;
DELETE FROM public.trade_strategies WHERE trade_id=p_trade_id AND user_id=u AND NOT (strategy_id=ANY(p_strategy_ids));
INSERT INTO public.trade_strategies(trade_id,strategy_id)
SELECT p_trade_id,s FROM unnest(p_strategy_ids) s
WHERE NOT EXISTS(SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=p_trade_id AND a.user_id=u AND a.strategy_id=s);
SELECT version INTO STRICT new_version FROM public.trades WHERE id=p_trade_id AND user_id=u;
RETURN jsonb_build_object('id',p_trade_id,'version',new_version);
END $$;
REVOKE ALL ON FUNCTION public.save_trade_with_strategies(uuid,integer,jsonb,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_trade_with_strategies(uuid,integer,jsonb,uuid[]) TO authenticated;
NOTIFY pgrst,'reload schema';
