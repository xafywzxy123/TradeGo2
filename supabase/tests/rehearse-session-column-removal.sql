-- CI-only rehearsal, never a migration. All changes are rolled back.
\if :{?isolated_replay}
\else
  DO $$ BEGIN RAISE EXCEPTION 'This rehearsal requires the isolated CI flag'; END $$;
\endif
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM auth.users) OR EXISTS(SELECT 1 FROM public.accounts) OR EXISTS(SELECT 1 FROM public.trades) OR EXISTS(SELECT 1 FROM public.user_settings) THEN RAISE EXCEPTION 'Refuse rehearsal on nonempty database'; END IF;
END $$;
ALTER TABLE public.user_settings DROP COLUMN sessions RESTRICT;
DO $$
DECLARE u uuid:=gen_random_uuid();
BEGIN
 INSERT INTO auth.users(id,email,raw_app_meta_data,raw_user_meta_data) VALUES(u,u::text||'@example.invalid','{}','{}');
 IF NOT EXISTS(SELECT 1 FROM public.user_settings WHERE user_id=u) OR NOT EXISTS(SELECT 1 FROM public.accounts WHERE user_id=u AND is_default) OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=u) THEN RAISE EXCEPTION 'Registration initialization failed after session field removal'; END IF;
 PERFORM set_config('request.jwt.claim.sub',u::text,true);
 SET LOCAL ROLE authenticated;
 IF NOT EXISTS(SELECT 1 FROM public.user_settings WHERE user_id=u) THEN RAISE EXCEPTION 'Owner settings read failed'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='user_settings' AND column_name='sessions') OR EXISTS(SELECT 1 FROM auth.users) THEN RAISE EXCEPTION 'Rehearsal rollback failed'; END IF;
END $$;
SELECT 'PASS: isolated legacy session removal and rollback rehearsal' AS result;
