-- Read-only gate. Any nonzero missing/invalid count blocks legacy removal.
SELECT count(*) AS total_trades,
 count(*) FILTER (WHERE t.strategy_id IS NOT NULL) AS legacy_nonnull,
 count(*) FILTER (WHERE t.strategy_id IS NOT NULL AND t.deleted_at IS NOT NULL) AS recycled_legacy,
 count(*) FILTER (WHERE t.strategy_id IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM public.trade_strategies a WHERE a.trade_id=t.id
 AND a.strategy_id=t.strategy_id AND a.user_id=t.user_id)) AS missing_links
FROM public.trades t;

SELECT count(*) AS links,
 count(*) FILTER (WHERE t.id IS NULL OR s.id IS NULL
 OR a.user_id IS DISTINCT FROM t.user_id
 OR a.user_id IS DISTINCT FROM s.user_id) AS invalid_links
FROM public.trade_strategies a
LEFT JOIN public.trades t ON a.trade_id=t.id
LEFT JOIN public.strategies s ON a.strategy_id=s.id;

SELECT pg_describe_object(d.classid,d.objid,d.objsubid) AS dependent,d.deptype
FROM pg_depend d JOIN pg_attribute a ON a.attrelid=d.refobjid AND a.attnum=d.refobjsubid
WHERE d.refclassid='pg_class'::regclass AND d.refobjid='public.trades'::regclass AND a.attname='strategy_id';

SELECT n.nspname AS schema,p.proname,pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname IN ('public','tradego_private') AND p.prokind='f'
AND p.prosrc ~* '(new|old|trades|t)\s*\.\s*strategy_id' ORDER BY 1,2;
