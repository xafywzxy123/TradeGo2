DO $$
DECLARE
    fixture uuid := gen_random_uuid();
    account_key uuid;
    cycle_key uuid;
    withdrawal_key uuid;
    deleted_key uuid;
    archived public.trading_cycles;
BEGIN
    BEGIN
        INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
        VALUES(fixture, fixture::text || '@example.invalid','{}','{}');
        SELECT id INTO STRICT account_key FROM public.accounts WHERE user_id=fixture AND is_default;
        PERFORM set_config('request.jwt.claim.sub',fixture::text,true);
        SET LOCAL ROLE authenticated;

        UPDATE public.accounts SET initial_capital=250 WHERE id=account_key AND version=1;
        IF NOT FOUND THEN RAISE EXCEPTION 'Default capital update failed'; END IF;
        SELECT id INTO STRICT cycle_key FROM public.create_trading_cycle(account_key,'reset',100);

        INSERT INTO public.cash_transactions(account_id,cycle_id,type,amount)
        VALUES(account_key,cycle_key,'deposit',25),(account_key,cycle_key,'adjustment',-1);
        INSERT INTO public.cash_transactions(account_id,cycle_id,type,amount)
        VALUES(account_key,cycle_key,'withdrawal',10) RETURNING id INTO withdrawal_key;
        INSERT INTO public.cash_transactions(account_id,cycle_id,type,amount)
        VALUES(account_key,cycle_key,'deposit',500) RETURNING id INTO deleted_key;
        UPDATE public.cash_transactions SET amount=15 WHERE id=withdrawal_key AND version=1;
        IF NOT FOUND THEN RAISE EXCEPTION 'Versioned withdrawal update failed'; END IF;
        UPDATE public.cash_transactions SET amount=50 WHERE id=withdrawal_key AND version=1;
        IF FOUND THEN RAISE EXCEPTION 'Stale update matched'; END IF;
        UPDATE public.cash_transactions SET deleted_at=now() WHERE id=deleted_key AND version=1;
        IF NOT FOUND THEN RAISE EXCEPTION 'Soft deletion failed'; END IF;

        SELECT * INTO STRICT archived FROM public.archive_trading_cycle(cycle_key);
        IF archived.ending_capital IS DISTINCT FROM 109 THEN
            RAISE EXCEPTION 'Incorrect archived ending capital';
        END IF;

        BEGIN
            UPDATE public.cash_transactions SET amount=20 WHERE id=withdrawal_key;
            RAISE EXCEPTION 'Archived cash transaction was editable';
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM <> '已封存周期的资金流水不能新增、修改或删除' THEN RAISE; END IF;
        END;
        RAISE SQLSTATE 'TG006';
    EXCEPTION WHEN SQLSTATE 'TG006' THEN NULL;
    END;
    IF EXISTS(SELECT 1 FROM auth.users WHERE id=fixture)
       OR EXISTS(SELECT 1 FROM public.cash_transactions WHERE user_id=fixture)
       OR EXISTS(SELECT 1 FROM public.trading_cycles WHERE user_id=fixture)
    THEN RAISE EXCEPTION 'Cash fixture rollback failed'; END IF;
END $$;
SELECT 'PASS: cash flows, optimistic locking, archive balance and fixture rollback' AS result;
