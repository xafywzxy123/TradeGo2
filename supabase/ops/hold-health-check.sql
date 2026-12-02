-- Read-only operational assertion; exact hosted Cron command.
BEGIN READ ONLY;
DO $hold$
BEGIN
 IF current_setting('transaction_read_only') <> 'on'
 OR (SELECT enabled FROM tradego_session_api.cleanup_control WHERE singleton) IS DISTINCT FROM false
 OR EXISTS(SELECT 1 FROM tradego_session_api.trade_cleanup_jobs WHERE state<>'completed')
 OR EXISTS(SELECT 1 FROM tradego_session_api.security_mail_outbox WHERE state IN ('pending','claimed','uncertain'))
 OR EXISTS(SELECT 1 FROM tradego_session_api.cleanup_finalization_context)
 OR has_function_privilege('authenticated','public.finalize_trade_cleanup(uuid)','EXECUTE')
 OR has_table_privilege('authenticated','public.trades','DELETE')
 OR has_schema_privilege('anon','cron','USAGE')
 OR has_schema_privilege('authenticated','cron','USAGE')
 OR EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_net')
 THEN RAISE EXCEPTION 'TradeGo HOLD health gate failed'; END IF;
END $hold$;
COMMIT;
