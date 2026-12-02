SET LOCAL lock_timeout='5s';
LOCK TABLE public.trading_cycles, public.trades, public.trade_strategies IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.trading_cycles WHERE status='active' AND trade_limit IS NOT NULL) THEN RAISE EXCEPTION 'Active legacy limit remains'; END IF;
 IF EXISTS(SELECT 1 FROM public.trades WHERE strategy_id IS NOT NULL) THEN RAISE EXCEPTION 'Legacy strategy value must be preserved first'; END IF;
 IF EXISTS(SELECT 1 FROM public.trade_strategies a LEFT JOIN public.trades t ON t.id=a.trade_id LEFT JOIN public.strategies s ON s.id=a.strategy_id WHERE t.id IS NULL OR s.id IS NULL OR a.user_id IS DISTINCT FROM t.user_id OR a.user_id IS DISTINCT FROM s.user_id) THEN RAISE EXCEPTION 'Invalid strategy association'; END IF;
END $$;
CREATE TABLE tradego_private.retired_cycle_limits(
 cycle_id uuid PRIMARY KEY REFERENCES public.trading_cycles(id),
 trade_limit integer NOT NULL CHECK(trade_limit>0)
);
ALTER TABLE tradego_private.retired_cycle_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE tradego_private.retired_cycle_limits FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO tradego_private.retired_cycle_limits SELECT id,trade_limit FROM public.trading_cycles WHERE trade_limit IS NOT NULL;
DO $$
DECLARE def text; revised text;
BEGIN
 IF EXISTS(SELECT id,trade_limit FROM public.trading_cycles WHERE trade_limit IS NOT NULL EXCEPT SELECT cycle_id,trade_limit FROM tradego_private.retired_cycle_limits) OR EXISTS(SELECT cycle_id,trade_limit FROM tradego_private.retired_cycle_limits EXCEPT SELECT id,trade_limit FROM public.trading_cycles WHERE trade_limit IS NOT NULL) THEN RAISE EXCEPTION 'Historical limit mismatch'; END IF;
 IF has_table_privilege('anon','tradego_private.retired_cycle_limits','SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('authenticated','tradego_private.retired_cycle_limits','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Historical metadata exposed'; END IF;
 SELECT pg_get_functiondef('tradego_private.create_trading_cycle(uuid,text,numeric,integer,text)'::regprocedure) INTO def;
 revised:=regexp_replace(def,'\mtrade_limit\M\s*,','');
 IF revised=def THEN RAISE EXCEPTION 'Cycle insert field not found'; END IF;
 def:=revised;
 revised:=regexp_replace(def,',\s*NULL,\s*''active''',', ''active''');
 IF revised=def OR revised ~* '\mtrade_limit\M' THEN RAISE EXCEPTION 'Cycle insert value or field mismatch'; END IF;
 EXECUTE revised;
 SELECT pg_get_functiondef('tradego_private.guard_trading_cycle_mutations()'::regprocedure) INTO def;
 revised:=regexp_replace(def,'\m(NEW|OLD)\.trade_limit\s*,','','gi');
 IF revised=def OR revised ~* '\m(NEW|OLD)\.trade_limit\M' THEN RAISE EXCEPTION 'Guard dependency removal failed'; END IF;
 EXECUTE revised;
END $$;
ALTER TABLE public.trading_cycles DROP CONSTRAINT trading_cycles_limit_check;
ALTER TABLE public.trading_cycles DROP COLUMN trade_limit RESTRICT;
DROP TRIGGER trades_sync_legacy_strategy ON public.trades;
DROP FUNCTION tradego_private.sync_legacy_trade_strategy() RESTRICT;
ALTER TABLE public.trades DROP CONSTRAINT trades_strategy_fk;
DROP INDEX public.trades_user_strategy_idx;
ALTER TABLE public.trades DROP COLUMN strategy_id RESTRICT;
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='trade_strategies' AND column_name='strategy_id') THEN RAISE EXCEPTION 'New strategy relation damaged'; END IF;
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND ((table_name='trades' AND column_name='strategy_id') OR (table_name='trading_cycles' AND column_name='trade_limit'))) THEN RAISE EXCEPTION 'Legacy columns remain'; END IF;
END $$;
NOTIFY pgrst,'reload schema';
