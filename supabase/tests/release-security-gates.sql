-- Read-only release assertions; safe on the new project and isolated replay.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.oid,c.relname,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') LOOP
    IF NOT r.relrowsecurity THEN RAISE EXCEPTION 'RLS missing: %',r.relname; END IF;
    IF has_table_privilege('anon',r.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('anon',r.oid,'SELECT,INSERT,UPDATE,REFERENCES') THEN RAISE EXCEPTION 'Anonymous grant: %',r.relname; END IF;
    IF has_table_privilege('authenticated',r.oid,'TRUNCATE') THEN RAISE EXCEPTION 'Client TRUNCATE: %',r.relname; END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='v' AND (has_table_privilege('anon',c.oid,'SELECT') OR has_table_privilege('authenticated',c.oid,'SELECT')) AND NOT coalesce(c.reloptions @> ARRAY['security_invoker=true'],false)) THEN RAISE EXCEPTION 'Exposed definer view'; END IF;
  IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','tradego_private') AND p.prosecdef AND (has_function_privilege('anon',p.oid,'EXECUTE') OR (n.nspname='public' AND has_function_privilege('authenticated',p.oid,'EXECUTE')) OR NOT EXISTS(SELECT 1 FROM unnest(p.proconfig) AS c WHERE c LIKE 'search_path=%'))) THEN RAISE EXCEPTION 'Unsafe definer function'; END IF;
  IF EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('import_batches','drafts','backups')) OR EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='trades' AND column_name IN ('import_batch_id','import_hash')) THEN RAISE EXCEPTION 'Retired import/draft/backup schema'; END IF;
  IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='user_settings' AND column_name='sessions') THEN RAISE EXCEPTION 'Retired session column returned'; END IF;
  IF EXISTS(SELECT 1 FROM public.trading_cycles WHERE status='active' AND trade_limit IS NOT NULL) THEN RAISE EXCEPTION 'Active cycle has trade limit'; END IF;
  IF EXISTS(SELECT 1 FROM public.trades t WHERE t.strategy_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=t.id AND a.strategy_id=t.strategy_id AND a.user_id=t.user_id)) THEN RAISE EXCEPTION 'Legacy strategy missing association'; END IF;
  IF NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='trade-reports' AND NOT public AND file_size_limit=52428800 AND allowed_mime_types=ARRAY['application/pdf']::text[]) THEN RAISE EXCEPTION 'Report bucket settings'; END IF;
  IF NOT EXISTS(SELECT 1 FROM storage.buckets WHERE id='trade-images' AND NOT public AND file_size_limit=5242880) THEN RAISE EXCEPTION 'Image bucket settings'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='storage.objects'::regclass AND relrowsecurity) THEN RAISE EXCEPTION 'Storage RLS missing'; END IF;
END $$;
SELECT 'PASS: release security gates' AS result;
