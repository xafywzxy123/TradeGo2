DO $$
DECLARE u uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); a uuid; c uuid; t uuid:=gen_random_uuid(); h uuid:=gen_random_uuid(); h2 uuid:=gen_random_uuid(); v int;
BEGIN
 BEGIN
 INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES(u,u::text||'@example.invalid','{}','{}'),(o,o::text||'@example.invalid','{}','{}');
 SELECT id INTO STRICT a FROM public.accounts WHERE user_id=u AND is_default;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 SET LOCAL ROLE authenticated;
 SELECT id INTO STRICT c FROM public.create_trading_cycle(a,'reset',100);
 PERFORM public.save_trade_with_strategies(t,NULL,jsonb_build_object('account_id',a,'cycle_id',c,'symbol_code','XAUUSD','direction','long','final_net_pnl',20,'initial_risk_amount',10,'initial_stop_price',2500,'final_stop_price',2510),ARRAY[]::uuid[]);
 INSERT INTO public.trade_stop_history(id,trade_id,moved_at,stop_price,note) VALUES(h,t,'2026-12-01T01:00:00Z',2505,'first'),(h2,t,'2026-12-01T02:00:00Z',2510,'second');
 UPDATE public.trade_stop_history SET stop_price=2506,note='corrected' WHERE id=h AND version=1;
 IF NOT EXISTS(SELECT 1 FROM public.trade_stop_history WHERE id=h AND stop_price=2506 AND version=2) THEN RAISE EXCEPTION 'edit failed'; END IF;
 DELETE FROM public.trade_stop_history WHERE id=h2 AND version=1;
 IF EXISTS(SELECT 1 FROM public.trade_stop_history WHERE id=h2) THEN RAISE EXCEPTION 'delete failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.trades WHERE id=t AND initial_stop_price=2500 AND final_stop_price=2510 AND initial_risk_amount=10 AND r_multiple=2) THEN RAISE EXCEPTION 'history changed risk or final stop'; END IF;
 SELECT version INTO STRICT v FROM public.trades WHERE id=t;
 PERFORM public.save_trade_with_strategies(t,v,jsonb_build_object('final_stop_price',2520),ARRAY[]::uuid[]);
 IF NOT EXISTS(SELECT 1 FROM public.trades WHERE id=t AND initial_stop_price=2500 AND initial_risk_amount=10 AND r_multiple=2 AND final_stop_price=2520) THEN RAISE EXCEPTION 'final stop changed initial risk'; END IF;
 BEGIN INSERT INTO public.trade_stop_history(trade_id,stop_price) VALUES(t,'NaN'); RAISE SQLSTATE 'TG099'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO public.trade_stop_history(trade_id,stop_price,moved_at) VALUES(t,2500,'infinity'); RAISE SQLSTATE 'TG099'; EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',o::text,true);
 IF EXISTS(SELECT 1 FROM public.trade_stop_history WHERE id=h) THEN RAISE EXCEPTION 'cross user read'; END IF;
 UPDATE public.trade_stop_history SET note='intrusion' WHERE id=h;
 IF FOUND THEN RAISE EXCEPTION 'cross user update'; END IF;
 BEGIN INSERT INTO public.trade_stop_history(trade_id,stop_price) VALUES(t,2500); RAISE SQLSTATE 'TG099'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'交易不存在或无权访问' THEN RAISE; END IF; END;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 UPDATE public.trades SET deleted_at=now() WHERE id=t;
 BEGIN UPDATE public.trade_stop_history SET note='forbidden' WHERE id=h; RAISE SQLSTATE 'TG099'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'回收站交易不能修改止损历史' THEN RAISE; END IF; END;
 UPDATE public.trades SET deleted_at=NULL WHERE id=t;
 PERFORM public.archive_trading_cycle(c);
 BEGIN DELETE FROM public.trade_stop_history WHERE id=h; RAISE SQLSTATE 'TG099'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'已封存周期不能修改止损历史' THEN RAISE; END IF; END;
 IF NOT EXISTS(SELECT 1 FROM public.trade_stop_history WHERE id=h AND note='corrected') THEN RAISE EXCEPTION 'history lost'; END IF;
 RAISE SQLSTATE 'TG016';
 EXCEPTION WHEN SQLSTATE 'TG016' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM auth.users WHERE id IN(u,o)) OR EXISTS(SELECT 1 FROM public.trade_stop_history WHERE id IN(h,h2)) THEN RAISE EXCEPTION 'rollback failed'; END IF;
END $$;
SELECT 'PASS: stop history CRUD, finite values, risk independence, isolation, recycle/archive and rollback' AS result;
