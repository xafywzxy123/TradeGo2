-- Post-migration fixture, rolled back even in the hosted database.
DO $$
DECLARE u uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
BEGIN
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='user_settings' AND column_name='sessions') THEN RAISE EXCEPTION 'Retired sessions column remains'; END IF;
 BEGIN
 INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES(u,u::text||'@example.invalid','{}','{}'),(o,o::text||'@example.invalid','{}','{}');
 IF NOT EXISTS(SELECT 1 FROM public.user_settings WHERE user_id=u) OR NOT EXISTS(SELECT 1 FROM public.accounts WHERE user_id=u AND is_default) OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=u) THEN RAISE EXCEPTION 'Registration initialization failed'; END IF;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 SET LOCAL ROLE authenticated;
 IF NOT EXISTS(SELECT 1 FROM public.user_settings WHERE user_id=u) OR EXISTS(SELECT 1 FROM public.user_settings WHERE user_id=o) THEN RAISE EXCEPTION 'Settings isolation failed'; END IF;
 RAISE SQLSTATE 'TG024';
 EXCEPTION WHEN SQLSTATE 'TG024' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM auth.users WHERE id IN(u,o)) OR EXISTS(SELECT 1 FROM public.user_settings WHERE user_id IN(u,o)) THEN RAISE EXCEPTION 'Fixture rollback failed'; END IF;
END $$;
SELECT 'PASS: retired sessions removed, registration and settings RLS, fixture rollback' AS result;
