DO $$
DECLARE
    owner_id uuid := gen_random_uuid();
    other_id uuid := gen_random_uuid();
    account_key uuid;
    cycle_key uuid;
    strategy_key uuid;
    trade_key uuid;
    tag_key uuid;
BEGIN
    BEGIN
        INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
        SELECT u,u::text || '@example.invalid','{}'::jsonb,'{}'::jsonb FROM unnest(ARRAY[owner_id,other_id]) u;
        SELECT id INTO STRICT account_key FROM public.accounts WHERE user_id=owner_id AND is_default;
        PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
        SET LOCAL ROLE authenticated;

        INSERT INTO public.strategies(name,description)
        VALUES('突破回踩','测试策略') RETURNING id INTO strategy_key;
        INSERT INTO public.mistake_tags(name,category,is_active)
        VALUES('提早入场','自定义',true) RETURNING id INTO tag_key;
        SELECT id INTO STRICT cycle_key FROM public.create_trading_cycle(account_key,'reset',100);
        trade_key:=gen_random_uuid();
        PERFORM public.save_trade_with_strategies(trade_key,NULL,jsonb_build_object('account_id',account_key,'cycle_id',cycle_key,'symbol_code','XAUUSD','direction','long','final_net_pnl',5),ARRAY[strategy_key]);
        INSERT INTO public.trade_mistake_tags(trade_id,tag_id) VALUES(trade_key,tag_key);

        UPDATE public.strategies SET deleted_at=now() WHERE id=strategy_key AND version=1;
        IF NOT FOUND THEN RAISE EXCEPTION 'Strategy archive failed'; END IF;
        UPDATE public.mistake_tags SET is_active=false WHERE id=tag_key AND version=1;
        IF NOT FOUND THEN RAISE EXCEPTION 'Tag deactivation failed'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.trade_strategies WHERE trade_id=trade_key AND strategy_id=strategy_key)
           OR NOT EXISTS (SELECT 1 FROM public.trade_mistake_tags WHERE trade_id=trade_key AND tag_id=tag_key)
        THEN RAISE EXCEPTION 'Historical associations were lost'; END IF;

        PERFORM set_config('request.jwt.claim.sub',other_id::text,true);
        IF EXISTS(SELECT 1 FROM public.strategies WHERE id=strategy_key)
           OR EXISTS(SELECT 1 FROM public.mistake_tags WHERE id=tag_key)
        THEN RAISE EXCEPTION 'Other account can see review settings'; END IF;
        RAISE SQLSTATE 'TG007';
    EXCEPTION WHEN SQLSTATE 'TG007' THEN NULL;
    END;
    IF EXISTS(SELECT 1 FROM auth.users WHERE id IN (owner_id,other_id))
       OR EXISTS(SELECT 1 FROM public.strategies WHERE id=strategy_key)
       OR EXISTS(SELECT 1 FROM public.mistake_tags WHERE id=tag_key)
    THEN RAISE EXCEPTION 'Review fixtures remain'; END IF;
END $$;
SELECT 'PASS: strategy archive, tag deactivation, association retention, isolation and rollback' AS result;
