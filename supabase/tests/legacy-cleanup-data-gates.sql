-- Read-only checks. These pass conditions are necessary, not permission to DROP.
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.user_settings WHERE sessions IS DISTINCT FROM '[{"end":"15:00","name":"亚洲盘","start":"08:00"},{"end":"20:00","name":"欧洲盘","start":"15:00"},{"end":"04:00","name":"美盘","start":"20:00"}]'::jsonb) THEN RAISE EXCEPTION 'Custom legacy sessions must be reviewed before removal'; END IF;
 IF EXISTS(SELECT 1 FROM public.trading_cycles WHERE status='active' AND trade_limit IS NOT NULL) THEN RAISE EXCEPTION 'Active legacy cycle limit'; END IF;
 IF EXISTS(SELECT 1 FROM public.trades t WHERE t.strategy_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=t.id AND a.strategy_id=t.strategy_id AND a.user_id=t.user_id)) THEN RAISE EXCEPTION 'Missing legacy strategy link'; END IF;
 IF EXISTS(SELECT 1 FROM public.trade_strategies a LEFT JOIN public.trades t ON t.id=a.trade_id LEFT JOIN public.strategies s ON s.id=a.strategy_id WHERE t.id IS NULL OR s.id IS NULL OR a.user_id IS DISTINCT FROM t.user_id OR a.user_id IS DISTINCT FROM s.user_id) THEN RAISE EXCEPTION 'Invalid strategy association'; END IF;
END $$;
SELECT (SELECT count(*) FROM public.user_settings WHERE sessions IS NOT NULL) AS legacy_session_rows,(SELECT count(*) FROM public.trading_cycles WHERE trade_limit IS NOT NULL) AS legacy_cycle_limits,(SELECT count(*) FROM public.trades WHERE strategy_id IS NOT NULL) AS legacy_strategy_rows;
SELECT 'PASS: legacy cleanup data preflight; dependency and device gates remain' AS result;
