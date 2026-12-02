-- CANDIDATE ONLY, installed by disposable local CI after all formal migrations.
-- Not a production migration. No application data writes or elevated privileges.
CREATE FUNCTION public.my_tradego_workspace_snapshot(p_include_details boolean)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR public.current_tradego_session_allowed() IS DISTINCT FROM true THEN
    RAISE EXCEPTION '当前会话无权读取交易快照' USING ERRCODE='42501';
  END IF;
  IF p_include_details IS NULL THEN RAISE EXCEPTION '快照参数不合法'; END IF;
  -- The STABLE function uses the calling statement snapshot. All data in this
  -- payload are assembled by a single SELECT, without offset pagination.
  WITH account AS MATERIALIZED (
    SELECT a.id,a.user_id,a.name,a.initial_capital,a.version
      FROM public.accounts a
      WHERE a.user_id=auth.uid() AND a.deleted_at IS NULL
      ORDER BY a.is_default DESC,a.created_at,a.id LIMIT 1
  ), selected_trades AS MATERIALIZED (
    SELECT t.* FROM public.trades t JOIN account a ON a.id=t.account_id
    WHERE t.user_id=auth.uid()
  ), trade_rows AS (
    SELECT t.id,t.closed_at,t.created_at,
      pg_catalog.to_jsonb(t)||pg_catalog.jsonb_build_object(
        'final_net_pnl',t.final_net_pnl::text,'initial_risk_amount',t.initial_risk_amount::text,
        'r_multiple',t.r_multiple::text,'open_price',t.open_price::text,'close_price',t.close_price::text,
        'quantity',t.quantity::text,'initial_stop_price',t.initial_stop_price::text,
        'final_stop_price',t.final_stop_price::text,'initial_risk_pct',t.initial_risk_pct::text,
        'planned_rr',t.planned_rr::text,
        'strategy_ids',coalesce((SELECT pg_catalog.jsonb_agg(s.strategy_id ORDER BY s.strategy_id) FROM public.trade_strategies s WHERE s.trade_id=t.id AND s.user_id=auth.uid()),'[]'::jsonb),
        'mistake_tag_ids',coalesce((SELECT pg_catalog.jsonb_agg(m.tag_id ORDER BY m.tag_id) FROM public.trade_mistake_tags m WHERE m.trade_id=t.id AND m.user_id=auth.uid()),'[]'::jsonb)
      ) AS payload
    FROM selected_trades t
  ), body AS (
    SELECT pg_catalog.jsonb_build_object(
      'account',pg_catalog.jsonb_build_object('id',a.id,'name',a.name,'initial_capital',a.initial_capital::text,'version',a.version),
      'cycles',coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c)||pg_catalog.jsonb_build_object('initial_capital',c.initial_capital::text,'ending_capital',c.ending_capital::text) ORDER BY c.cycle_number DESC,c.id) FROM public.trading_cycles c WHERE c.account_id=a.id AND c.user_id=auth.uid()),'[]'::jsonb),
      'trades',coalesce((SELECT pg_catalog.jsonb_agg(t.payload ORDER BY t.closed_at DESC NULLS LAST,t.created_at DESC,t.id) FROM trade_rows t),'[]'::jsonb),
      'cash',coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(f)||pg_catalog.jsonb_build_object('amount',f.amount::text) ORDER BY f.occurred_at,f.id) FROM public.cash_transactions f WHERE f.account_id=a.id AND f.user_id=auth.uid() AND f.deleted_at IS NULL),'[]'::jsonb),
      'strategies',coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s) ORDER BY s.name,s.id) FROM public.strategies s WHERE s.user_id=auth.uid()),'[]'::jsonb),
      'tags',coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(m) ORDER BY m.sort_order,m.name,m.id) FROM public.mistake_tags m WHERE m.user_id=auth.uid()),'[]'::jsonb),
      'details',CASE WHEN p_include_details THEN coalesce((
        SELECT pg_catalog.jsonb_object_agg(t.id::text,pg_catalog.jsonb_build_object(
          'stops',coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(h)||pg_catalog.jsonb_build_object('stop_price',h.stop_price::text) ORDER BY h.moved_at,h.created_at,h.id) FROM public.trade_stop_history h WHERE h.trade_id=t.id AND h.user_id=auth.uid()),'[]'::jsonb),
          'images',coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(i) ORDER BY i.created_at DESC,i.id) FROM public.trade_images i WHERE i.trade_id=t.id AND i.user_id=auth.uid()),'[]'::jsonb)
        )) FROM selected_trades t WHERE t.deleted_at IS NULL
      ),'{}'::jsonb) ELSE NULL END
    ) AS payload FROM account a
  )
  SELECT pg_catalog.jsonb_build_object('snapshot',payload,'fingerprint',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(payload::text,'UTF8')),'hex')) INTO result FROM body;
  IF result IS NULL THEN RAISE EXCEPTION '账户初始化尚未完成或无权访问'; END IF;
  RETURN result;
END
$function$;
REVOKE ALL ON FUNCTION public.my_tradego_workspace_snapshot(boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.my_tradego_workspace_snapshot(boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
