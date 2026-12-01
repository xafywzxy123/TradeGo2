SET LOCAL lock_timeout='5s';
CREATE FUNCTION public.save_trade_with_strategies(
 p_trade_id uuid, p_expected_version integer, p_expected_strategy_ids uuid[], p_strategy_ids uuid[], p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); old_row public.trades%ROWTYPE; new_row public.trades%ROWTYPE; current_ids uuid[]; expected_ids uuid[]; desired_ids uuid[]; saved_version integer;
BEGIN
IF u IS NULL THEN RAISE EXCEPTION '请先登录'; END IF;
IF p_trade_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR p_payload - ARRAY['account_id','cycle_id','symbol_code','direction','final_net_pnl','initial_risk_amount','opened_at','closed_at','open_price','close_price','quantity','quantity_unit','initial_stop_price','review_notes']::text[] <> '{}'::jsonb THEN RAISE EXCEPTION '交易参数不合法'; END IF;
IF p_expected_strategy_ids IS NULL OR p_strategy_ids IS NULL OR EXISTS(SELECT 1 FROM unnest(p_expected_strategy_ids || p_strategy_ids) x WHERE x IS NULL) THEN RAISE EXCEPTION '策略列表不合法'; END IF;
SELECT COALESCE(array_agg(DISTINCT x ORDER BY x),'{}'::uuid[]) INTO expected_ids FROM unnest(p_expected_strategy_ids) x;
SELECT COALESCE(array_agg(DISTINCT x ORDER BY x),'{}'::uuid[]) INTO desired_ids FROM unnest(p_strategy_ids) x;
IF cardinality(expected_ids)<>cardinality(p_expected_strategy_ids) OR cardinality(desired_ids)<>cardinality(p_strategy_ids) THEN RAISE EXCEPTION '策略列表存在重复项'; END IF;
IF p_expected_version IS NULL THEN
 IF cardinality(expected_ids)<>0 THEN RAISE EXCEPTION '新增交易不能指定旧策略'; END IF;
 new_row:=jsonb_populate_record(NULL::public.trades,p_payload);
 INSERT INTO public.trades(id,user_id,account_id,cycle_id,symbol_code,direction,final_net_pnl,initial_risk_amount,opened_at,closed_at,open_price,close_price,quantity,quantity_unit,initial_stop_price,review_notes) VALUES(p_trade_id,u,new_row.account_id,new_row.cycle_id,new_row.symbol_code,new_row.direction,new_row.final_net_pnl,new_row.initial_risk_amount,new_row.opened_at,new_row.closed_at,new_row.open_price,new_row.close_price,new_row.quantity,new_row.quantity_unit,new_row.initial_stop_price,new_row.review_notes) RETURNING version INTO saved_version;
ELSE
 SELECT * INTO old_row FROM public.trades WHERE id=p_trade_id AND user_id=u FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION '交易不存在或无权访问'; END IF;
 IF old_row.version IS DISTINCT FROM p_expected_version THEN RAISE EXCEPTION '交易已在其他设备更新，请刷新后重试'; END IF;
 IF old_row.deleted_at IS NOT NULL THEN RAISE EXCEPTION '回收站交易不能修改'; END IF;
 SELECT COALESCE(array_agg(strategy_id ORDER BY strategy_id),'{}'::uuid[]) INTO current_ids FROM public.trade_strategies WHERE trade_id=p_trade_id AND user_id=u;
 IF current_ids IS DISTINCT FROM expected_ids THEN RAISE EXCEPTION '策略关联已在其他设备更新，请刷新后重试'; END IF;
 new_row:=jsonb_populate_record(old_row,p_payload);
 IF new_row.account_id IS DISTINCT FROM old_row.account_id OR new_row.cycle_id IS DISTINCT FROM old_row.cycle_id THEN RAISE EXCEPTION '交易不能变更所属账户或周期'; END IF;
 UPDATE public.trades SET symbol_code=new_row.symbol_code,direction=new_row.direction,final_net_pnl=new_row.final_net_pnl,initial_risk_amount=new_row.initial_risk_amount,opened_at=new_row.opened_at,closed_at=new_row.closed_at,open_price=new_row.open_price,close_price=new_row.close_price,quantity=new_row.quantity,quantity_unit=new_row.quantity_unit,initial_stop_price=new_row.initial_stop_price,review_notes=new_row.review_notes WHERE id=p_trade_id AND user_id=u RETURNING version INTO saved_version;
END IF;
DELETE FROM public.trade_strategies WHERE trade_id=p_trade_id AND user_id=u AND NOT(strategy_id=ANY(desired_ids));
INSERT INTO public.trade_strategies(trade_id,strategy_id)
SELECT p_trade_id,x FROM unnest(desired_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=p_trade_id AND a.strategy_id=x AND a.user_id=u);
RETURN jsonb_build_object('id',p_trade_id,'version',saved_version,'strategy_ids',desired_ids);
END $$;
REVOKE ALL ON FUNCTION public.save_trade_with_strategies(uuid,integer,uuid[],uuid[],jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_trade_with_strategies(uuid,integer,uuid[],uuid[],jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
