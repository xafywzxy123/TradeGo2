BEGIN;

DO $$
DECLARE
  fixture_user uuid := gen_random_uuid();
  fixture_session uuid := gen_random_uuid();
  default_account uuid;
  legacy_cycle uuid;
  active_cycle uuid;
  trade_id uuid;
  object_name text;
BEGIN
  IF to_regprocedure('public.my_tradego_journal(text)') IS NOT NULL THEN
    RAISE EXCEPTION 'Expected the schema before the journal upgrade';
  END IF;

  INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
    VALUES (fixture_user,fixture_user::text||'@example.invalid','{}','{}');
  INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after)
    VALUES (fixture_session,fixture_user,now(),now(),now()+interval '1 hour');
  PERFORM set_config('request.jwt.claim.sub',fixture_user::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object(
    'sub',fixture_user,'session_id',fixture_session,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;

  SELECT id INTO STRICT default_account FROM public.accounts WHERE user_id=fixture_user AND is_default;
  SELECT id INTO STRICT legacy_cycle FROM public.create_trading_cycle(default_account,'reset',1000);
  PERFORM public.archive_trading_cycle(legacy_cycle);
  SELECT id INTO STRICT active_cycle FROM public.create_trading_cycle(default_account,'reset',100);
  INSERT INTO public.cash_transactions(account_id,cycle_id,type,amount)
    VALUES (default_account,active_cycle,'deposit',3);

  FOR n IN 1..5 LOOP
    trade_id:=gen_random_uuid();
    PERFORM public.save_trade_with_strategies(trade_id,NULL,jsonb_build_object(
      'account_id',default_account,'cycle_id',active_cycle,
      'symbol_code','XAUUSD','direction','short','final_net_pnl',12.50,'initial_risk_amount',5,
      'closed_at',CASE WHEN n>3 THEN now() END
    ),ARRAY[]::uuid[]);
    object_name:=fixture_user::text||'/'||trade_id::text||'/entry/'||gen_random_uuid()::text||'.png';
    INSERT INTO storage.objects(bucket_id,name,metadata)
      VALUES ('trade-images',object_name,jsonb_build_object('size',68));
    INSERT INTO public.trade_images(trade_id,storage_path,file_name,size_bytes)
      VALUES (trade_id,object_name,'fixture.png',68);
    IF n<5 THEN UPDATE public.trades SET deleted_at=now() WHERE id=trade_id; END IF;
  END LOOP;
  RESET ROLE;
END
$$;

CREATE FUNCTION pg_temp.journal_upgrade_fixture(fixture_owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'accounts', (SELECT jsonb_agg(to_jsonb(a)-'journal_mode' ORDER BY a.id)
      FROM public.accounts a WHERE a.user_id=fixture_owner),
    'cycles', (SELECT jsonb_agg(to_jsonb(c)-'backtest_trade_target' ORDER BY c.id)
      FROM public.trading_cycles c WHERE c.user_id=fixture_owner),
    'trades', (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.trades t WHERE t.user_id=fixture_owner),
    'cash', (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM public.cash_transactions f WHERE f.user_id=fixture_owner),
    'image_links', (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.trade_images i WHERE i.user_id=fixture_owner),
    'image_objects', (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM storage.objects o
      WHERE o.bucket_id='trade-images' AND split_part(o.name,'/',1)=fixture_owner::text)
  );
$$;

CREATE TEMP TABLE journal_upgrade_before AS SELECT pg_temp.journal_upgrade_fixture(auth.uid()) AS payload;

\ir ../migrations/20261203161600_backtest_and_live_journals.sql

DO $$
DECLARE
  fixture_user uuid := auth.uid();
  journal jsonb;
  baseline jsonb := (SELECT payload FROM pg_temp.journal_upgrade_before);
  original_account uuid;
  original_cycle uuid;
  sealed_balance numeric;
  next_cycle public.trading_cycles%ROWTYPE;
  queued_trade uuid:=gen_random_uuid();
BEGIN
  IF jsonb_array_length(baseline->'image_objects') IS DISTINCT FROM 5
     OR jsonb_array_length(baseline->'image_links') IS DISTINCT FROM 5 THEN
    RAISE EXCEPTION 'Missing attachment fixtures';
  END IF;
  IF baseline IS DISTINCT FROM pg_temp.journal_upgrade_fixture(fixture_user) THEN
    RAISE EXCEPTION 'Existing account, cycle, trade, cash or attachment data changed';
  END IF;

  SET LOCAL ROLE authenticated;
  journal:=public.my_tradego_journal('backtest')->'snapshot';
  SELECT id INTO STRICT original_account FROM public.accounts WHERE user_id=fixture_user AND is_default;
  SELECT id INTO STRICT original_cycle FROM public.trading_cycles WHERE account_id=original_account AND status='active';
  IF (journal #>> '{account,id}')::uuid IS DISTINCT FROM original_account
     OR (journal #>> '{cycles,0,id}')::uuid IS DISTINCT FROM original_cycle
     OR jsonb_array_length(journal->'cycles') IS DISTINCT FROM 2
     OR jsonb_array_length(journal->'trades') IS DISTINCT FROM 1
     OR journal #>> '{trades,0,final_net_pnl}' IS DISTINCT FROM '12.50'
     OR journal #>> '{trades,0,r_multiple}' IS DISTINCT FROM '2.5000'
     OR journal #>> '{cash,0,amount}' IS DISTINCT FROM '3.00'
     OR public.my_tradego_journal('live') IS NOT NULL THEN
    RAISE EXCEPTION 'Upgraded journal does not project the existing data correctly';
  END IF;

  -- The old PWA can still flush an order queued before the migration using its
  -- original RPC, UUID and cycle. The new PWA must read the same order.
  PERFORM public.save_trade_with_strategies(queued_trade,NULL,jsonb_build_object(
    'account_id',original_account,'cycle_id',original_cycle,'symbol_code','BTCUSD','direction','long',
    'final_net_pnl',-2.50,'initial_risk_amount',5
  ),ARRAY[]::uuid[]);
  journal:=public.my_tradego_journal('backtest')->'snapshot';
  IF jsonb_array_length(journal->'trades') IS DISTINCT FROM 2 OR NOT EXISTS(
    SELECT 1 FROM jsonb_array_elements(journal->'trades') t WHERE t->>'id'=queued_trade::text
      AND t->>'cycle_id'=original_cycle::text AND t->>'r_multiple'='-0.5000'
  ) THEN RAISE EXCEPTION 'Pre-upgrade queue did not sync into the original account and cycle'; END IF;

  SELECT ending_capital INTO STRICT sealed_balance FROM public.archive_trading_cycle(original_cycle);
  SELECT * INTO STRICT next_cycle FROM public.create_trading_cycle(original_account,'carry',NULL,100);
  IF sealed_balance IS DISTINCT FROM 113.00::numeric OR next_cycle.initial_capital IS DISTINCT FROM sealed_balance
     OR next_cycle.backtest_trade_target IS DISTINCT FROM 100 THEN
    RAISE EXCEPTION 'Legacy archive or new cycle carry did not reconcile';
  END IF;

  PERFORM public.start_my_live_journal(200);
  IF jsonb_array_length(public.my_tradego_journal('live') #> '{snapshot,trades}') IS DISTINCT FROM 0
     OR jsonb_array_length(public.my_tradego_journal('backtest') #> '{snapshot,trades}') IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Opening the live journal changed the previous backtest data';
  END IF;
END
$$;
ROLLBACK;

SELECT 'PASS: existing rows and image links retained, old queued trade synced, legacy balance carried, live journal isolated' AS result;
