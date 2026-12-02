-- Additive RPC rollback only. No CASCADE, no data or table changes.
-- Execute only on the approved TradeGo 2.0 project or disposable test stack.
DROP FUNCTION public.my_tradego_workspace_snapshot(boolean);
NOTIFY pgrst,'reload schema';
