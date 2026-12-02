DO $$
DECLARE u uuid:=gen_random_uuid(); a uuid; c uuid; t uuid:=gen_random_uuid(); v integer;
BEGIN
 BEGIN
  IF has_table_privilege('authenticated','public.trades','DELETE') THEN RAISE EXCEPTION 'DELETE remains'; END IF;
  INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES(u,u::text||'@example.invalid','{}','{}');
  SELECT id INTO STRICT a FROM public.accounts WHERE user_id=u AND is_default;
  PERFORM set_config('request.jwt.claim.sub',u::text,true);
  SET LOCAL ROLE authenticated;
  SELECT id INTO STRICT c FROM public.create_trading_cycle(a,'reset',100);
  PERFORM public.save_trade_with_strategies(t,NULL,jsonb_build_object('account_id',a,'cycle_id',c,'symbol_code','XAUUSD','direction','long','final_net_pnl',5),ARRAY[]::uuid[]);
  SELECT version INTO STRICT v FROM public.trades WHERE id=t;
  BEGIN DELETE FROM public.trades WHERE id=t; RAISE SQLSTATE 'TG900' USING MESSAGE='DELETE allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.trades SET deleted_at=now() WHERE id=t AND version=v;
  IF NOT FOUND THEN RAISE EXCEPTION 'soft delete failed'; END IF;
  UPDATE public.trades SET deleted_at=NULL WHERE id=t;
  IF NOT FOUND THEN RAISE EXCEPTION 'restore failed'; END IF;
  PERFORM public.archive_trading_cycle(c);
  IF (SELECT ending_capital FROM public.trading_cycles WHERE id=c) IS DISTINCT FROM 105::numeric THEN RAISE EXCEPTION 'archive failed'; END IF;
  RAISE SQLSTATE 'TG011';
 EXCEPTION WHEN SQLSTATE 'TG011' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM auth.users WHERE id=u) OR EXISTS(SELECT 1 FROM public.trades WHERE id=t) OR has_table_privilege('authenticated','public.trades','DELETE') THEN RAISE EXCEPTION 'rollback failed'; END IF;
END $$;
SELECT 'PASS: hard-delete denial, normal write, soft-delete, restore, archive and fixture rollback' AS result;
