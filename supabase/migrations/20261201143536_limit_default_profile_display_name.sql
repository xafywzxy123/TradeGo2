CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    INSERT INTO public.profiles (
            id,display_name
                ) VALUES (
                        new.id,
                                left(split_part(coalesce(new.email,''),'@',1),50)
                                    );

                                        INSERT INTO public.user_settings (user_id)
                                            VALUES (new.id);

                                                INSERT INTO public.accounts (
                                                        user_id,name,is_default
                                                            ) VALUES (
                                                                    new.id,'主账户',true
                                                                        );

                                                                            INSERT INTO public.symbols (
                                                                                    user_id,code,name,contract_multiplier,
                                                                                            quantity_unit,price_decimals,sort_order
                                                                                                ) VALUES
                                                                                                        (new.id,'XAUUSD','黄金',100,'手',2,1),
                                                                                                                (new.id,'BTCUSD','比特币',1,'BTC',2,2),
                                                                                                                        (new.id,'ETHUSD','以太坊',1,'ETH',2,3);

                                                                                                                            PERFORM tradego_private.initialize_mistake_tags(
                                                                                                                                    new.id
                                                                                                                                        );

                                                                                                                                            RETURN new;
                                                                                                                                            END;
                                                                                                                                            $function$;

DO $$
DECLARE
    fixture_user uuid := gen_random_uuid();
BEGIN
    BEGIN
        INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
        VALUES (fixture_user, repeat('a',60)||'@example.invalid','{}','{}');
        IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=fixture_user AND display_name=repeat('a',50))
           OR (SELECT count(*) FROM public.mistake_tags WHERE user_id=fixture_user) <> 20
        THEN
            RAISE EXCEPTION 'Long email registration failed';
        END IF;
        RAISE SQLSTATE 'TG005';
    EXCEPTION WHEN SQLSTATE 'TG005' THEN NULL;
    END;
    IF EXISTS (SELECT 1 FROM auth.users WHERE id=fixture_user) THEN
        RAISE EXCEPTION 'Registration fixture rollback failed';
    END IF;
END $$;
