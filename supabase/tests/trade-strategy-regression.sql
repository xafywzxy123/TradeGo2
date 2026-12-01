DO $$
DECLARE
 u uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); a uuid; c uuid;
 s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid(); s3 uuid:=gen_random_uuid(); os uuid:=gen_random_uuid();
 t uuid:=gen_random_uuid(); bad uuid:=gen_random_uuid(); legacy uuid:=gen_random_uuid(); v int; oldv int; payload jsonb; res jsonb;
BEGIN
 BEGIN
  INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
  SELECT x,x::text||'@example.invalid','{}'::jsonb,'{}'::jsonb FROM unnest(ARRAY[u,o]) x;
  SELECT id INTO STRICT a FROM public.accounts WHERE user_id=u AND is_default;
  PERFORM set_config('request.jwt.claim.sub',o::text,true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.strategies(id,name) VALUES(os,'Regression other');
  PERFORM set_config('request.jwt.claim.sub',u::text,true);
  SELECT id INTO STRICT c FROM public.create_trading_cycle(a,'reset',100);
  INSERT INTO public.strategies(id,name) VALUES(s1,'Regression one'),(s2,'Regression two'),(s3,'Regression three');
  payload:=jsonb_build_object('account_id',a,'cycle_id',c,'symbol_code','XAUUSD','direction','long','final_net_pnl',5);
  res:=public.save_trade_with_strategies(t,NULL,payload,ARRAY[s1,s2]);
  SELECT version INTO STRICT v FROM public.trades WHERE id=t;
  IF (res->>'version')::int IS DISTINCT FROM v OR (SELECT count(*) FROM public.trade_strategies WHERE trade_id=t)<>2 OR EXISTS(SELECT 1 FROM public.trades WHERE id=t AND strategy_id IS NOT NULL) THEN RAISE EXCEPTION 'Multi-strategy atomic creation failed'; END IF;
  BEGIN
   PERFORM public.save_trade_with_strategies(bad,NULL,payload,ARRAY[s1,os]);
   RAISE SQLSTATE 'TG900' USING MESSAGE='Cross-user strategy accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'策略不存在、已停用或已删除' THEN RAISE; END IF; END;
  IF EXISTS(SELECT 1 FROM public.trades WHERE id=bad) OR EXISTS(SELECT 1 FROM public.trade_strategies WHERE trade_id=bad) THEN RAISE EXCEPTION 'Failed create was not atomic'; END IF;
  UPDATE public.strategies SET is_active=false WHERE id=s2;
  res:=public.save_trade_with_strategies(t,v,jsonb_build_object('review_notes','retain inactive'),ARRAY[s1,s2]);
  oldv:=v; SELECT version INTO STRICT v FROM public.trades WHERE id=t;
  IF (SELECT count(*) FROM public.trade_strategies WHERE trade_id=t)<>2 OR v<=oldv OR (res->>'version')::int IS DISTINCT FROM v THEN RAISE EXCEPTION 'Inactive historical retention failed'; END IF;
  BEGIN
   PERFORM public.save_trade_with_strategies(t,oldv,jsonb_build_object('final_net_pnl',99),ARRAY[s1]);
   RAISE SQLSTATE 'TG900' USING MESSAGE='Stale version accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'交易已在其他设备更新，请刷新后重试' THEN RAISE; END IF; END;
  BEGIN
   PERFORM public.save_trade_with_strategies(t,v,jsonb_build_object('final_net_pnl',99),ARRAY[s1,os]);
   RAISE SQLSTATE 'TG900' USING MESSAGE='Cross-user edit accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'策略不存在、已停用或已删除' THEN RAISE; END IF; END;
  IF (SELECT final_net_pnl FROM public.trades WHERE id=t)<>5 OR (SELECT version FROM public.trades WHERE id=t)<>v OR (SELECT count(*) FROM public.trade_strategies WHERE trade_id=t)<>2 THEN RAISE EXCEPTION 'Failed edit not atomic'; END IF;
  res:=public.save_trade_with_strategies(t,v,'{}'::jsonb,ARRAY[s1]);
  SELECT version INTO STRICT v FROM public.trades WHERE id=t;
  BEGIN
   PERFORM public.save_trade_with_strategies(t,v,'{}'::jsonb,ARRAY[s1,s2]);
   RAISE SQLSTATE 'TG900' USING MESSAGE='Inactive new link accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'策略不存在、已停用或已删除' THEN RAISE; END IF; END;
  res:=public.save_trade_with_strategies(t,v,'{}'::jsonb,ARRAY[]::uuid[]);
  IF EXISTS(SELECT 1 FROM public.trade_strategies WHERE trade_id=t) THEN RAISE EXCEPTION 'Unclassify failed'; END IF;
  SELECT version INTO STRICT v FROM public.trades WHERE id=t;
  res:=public.save_trade_with_strategies(t,v,'{}'::jsonb,ARRAY[s1,s3]);
  UPDATE public.trades SET deleted_at=now() WHERE id=t;
  BEGIN
   DELETE FROM public.trade_strategies WHERE trade_id=t AND strategy_id=s1;
   RAISE SQLSTATE 'TG900' USING MESSAGE='Recycle protection failed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'回收站交易不能修改策略' THEN RAISE; END IF; END;
  UPDATE public.trades SET deleted_at=NULL WHERE id=t;
  IF (SELECT count(*) FROM public.trade_strategies WHERE trade_id=t)<>2 THEN RAISE EXCEPTION 'Restore lost links'; END IF;
  INSERT INTO public.trades(id,account_id,cycle_id,symbol_code,direction,final_net_pnl,strategy_id) VALUES(legacy,a,c,'XAUUSD','long',1,s1);
  IF NOT EXISTS(SELECT 1 FROM public.trade_strategies WHERE trade_id=legacy AND strategy_id=s1) THEN RAISE EXCEPTION 'Legacy bridge failed'; END IF;
  SELECT version INTO STRICT v FROM public.trades WHERE id=legacy;
  PERFORM public.save_trade_with_strategies(legacy,v,'{}'::jsonb,ARRAY[s1,s3]);
  BEGIN
   UPDATE public.trades SET strategy_id=s3 WHERE id=legacy;
   RAISE SQLSTATE 'TG900' USING MESSAGE='Legacy overwrite accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'新版策略关联已变更，请刷新并使用新版客户端' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claim.sub',o::text,true);
  IF EXISTS(SELECT 1 FROM public.trade_strategies WHERE trade_id=t) OR EXISTS(SELECT 1 FROM public.strategies WHERE id=s1) THEN RAISE EXCEPTION 'RLS leak'; END IF;
  DELETE FROM public.trade_strategies WHERE trade_id=t;
  IF FOUND THEN RAISE EXCEPTION 'RLS delete leak'; END IF;
  PERFORM set_config('request.jwt.claim.sub',u::text,true);
  PERFORM public.archive_trading_cycle(c);
  BEGIN
   DELETE FROM public.trade_strategies WHERE trade_id=t AND strategy_id=s1;
   RAISE SQLSTATE 'TG900' USING MESSAGE='Archived link modified';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'非活跃周期不能修改交易策略' THEN RAISE; END IF; END;
  IF (SELECT ending_capital FROM public.trading_cycles WHERE id=c)<>106 THEN RAISE EXCEPTION 'Archive balance incorrect'; END IF;
  RAISE SQLSTATE 'TG011';
 EXCEPTION WHEN SQLSTATE 'TG011' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM auth.users WHERE id IN(u,o)) OR EXISTS(SELECT 1 FROM public.trades WHERE id IN(t,bad,legacy)) OR EXISTS(SELECT 1 FROM public.trade_strategies WHERE trade_id IN(t,bad,legacy)) OR EXISTS(SELECT 1 FROM public.strategies WHERE id IN(s1,s2,s3,os)) THEN RAISE EXCEPTION 'Fixture rollback failed'; END IF;
END $$;
SELECT 'PASS: atomic multi-strategy create/edit, inactive retention, stale version, RLS, recycle/restore, legacy bridge, archive and rollback' AS result;
