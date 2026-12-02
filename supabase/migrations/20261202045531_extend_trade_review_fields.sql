SET LOCAL lock_timeout='5s';
ALTER TABLE public.trades ADD COLUMN review_status text;
ALTER TABLE public.trades ADD CONSTRAINT trades_review_status_check CHECK (review_status IN ('pending','reviewed'));
CREATE OR REPLACE FUNCTION public.save_trade_with_strategies(
 p_trade_id uuid, p_expected_version integer, p_expected_strategy_ids uuid[], p_strategy_ids uuid[], p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); old_row public.trades%ROWTYPE; new_row public.trades%ROWTYPE; current_ids uuid[]; expected_ids uuid[]; desired_ids uuid[]; saved_version integer;
BEGIN
IF u IS NULL THEN RAISE EXCEPTION '请先登录'; END IF;
IF p_trade_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR p_payload - ARRAY['account_id','cycle_id','symbol_code','direction','final_net_pnl','initial_risk_amount','opened_at','closed_at','open_price','close_price','quantity','quantity_unit','initial_stop_price','review_notes','final_stop_price','initial_risk_pct','planned_rr','timeframe','entry_reason','exit_reason','trade_plan','emotion_before','emotion_after','followed_plan','violated_discipline','early_exit','impulsive','chased','broke_stop_rule','emotion_affected','review_status']::text[] <> '{}'::jsonb THEN RAISE EXCEPTION '交易参数不合法'; END IF;
IF p_expected_strategy_ids IS NULL OR p_strategy_ids IS NULL OR EXISTS(SELECT 1 FROM unnest(p_expected_strategy_ids || p_strategy_ids) x WHERE x IS NULL) THEN RAISE EXCEPTION '策略列表不合法'; END IF;
SELECT COALESCE(array_agg(DISTINCT x ORDER BY x),'{}'::uuid[]) INTO expected_ids FROM unnest(p_expected_strategy_ids) x;
SELECT COALESCE(array_agg(DISTINCT x ORDER BY x),'{}'::uuid[]) INTO desired_ids FROM unnest(p_strategy_ids) x;
IF cardinality(expected_ids)<>cardinality(p_expected_strategy_ids) OR cardinality(desired_ids)<>cardinality(p_strategy_ids) THEN RAISE EXCEPTION '策略列表存在重复项'; END IF;
IF p_expected_version IS NULL THEN
 IF cardinality(expected_ids)<>0 THEN RAISE EXCEPTION '新增交易不能指定旧策略'; END IF;
 new_row:=jsonb_populate_record(NULL::public.trades,p_payload);
 INSERT INTO public.trades(id,user_id,account_id,cycle_id,symbol_code,direction,final_net_pnl,initial_risk_amount,opened_at,closed_at,open_price,close_price,quantity,quantity_unit,initial_stop_price,review_notes,final_stop_price,initial_risk_pct,planned_rr,timeframe,entry_reason,exit_reason,trade_plan,emotion_before,emotion_after,followed_plan,violated_discipline,early_exit,impulsive,chased,broke_stop_rule,emotion_affected,review_status) VALUES(p_trade_id,u,new_row.account_id,new_row.cycle_id,new_row.symbol_code,new_row.direction,new_row.final_net_pnl,new_row.initial_risk_amount,new_row.opened_at,new_row.closed_at,new_row.open_price,new_row.close_price,new_row.quantity,new_row.quantity_unit,new_row.initial_stop_price,new_row.review_notes,new_row.final_stop_price,new_row.initial_risk_pct,new_row.planned_rr,new_row.timeframe,new_row.entry_reason,new_row.exit_reason,new_row.trade_plan,new_row.emotion_before,new_row.emotion_after,new_row.followed_plan,new_row.violated_discipline,new_row.early_exit,new_row.impulsive,new_row.chased,new_row.broke_stop_rule,new_row.emotion_affected,new_row.review_status) RETURNING version INTO saved_version;
ELSE
 SELECT * INTO old_row FROM public.trades WHERE id=p_trade_id AND user_id=u FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION '交易不存在或无权访问'; END IF;
 IF old_row.version IS DISTINCT FROM p_expected_version THEN RAISE EXCEPTION '交易已在其他设备更新，请刷新后重试'; END IF;
 IF old_row.deleted_at IS NOT NULL THEN RAISE EXCEPTION '回收站交易不能修改'; END IF;
 SELECT COALESCE(array_agg(strategy_id ORDER BY strategy_id),'{}'::uuid[]) INTO current_ids FROM public.trade_strategies WHERE trade_id=p_trade_id AND user_id=u;
 IF current_ids IS DISTINCT FROM expected_ids THEN RAISE EXCEPTION '策略关联已在其他设备更新，请刷新后重试'; END IF;
 new_row:=jsonb_populate_record(old_row,p_payload);
 IF new_row.account_id IS DISTINCT FROM old_row.account_id OR new_row.cycle_id IS DISTINCT FROM old_row.cycle_id THEN RAISE EXCEPTION '交易不能变更所属账户或周期'; END IF;
 UPDATE public.trades SET symbol_code=new_row.symbol_code,direction=new_row.direction,final_net_pnl=new_row.final_net_pnl,initial_risk_amount=new_row.initial_risk_amount,opened_at=new_row.opened_at,closed_at=new_row.closed_at,open_price=new_row.open_price,close_price=new_row.close_price,quantity=new_row.quantity,quantity_unit=new_row.quantity_unit,initial_stop_price=new_row.initial_stop_price,review_notes=new_row.review_notes,final_stop_price=new_row.final_stop_price,initial_risk_pct=new_row.initial_risk_pct,planned_rr=new_row.planned_rr,timeframe=new_row.timeframe,entry_reason=new_row.entry_reason,exit_reason=new_row.exit_reason,trade_plan=new_row.trade_plan,emotion_before=new_row.emotion_before,emotion_after=new_row.emotion_after,followed_plan=new_row.followed_plan,violated_discipline=new_row.violated_discipline,early_exit=new_row.early_exit,impulsive=new_row.impulsive,chased=new_row.chased,broke_stop_rule=new_row.broke_stop_rule,emotion_affected=new_row.emotion_affected,review_status=new_row.review_status WHERE id=p_trade_id AND user_id=u RETURNING version INTO saved_version;
END IF;
DELETE FROM public.trade_strategies WHERE trade_id=p_trade_id AND user_id=u AND NOT(strategy_id=ANY(desired_ids));
INSERT INTO public.trade_strategies(trade_id,strategy_id)
SELECT p_trade_id,x FROM unnest(desired_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=p_trade_id AND a.strategy_id=x AND a.user_id=u);
SELECT version INTO STRICT saved_version FROM public.trades WHERE id=p_trade_id AND user_id=u;
RETURN jsonb_build_object('id',p_trade_id,'version',saved_version,'strategy_ids',desired_ids);
END $$;
CREATE OR REPLACE FUNCTION public.save_trade_with_strategies(p_trade_id uuid,p_expected_version integer,p_payload jsonb,p_strategy_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); t public.trades%ROWTYPE; v public.trades%ROWTYPE; new_version integer;
BEGIN
IF u IS NULL OR p_trade_id IS NULL THEN RAISE EXCEPTION '无权保存交易'; END IF;
IF p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('account_id','cycle_id','symbol_code','direction','final_net_pnl','initial_risk_amount','opened_at','closed_at','open_price','close_price','quantity','quantity_unit','initial_stop_price','review_notes','final_stop_price','initial_risk_pct','planned_rr','timeframe','entry_reason','exit_reason','trade_plan','emotion_before','emotion_after','followed_plan','violated_discipline','early_exit','impulsive','chased','broke_stop_rule','emotion_affected','review_status')) THEN RAISE EXCEPTION '交易字段不合法'; END IF;
IF p_strategy_ids IS NULL OR coalesce(array_ndims(p_strategy_ids),1)<>1 OR EXISTS(SELECT 1 FROM unnest(p_strategy_ids) x WHERE x IS NULL) OR cardinality(p_strategy_ids)<>(SELECT count(DISTINCT x) FROM unnest(p_strategy_ids) x) THEN RAISE EXCEPTION '策略列表不合法'; END IF;
IF p_expected_version IS NULL THEN
 v:=jsonb_populate_record(NULL::public.trades,p_payload);
 INSERT INTO public.trades(id,account_id,cycle_id,symbol_code,direction,final_net_pnl,initial_risk_amount,opened_at,closed_at,open_price,close_price,quantity,quantity_unit,initial_stop_price,review_notes,final_stop_price,initial_risk_pct,planned_rr,timeframe,entry_reason,exit_reason,trade_plan,emotion_before,emotion_after,followed_plan,violated_discipline,early_exit,impulsive,chased,broke_stop_rule,emotion_affected,review_status) VALUES(p_trade_id,v.account_id,v.cycle_id,v.symbol_code,v.direction,v.final_net_pnl,v.initial_risk_amount,v.opened_at,v.closed_at,v.open_price,v.close_price,v.quantity,v.quantity_unit,v.initial_stop_price,v.review_notes,v.final_stop_price,v.initial_risk_pct,v.planned_rr,v.timeframe,v.entry_reason,v.exit_reason,v.trade_plan,v.emotion_before,v.emotion_after,v.followed_plan,v.violated_discipline,v.early_exit,v.impulsive,v.chased,v.broke_stop_rule,v.emotion_affected,v.review_status);
ELSE
 SELECT * INTO t FROM public.trades WHERE id=p_trade_id AND user_id=u FOR UPDATE;
 IF NOT FOUND OR t.version IS DISTINCT FROM p_expected_version THEN RAISE EXCEPTION '交易已在其他设备更新，请刷新后重试'; END IF;
 IF t.deleted_at IS NOT NULL THEN RAISE EXCEPTION '回收站交易不能修改'; END IF;
 v:=jsonb_populate_record(t,p_payload);
 IF v.account_id IS DISTINCT FROM t.account_id OR v.cycle_id IS DISTINCT FROM t.cycle_id THEN RAISE EXCEPTION '交易所属账户及周期不能修改'; END IF;
 UPDATE public.trades SET symbol_code=v.symbol_code,direction=v.direction,final_net_pnl=v.final_net_pnl,initial_risk_amount=v.initial_risk_amount,opened_at=v.opened_at,closed_at=v.closed_at,open_price=v.open_price,close_price=v.close_price,quantity=v.quantity,quantity_unit=v.quantity_unit,initial_stop_price=v.initial_stop_price,review_notes=v.review_notes,final_stop_price=v.final_stop_price,initial_risk_pct=v.initial_risk_pct,planned_rr=v.planned_rr,timeframe=v.timeframe,entry_reason=v.entry_reason,exit_reason=v.exit_reason,trade_plan=v.trade_plan,emotion_before=v.emotion_before,emotion_after=v.emotion_after,followed_plan=v.followed_plan,violated_discipline=v.violated_discipline,early_exit=v.early_exit,impulsive=v.impulsive,chased=v.chased,broke_stop_rule=v.broke_stop_rule,emotion_affected=v.emotion_affected,review_status=v.review_status WHERE id=p_trade_id AND user_id=u;
END IF;
DELETE FROM public.trade_strategies WHERE trade_id=p_trade_id AND user_id=u AND NOT (strategy_id=ANY(p_strategy_ids));
INSERT INTO public.trade_strategies(trade_id,strategy_id)
SELECT p_trade_id,s FROM unnest(p_strategy_ids) s
WHERE NOT EXISTS(SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=p_trade_id AND a.user_id=u AND a.strategy_id=s);
SELECT version INTO STRICT new_version FROM public.trades WHERE id=p_trade_id AND user_id=u;
RETURN jsonb_build_object('id',p_trade_id,'version',new_version);
END $$;
NOTIFY pgrst,'reload schema';
