-- Post-cleanup read-only release checks.
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND ((table_name='trades' AND column_name='strategy_id') OR (table_name='trading_cycles' AND column_name='trade_limit') OR (table_name='user_settings' AND column_name='sessions'))) THEN RAISE EXCEPTION 'Retired columns remain'; END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='trade_strategies' AND column_name='strategy_id') THEN RAISE EXCEPTION 'New strategy relation missing'; END IF;
 IF EXISTS(SELECT 1 FROM public.trade_strategies a LEFT JOIN public.trades t ON t.id=a.trade_id LEFT JOIN public.strategies s ON s.id=a.strategy_id WHERE t.id IS NULL OR s.id IS NULL OR a.user_id IS DISTINCT FROM t.user_id OR a.user_id IS DISTINCT FROM s.user_id) THEN RAISE EXCEPTION 'Invalid strategy association'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='tradego_private.retired_cycle_limits'::regclass AND relrowsecurity) THEN RAISE EXCEPTION 'Historical metadata RLS missing'; END IF;
 IF has_table_privilege('anon','tradego_private.retired_cycle_limits','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('authenticated','tradego_private.retired_cycle_limits','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('service_role','tradego_private.retired_cycle_limits','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'Historical metadata exposed'; END IF;
 IF EXISTS(SELECT 1 FROM tradego_private.retired_cycle_limits l LEFT JOIN public.trading_cycles c ON c.id=l.cycle_id WHERE c.id IS NULL OR c.status<>'archived' OR l.trade_limit<=0) THEN RAISE EXCEPTION 'Historical limit invalid'; END IF;
 IF EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.trades'::regclass AND tgname='trades_sync_legacy_strategy') THEN RAISE EXCEPTION 'Retired bridge remains'; END IF;
END $$;
SELECT 'PASS: retired columns absent, historical metadata private, new strategy relation intact' AS result;
