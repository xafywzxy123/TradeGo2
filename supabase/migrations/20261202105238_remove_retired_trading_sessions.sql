SET LOCAL lock_timeout='5s';
LOCK TABLE public.user_settings IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.user_settings WHERE sessions IS DISTINCT FROM '[{"end":"15:00","name":"亚洲盘","start":"08:00"},{"end":"20:00","name":"欧洲盘","start":"15:00"},{"end":"04:00","name":"美盘","start":"20:00"}]'::jsonb) THEN RAISE EXCEPTION 'Refuse removal of customized legacy session settings'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','tradego_private') AND p.prosrc ~* '\m(sessions)\M') THEN RAISE EXCEPTION 'Legacy session function dependency remains'; END IF;
END $$;
ALTER TABLE public.user_settings DROP COLUMN sessions RESTRICT;
NOTIFY pgrst,'reload schema';
