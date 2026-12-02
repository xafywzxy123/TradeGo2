ALTER FUNCTION tradego_private.guard_trade_stop_history() SECURITY DEFINER;
REVOKE ALL ON FUNCTION tradego_private.guard_trade_stop_history() FROM PUBLIC,anon,authenticated;
NOTIFY pgrst,'reload schema';
