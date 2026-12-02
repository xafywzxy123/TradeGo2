DO $$
DECLARE u uuid:=gen_random_uuid(); a uuid; c uuid; t uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); v int; p jsonb;
BEGIN
 BEGIN
 INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES(u,u::text||'@example.invalid','{}','{}');
 SELECT id INTO STRICT a FROM public.accounts WHERE user_id=u AND is_default;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 SET LOCAL ROLE authenticated;
 SELECT id INTO STRICT c FROM public.create_trading_cycle(a,'reset',100);
 p:=jsonb_build_object('account_id',a,'cycle_id',c,'symbol_code','XAUUSD','direction','long','final_net_pnl',10,'initial_risk_amount',5,'final_stop_price',2500,'initial_risk_pct',5,'planned_rr',2,'timeframe','M15','entry_reason','Entry','exit_reason','Exit','trade_plan','Plan','emotion_before','Calm','emotion_after','Neutral','followed_plan',true,'violated_discipline',false,'early_exit',null,'impulsive',false,'chased',true,'broke_stop_rule',null,'emotion_affected',false,'review_status','reviewed','review_notes','Note');
 PERFORM public.save_trade_with_strategies(t,NULL,p,ARRAY[]::uuid[]);
 IF NOT EXISTS (SELECT 1 FROM public.trades WHERE id=t AND review_status='reviewed' AND followed_plan=true AND violated_discipline=false AND early_exit IS NULL AND impulsive=false AND chased=true AND broke_stop_rule IS NULL AND emotion_affected=false AND entry_reason='Entry' AND exit_reason='Exit' AND trade_plan='Plan' AND emotion_before='Calm' AND emotion_after='Neutral' AND review_notes='Note' AND final_stop_price=2500 AND initial_risk_pct=5 AND planned_rr=2 AND timeframe='M15' AND r_multiple=2) THEN RAISE EXCEPTION 'Review field creation failed'; END IF;
 SELECT version INTO STRICT v FROM public.trades WHERE id=t;
 PERFORM public.save_trade_with_strategies(t,v,jsonb_build_object('review_notes','Old client edit'),ARRAY[]::uuid[]);
 IF NOT EXISTS(SELECT 1 FROM public.trades WHERE id=t AND review_status='reviewed' AND followed_plan=true AND entry_reason='Entry') THEN RAISE EXCEPTION 'Old client lost review data'; END IF;
 SELECT version INTO STRICT v FROM public.trades WHERE id=t;
 PERFORM public.save_trade_with_strategies(t,v,ARRAY[]::uuid[],ARRAY[]::uuid[],jsonb_build_object('review_status',null,'followed_plan',null,'violated_discipline',true,'entry_reason',null));
 IF NOT EXISTS(SELECT 1 FROM public.trades WHERE id=t AND review_status IS NULL AND followed_plan IS NULL AND violated_discipline=true AND entry_reason IS NULL AND chased=true) THEN RAISE EXCEPTION 'Review edit/clear failed'; END IF;
 PERFORM public.save_trade_with_strategies(t2,NULL,ARRAY[]::uuid[],ARRAY[]::uuid[],p-'review_status'-'followed_plan'-'entry_reason');
 IF NOT EXISTS(SELECT 1 FROM public.trades WHERE id=t2 AND review_status IS NULL AND followed_plan IS NULL AND entry_reason IS NULL AND exit_reason='Exit') THEN RAISE EXCEPTION 'Optional review or second RPC failed'; END IF;
 SELECT version INTO STRICT v FROM public.trades WHERE id=t;
 BEGIN
 PERFORM public.save_trade_with_strategies(t,v,jsonb_build_object('review_status','invalid'),ARRAY[]::uuid[]);
 RAISE SQLSTATE 'TG099';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 RAISE SQLSTATE 'TG015';
 EXCEPTION WHEN SQLSTATE 'TG015' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM auth.users WHERE id=u) OR EXISTS(SELECT 1 FROM public.trades WHERE id IN(t,t2)) THEN RAISE EXCEPTION 'Fixture rollback failed'; END IF;
END $$;
SELECT 'PASS: optional review, true/false/null, both RPCs, legacy edit preservation, validation and rollback' AS result;
