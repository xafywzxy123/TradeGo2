SET LOCAL lock_timeout='5s';
CREATE POLICY trade_strategies_insert_own ON public.trade_strategies FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid())=user_id);
CREATE POLICY trade_strategies_delete_own ON public.trade_strategies FOR DELETE TO authenticated USING ((SELECT auth.uid())=user_id);
GRANT INSERT(trade_id,strategy_id), DELETE ON public.trade_strategies TO authenticated;
NOTIFY pgrst,'reload schema';
