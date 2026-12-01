DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  account_key uuid;
  cycle_key uuid;
  trade_key uuid;
  path text;
BEGIN
  BEGIN
    INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data)
    SELECT u,u::text||'@example.invalid','{}'::jsonb,'{}'::jsonb FROM unnest(ARRAY[owner_id,other_id]) u;
    SELECT id INTO STRICT account_key FROM public.accounts WHERE user_id=owner_id AND is_default;
    PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
    SET LOCAL ROLE authenticated;
    SELECT id INTO STRICT cycle_key FROM public.create_trading_cycle(account_key,'reset',100);
    INSERT INTO public.trades(account_id,cycle_id,symbol_code,direction,final_net_pnl)
    VALUES(account_key,cycle_key,'XAUUSD','long',1) RETURNING id INTO trade_key;
    path := owner_id::text || '/' || trade_key::text || '/entry/' || gen_random_uuid()::text || '.png';
    INSERT INTO public.trade_images(trade_id,storage_path,file_name,size_bytes)
    VALUES(trade_key,path,'entry.png',68);
    IF NOT EXISTS (SELECT 1 FROM public.trade_images WHERE storage_path=path AND trade_id=trade_key) THEN
      RAISE EXCEPTION 'Owner cannot see screenshot metadata';
    END IF;
    PERFORM set_config('request.jwt.claim.sub',other_id::text,true);
    IF EXISTS (SELECT 1 FROM public.trade_images WHERE storage_path=path) THEN
      RAISE EXCEPTION 'Screenshot metadata visible to another account';
    END IF;
    RAISE SQLSTATE 'TG008';
  EXCEPTION WHEN SQLSTATE 'TG008' THEN NULL;
  END;
  IF EXISTS(SELECT 1 FROM auth.users WHERE id IN (owner_id,other_id))
     OR EXISTS(SELECT 1 FROM public.trade_images WHERE storage_path=path) THEN
    RAISE EXCEPTION 'Fixture rollback failed';
  END IF;
END $$;
SELECT 'PASS: classified screenshot metadata, isolation and rollback' AS result;
