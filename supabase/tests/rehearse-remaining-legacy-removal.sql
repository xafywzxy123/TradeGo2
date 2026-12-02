-- CI-only: rehearsal of the remaining legacy columns. Nothing is committed.
\set ON_ERROR_STOP on
\if :{?isolated_replay}
\else
  DO $$ BEGIN RAISE EXCEPTION 'Isolated CI flag required'; END $$;
\endif
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM auth.users) OR EXISTS(SELECT 1 FROM public.accounts) OR EXISTS(SELECT 1 FROM public.trades) OR EXISTS(SELECT 1 FROM public.trading_cycles) THEN RAISE EXCEPTION 'Refuse nonempty database'; END IF;
END $$;
-- Build a historical cycle and record its exact retired limit before deletion.
CREATE TABLE tradego_private.retired_cycle_limits(
 cycle_id uuid PRIMARY KEY REFERENCES public.trading_cycles(id),
 trade_limit integer NOT NULL CHECK(trade_limit>0)
);
ALTER TABLE tradego_private.retired_cycle_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE tradego_private.retired_cycle_limits FROM PUBLIC,anon,authenticated,service_role;
DO $$
DECLARE u uuid:=gen_random_uuid(); a uuid; c uuid:=gen_random_uuid(); next_id uuid;
 def text; revised text;
BEGIN
 INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES(u,u::text||'@example.invalid','{}','{}');
 SELECT id INTO STRICT a FROM public.accounts WHERE user_id=u AND is_default;
 INSERT INTO public.trading_cycles(id,user_id,account_id,cycle_number,initial_capital,capital_mode,trade_limit,status,archived_at,ending_capital,ending_capital_at)
 VALUES(c,u,a,1,100,'reset',20,'archived',now(),120,now());
 IF EXISTS(SELECT 1 FROM public.trading_cycles WHERE status='active' AND trade_limit IS NOT NULL) THEN RAISE EXCEPTION 'Active limit remains'; END IF;
 INSERT INTO tradego_private.retired_cycle_limits SELECT id,trade_limit FROM public.trading_cycles WHERE trade_limit IS NOT NULL;
 IF NOT EXISTS(SELECT 1 FROM tradego_private.retired_cycle_limits WHERE cycle_id=c AND trade_limit=20) THEN RAISE EXCEPTION 'Historical limit lost'; END IF;
 IF has_table_privilege('anon','tradego_private.retired_cycle_limits','SELECT,INSERT,UPDATE,DELETE') OR has_table_privilege('authenticated','tradego_private.retired_cycle_limits','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Historical metadata exposed'; END IF;
 -- Preserve function signature, security mode, search_path and grants.
 SELECT pg_get_functiondef('tradego_private.create_trading_cycle(uuid,text,numeric,integer,text)'::regprocedure) INTO def;
 revised:=regexp_replace(def,'\mtrade_limit\M\s*,','');
 IF revised=def THEN RAISE EXCEPTION 'Cycle insert field not found'; END IF;
 def:=revised;
 revised:=regexp_replace(def,',\s*NULL,\s*''active''',', ''active''');
 IF revised=def THEN RAISE EXCEPTION 'Cycle insert value not found'; END IF;
 EXECUTE revised;
 SELECT pg_get_functiondef('tradego_private.guard_trading_cycle_mutations()'::regprocedure) INTO def;
 revised:=regexp_replace(def,'\m(NEW|OLD)\.trade_limit\s*,','','gi');
 IF revised=def OR revised ~* '\m(NEW|OLD)\.trade_limit\M' THEN RAISE EXCEPTION 'Guard dependency removal failed'; END IF;
 EXECUTE revised;
 ALTER TABLE public.trading_cycles DROP CONSTRAINT trading_cycles_limit_check;
 ALTER TABLE public.trading_cycles DROP COLUMN trade_limit RESTRICT;
 IF NOT EXISTS(SELECT 1 FROM public.trading_cycles WHERE id=c AND ending_capital=120 AND initial_capital=100 AND status='archived') THEN RAISE EXCEPTION 'Historical cycle changed'; END IF;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 SET LOCAL ROLE authenticated;
 SELECT id INTO STRICT next_id FROM public.create_trading_cycle(a,'carry');
 IF NOT EXISTS(SELECT 1 FROM public.trading_cycles WHERE id=next_id AND previous_cycle_id=c AND initial_capital=120 AND status='active') THEN RAISE EXCEPTION 'Carry after removal failed'; END IF;
 PERFORM public.archive_trading_cycle(next_id);
 IF NOT EXISTS(SELECT 1 FROM public.trading_cycles WHERE id=next_id AND status='archived' AND ending_capital=120) THEN RAISE EXCEPTION 'Archive after removal failed'; END IF;
 RESET ROLE;
END $$;
-- Actual project currently has no non-null legacy single-strategy values.
-- Recheck this stricter condition before removal; never silently discard a value.
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.trades WHERE strategy_id IS NOT NULL) THEN RAISE EXCEPTION 'Legacy strategy value must be preserved first'; END IF;
END $$;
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
\i supabase/tests/trading-cycles.sql
\i supabase/tests/post-legacy-strategy-regression.sql
\i supabase/tests/trade-review-fields.sql
\i supabase/tests/trade-stop-history.sql
ROLLBACK;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM auth.users) OR EXISTS(SELECT 1 FROM public.trades) OR EXISTS(SELECT 1 FROM public.trading_cycles) OR to_regclass('tradego_private.retired_cycle_limits') IS NOT NULL THEN RAISE EXCEPTION 'Rehearsal rollback failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='trades' AND column_name='strategy_id') OR NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='trading_cycles' AND column_name='trade_limit') OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.trades'::regclass AND tgname='trades_sync_legacy_strategy') THEN RAISE EXCEPTION 'Legacy schema rollback failed'; END IF;
END $$;
SELECT 'PASS: isolated remaining legacy removal, exact historical limit preservation, regression and rollback' AS result;
