DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  owner_session uuid := gen_random_uuid();
  outsider_session uuid := gen_random_uuid();
  backtest_account uuid;
  live_account uuid;
  live_cycle uuid;
  current_cycle uuid;
  next_cycle uuid;
  first_trade uuid := gen_random_uuid();
  result jsonb;
BEGIN
  INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
    VALUES (owner_id,owner_id::text||'@example.invalid','{}','{}'),
           (outsider,outsider::text||'@example.invalid','{}','{}');
  INSERT INTO auth.sessions(id,user_id,created_at,updated_at,not_after)
    VALUES (owner_session,owner_id,now(),now(),now()+interval '1 hour'),
           (outsider_session,outsider,now(),now(),now()+interval '1 hour');
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'session_id',owner_session,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;

  SELECT id INTO STRICT backtest_account FROM public.accounts WHERE user_id=owner_id AND is_default;
  IF public.my_tradego_journal('live') IS NOT NULL THEN RAISE EXCEPTION 'Unexpected live journal'; END IF;
  live_account:=public.start_my_live_journal(500);
  IF live_account=backtest_account OR live_account IS DISTINCT FROM public.start_my_live_journal(900) THEN
    RAISE EXCEPTION 'Live creation is not isolated and idempotent';
  END IF;
  SELECT id INTO STRICT live_cycle FROM public.trading_cycles
    WHERE account_id=live_account AND status='active' AND initial_capital=500 AND backtest_trade_target IS NULL;
  SELECT id INTO STRICT current_cycle FROM public.create_trading_cycle(backtest_account,'reset',100,100);
  BEGIN
    PERFORM public.archive_trading_cycle(current_cycle);
    RAISE SQLSTATE 'TG999' USING MESSAGE='Archived an incomplete backtest';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;

  INSERT INTO public.trades(id,account_id,cycle_id,symbol_code,direction,final_net_pnl,closed_at)
    SELECT CASE WHEN n=1 THEN first_trade ELSE gen_random_uuid() END,
           backtest_account,current_cycle,'XAUUSD','long',1,now()+n*interval '1 minute'
    FROM pg_catalog.generate_series(1,100) AS n;
  BEGIN
    INSERT INTO public.trades(account_id,cycle_id,symbol_code,direction,final_net_pnl)
      VALUES(backtest_account,current_cycle,'XAUUSD','long',1);
    RAISE EXCEPTION 'Accepted trade 101';
  EXCEPTION WHEN SQLSTATE 'TG101' THEN NULL;
  END;
  UPDATE public.trades SET review_notes='Correction at capacity' WHERE id=first_trade;
  IF NOT FOUND THEN RAISE EXCEPTION 'Correction at capacity failed'; END IF;
  IF (SELECT status FROM public.trading_cycles WHERE id=current_cycle)<>'active' THEN RAISE EXCEPTION 'Unexpected auto archive'; END IF;
  PERFORM public.archive_trading_cycle(current_cycle);
  SELECT id INTO STRICT next_cycle FROM public.create_trading_cycle(backtest_account,'carry',NULL,100);
  IF (SELECT initial_capital FROM public.trading_cycles WHERE id=next_cycle) IS DISTINCT FROM 200::numeric THEN
    RAISE EXCEPTION 'Backtest carry is incorrect';
  END IF;
  INSERT INTO public.trades(account_id,cycle_id,symbol_code,direction,final_net_pnl,closed_at)
    SELECT live_account,live_cycle,'BTCUSD','short',2,now()+n*interval '1 minute'
    FROM pg_catalog.generate_series(1,101) AS n;
  BEGIN
    PERFORM public.archive_trading_cycle(live_cycle);
    RAISE SQLSTATE 'TG998' USING MESSAGE='Archived the live journal';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  result:=public.my_tradego_journal('backtest')->'snapshot';
  IF result->'account'->>'id' IS DISTINCT FROM backtest_account::text
     OR jsonb_array_length(result->'trades') IS DISTINCT FROM 100
     OR jsonb_array_length(result->'cycles') IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Incorrect backtest snapshot';
  END IF;
  result:=public.my_tradego_journal('live')->'snapshot';
  IF result->'account'->>'id' IS DISTINCT FROM live_account::text
     OR jsonb_array_length(result->'trades') IS DISTINCT FROM 101
     OR result #>> '{trades,0,final_net_pnl}' IS DISTINCT FROM '2.00' THEN
    RAISE EXCEPTION 'Incorrect live snapshot';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'session_id',outsider_session,'role','authenticated')::text,true);
  IF public.my_tradego_journal('live') IS NOT NULL
     OR jsonb_array_length(public.my_tradego_journal('backtest') #> '{snapshot,trades}') IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Foreign journal leaked';
  END IF;
  RAISE SQLSTATE 'TG010';
EXCEPTION WHEN SQLSTATE 'TG010' THEN NULL;
END
$$;
SELECT 'PASS: account isolation, 100-trade cap, manual seal, carry, unlimited live and snapshot precision' AS result;
