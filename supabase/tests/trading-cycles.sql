DO $$
DECLARE
    fixture_user uuid := gen_random_uuid();
    account_key uuid;
    cycle_key uuid;
    archived public.trading_cycles;
    carried public.trading_cycles;
BEGIN
    BEGIN
        INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
        VALUES (fixture_user,fixture_user::text || '@example.invalid','{}','{}');
        SELECT id INTO STRICT account_key FROM public.accounts WHERE user_id=fixture_user AND is_default;
        PERFORM set_config('request.jwt.claim.sub',fixture_user::text,true);
        SET LOCAL ROLE authenticated;
        SELECT id INTO STRICT cycle_key FROM public.create_trading_cycle(account_key,'reset',10);
        INSERT INTO public.trades(account_id,cycle_id,symbol_code,direction,final_net_pnl)
        SELECT account_key,cycle_key,'XAUUSD','long',-1 FROM generate_series(1,51);
        IF (SELECT status FROM public.trading_cycles WHERE id=cycle_key) IS DISTINCT FROM 'active' THEN
            RAISE EXCEPTION 'Cycle was automatically archived';
        END IF;
        INSERT INTO public.cash_transactions(account_id,cycle_id,type,amount)
        VALUES (account_key,cycle_key,'deposit',1);
        SELECT * INTO STRICT archived FROM public.archive_trading_cycle(cycle_key);
        IF archived.status IS DISTINCT FROM 'archived' OR archived.ending_capital IS DISTINCT FROM -40 THEN
            RAISE EXCEPTION 'Negative ending capital was not archived correctly';
        END IF;
        BEGIN
            PERFORM public.create_trading_cycle(account_key,'carry');
            RAISE EXCEPTION 'Negative ending capital was carried';
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM <> '上一周期结束资金为负数，请手动设置新周期初始资金' THEN
                RAISE;
            END IF;
        END;
        SELECT id INTO STRICT cycle_key FROM public.create_trading_cycle(account_key,'reset',0);
        PERFORM public.archive_trading_cycle(cycle_key);
        SELECT * INTO STRICT carried FROM public.create_trading_cycle(account_key,'carry');
        IF carried.initial_capital IS DISTINCT FROM 0 OR carried.previous_cycle_id IS DISTINCT FROM cycle_key THEN
            RAISE EXCEPTION 'Zero ending capital was not carried correctly';
        END IF;
        RAISE SQLSTATE 'TG003';
    EXCEPTION WHEN SQLSTATE 'TG003' THEN NULL;
    END;
    IF EXISTS (SELECT 1 FROM auth.users WHERE id=fixture_user)
       OR EXISTS (SELECT 1 FROM public.trading_cycles WHERE user_id=fixture_user)
       OR EXISTS (SELECT 1 FROM public.trades WHERE user_id=fixture_user)
       OR EXISTS (SELECT 1 FROM public.cash_transactions WHERE user_id=fixture_user)
    THEN
        RAISE EXCEPTION 'Cycle fixture rollback failed';
    END IF;
END $$;
SELECT 'PASS: unlimited cycles, negative archive, zero carry and fixture rollback' AS result;
