SET LOCAL lock_timeout = '5s';

ALTER TABLE public.accounts
  ADD COLUMN journal_mode text NOT NULL DEFAULT 'backtest',
  ADD CONSTRAINT accounts_journal_mode_check
    CHECK (journal_mode IN ('backtest', 'live') AND (journal_mode <> 'live' OR NOT is_default));
CREATE UNIQUE INDEX accounts_one_live_journal
  ON public.accounts (user_id) WHERE journal_mode = 'live' AND deleted_at IS NULL;

ALTER TABLE public.trading_cycles
  ADD COLUMN backtest_trade_target integer,
  ADD CONSTRAINT trading_cycles_backtest_target_check CHECK (backtest_trade_target = 100);

CREATE FUNCTION tradego_private.guard_journal_mode() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.journal_mode IS DISTINCT FROM OLD.journal_mode THEN
    RAISE EXCEPTION '交易账户的回测或实盘归属不能修改';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION tradego_private.guard_journal_mode() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER accounts_guard_journal_mode BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION tradego_private.guard_journal_mode();

CREATE OR REPLACE FUNCTION tradego_private.create_trading_cycle(p_account_id uuid, p_capital_mode text, p_initial_capital numeric DEFAULT NULL::numeric, p_trade_limit integer DEFAULT NULL::integer, p_name text DEFAULT NULL::text)
RETURNS public.trading_cycles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_cycle_number integer;
  v_journal_mode text;
  v_initial_capital numeric;
  v_previous_cycle_id uuid;
  v_previous_cycle public.trading_cycles%ROWTYPE;
  v_new_cycle public.trading_cycles%ROWTYPE;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION '请先登录';
  END IF;

  IF p_account_id IS NULL THEN
    RAISE EXCEPTION '必须指定交易账户';
  END IF;

  IF p_capital_mode IS NULL
     OR p_capital_mode NOT IN ('carry', 'reset') THEN
    RAISE EXCEPTION '无效的初始资金来源';
  END IF;

  IF p_trade_limit IS NOT NULL AND p_trade_limit <> 100 THEN
    RAISE EXCEPTION '回测周期固定为 100 笔';
  END IF;

  SELECT journal_mode INTO v_journal_mode
  FROM public.accounts
  WHERE id = p_account_id
  AND user_id = v_user_id
  AND deleted_at IS NULL
  FOR NO KEY UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION '交易账户不存在或无权访问';
  END IF;

  IF v_journal_mode = 'live' AND (p_trade_limit IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.trading_cycles WHERE account_id = p_account_id AND user_id = v_user_id
    )) THEN
    RAISE EXCEPTION '实盘账户仅使用一个持续记录周期';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.trading_cycles
    WHERE account_id = p_account_id
    AND user_id = v_user_id
    AND status = 'active'
  ) THEN
    RAISE EXCEPTION '当前账户已有活跃交易周期';
  END IF;

  SELECT COALESCE(MAX(cycle_number), 0) + 1
  INTO v_cycle_number
  FROM public.trading_cycles
  WHERE account_id = p_account_id
  AND user_id = v_user_id;

  IF p_capital_mode = 'reset' THEN

    IF p_initial_capital IS NULL THEN
      RAISE EXCEPTION '请输入初始资金';
    END IF;

    v_initial_capital := p_initial_capital;
    v_previous_cycle_id := NULL;

  ELSE

    IF p_initial_capital IS NOT NULL THEN
      RAISE EXCEPTION '承接资金时不能手动指定初始资金';
    END IF;

    SELECT *
    INTO v_previous_cycle
    FROM public.trading_cycles
    WHERE account_id = p_account_id
    AND user_id = v_user_id
    ORDER BY cycle_number DESC
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION '没有可承接的历史交易周期';
    END IF;

    IF v_previous_cycle.status IS DISTINCT FROM 'archived'
       OR v_previous_cycle.ending_capital IS NULL
       OR v_previous_cycle.ending_capital_at IS NULL THEN
      RAISE EXCEPTION '上一周期尚未完成封存结算';
    END IF;

    IF v_previous_cycle.ending_capital < 0 THEN
      RAISE EXCEPTION '上一周期结束资金为负数，请手动设置新周期初始资金';
    END IF;

    v_initial_capital := v_previous_cycle.ending_capital;
    v_previous_cycle_id := v_previous_cycle.id;

  END IF;

  IF v_initial_capital::text IN (
    'NaN', 'Infinity', '-Infinity'
  ) THEN
    RAISE EXCEPTION '初始资金包含非法数值';
  END IF;

  IF v_initial_capital < 0 THEN
    RAISE EXCEPTION '初始资金不能为负数';
  END IF;

  IF v_initial_capital > 999999999999999999.99 THEN
    RAISE EXCEPTION '初始资金超出允许范围';
  END IF;

  IF v_initial_capital <> ROUND(v_initial_capital, 2) THEN
    RAISE EXCEPTION '初始资金最多保留两位小数';
  END IF;

  INSERT INTO public.trading_cycles (
    user_id,
    account_id,
    cycle_number,
    name,
    initial_capital,
    capital_mode,
    previous_cycle_id,
    backtest_trade_target,
    status
  )
  VALUES (
    v_user_id,
    p_account_id,
    v_cycle_number,
    COALESCE(NULLIF(TRIM(p_name), ''), '周期 ' || v_cycle_number),
    v_initial_capital,
    p_capital_mode,
    v_previous_cycle_id,
    p_trade_limit,
    'active'
  )
  RETURNING * INTO v_new_cycle;

  RETURN v_new_cycle;

END;
$function$;

-- The existing trades_enforce_cycle_limit trigger locks the cycle FOR UPDATE
-- first. The count below therefore serializes simultaneous writes to one cycle.
CREATE FUNCTION tradego_private.guard_journal_trade() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE target integer;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION '无权操作该交易' USING ERRCODE = '42501';
  END IF;
  IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
  SELECT c.backtest_trade_target INTO target FROM public.trading_cycles c
    WHERE c.id = NEW.cycle_id AND c.user_id = NEW.user_id AND c.account_id = NEW.account_id;
  IF target IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.deleted_at IS NULL THEN RETURN NEW; END IF;
  IF (SELECT count(*) FROM public.trades t WHERE t.cycle_id = NEW.cycle_id
      AND t.user_id = NEW.user_id AND t.account_id = NEW.account_id AND t.deleted_at IS NULL) >= target THEN
    RAISE EXCEPTION '本期回测已满 100 笔，请先封存并开启下一期' USING ERRCODE = 'TG101';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION tradego_private.guard_journal_trade() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER zz_trades_guard_journal BEFORE INSERT OR UPDATE ON public.trades
  FOR EACH ROW EXECUTE FUNCTION tradego_private.guard_journal_trade();

CREATE FUNCTION tradego_private.guard_journal_seal() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.backtest_trade_target IS DISTINCT FROM OLD.backtest_trade_target THEN
    RAISE EXCEPTION '回测周期目标笔数不能修改';
  END IF;
  IF NEW.status IS DISTINCT FROM 'archived' OR OLD.status = 'archived' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = OLD.account_id
             AND a.user_id = OLD.user_id AND a.journal_mode = 'live') THEN
    RAISE EXCEPTION '实盘账户持续记录，无需封存';
  END IF;
  IF OLD.backtest_trade_target IS NOT NULL AND
    (SELECT count(*) FROM public.trades t WHERE t.cycle_id = OLD.id
     AND t.user_id = OLD.user_id AND t.account_id = OLD.account_id AND t.deleted_at IS NULL)
     <> OLD.backtest_trade_target THEN
    RAISE EXCEPTION '回测达到 100 笔后才可封存';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION tradego_private.guard_journal_seal() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER zz_trading_cycles_guard_journal_seal BEFORE UPDATE ON public.trading_cycles
  FOR EACH ROW EXECUTE FUNCTION tradego_private.guard_journal_seal();

CREATE FUNCTION public.start_my_live_journal(p_initial_capital numeric) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE account_id uuid; owner_id uuid := auth.uid();
BEGIN
  IF owner_id IS NULL OR public.current_tradego_session_allowed() IS DISTINCT FROM true THEN
    RAISE EXCEPTION '当前会话无权开通实盘' USING ERRCODE = '42501';
  END IF;
  IF p_initial_capital IS NULL OR p_initial_capital::text IN ('NaN', 'Infinity', '-Infinity')
     OR p_initial_capital < 0 OR p_initial_capital > 9999999999999999.99
     OR p_initial_capital <> pg_catalog.round(p_initial_capital, 2) THEN
    RAISE EXCEPTION '请输入两位小数以内的非负初始资金';
  END IF;

  -- Only the transaction that inserts the unique account initializes its
  -- trading cycle. Retries return the original account without resetting it.
  INSERT INTO public.accounts (user_id, name, initial_capital, journal_mode)
    VALUES (owner_id, '实盘账户', p_initial_capital, 'live')
    ON CONFLICT (user_id) WHERE journal_mode = 'live' AND deleted_at IS NULL DO NOTHING
    RETURNING id INTO account_id;
  IF account_id IS NOT NULL THEN
    PERFORM public.create_trading_cycle(account_id, 'reset', p_initial_capital, NULL, '实盘交易');
  ELSE
    SELECT a.id INTO STRICT account_id FROM public.accounts a
      WHERE a.user_id = owner_id AND a.journal_mode = 'live' AND a.deleted_at IS NULL;
  END IF;
  RETURN account_id;
END
$$;
REVOKE ALL ON FUNCTION public.start_my_live_journal(numeric) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.start_my_live_journal(numeric) TO authenticated;

CREATE FUNCTION public.my_tradego_journal(p_mode text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR public.current_tradego_session_allowed() IS DISTINCT FROM true THEN
    RAISE EXCEPTION '当前会话无权读取交易日志' USING ERRCODE = '42501';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('backtest', 'live') THEN
    RAISE EXCEPTION '交易日志类型无效';
  END IF;

  WITH account AS MATERIALIZED (
    SELECT a.id, a.user_id, a.name, a.initial_capital::text AS initial_capital, a.version, a.journal_mode
    FROM public.accounts a WHERE a.user_id = auth.uid() AND a.deleted_at IS NULL AND a.journal_mode = p_mode
    ORDER BY a.is_default DESC, a.created_at, a.id LIMIT 1
  ), journal AS (
    SELECT pg_catalog.jsonb_build_object(
      'account', pg_catalog.to_jsonb(a) - 'user_id',
      'cycles', coalesce((SELECT pg_catalog.jsonb_agg(
        pg_catalog.to_jsonb(c) || pg_catalog.jsonb_build_object(
          'initial_capital', c.initial_capital::text, 'ending_capital', c.ending_capital::text
        ) ORDER BY c.cycle_number DESC, c.id
      ) FROM public.trading_cycles c WHERE c.account_id = a.id AND c.user_id = a.user_id), '[]'::jsonb),
      'trades', coalesce((SELECT pg_catalog.jsonb_agg(
        (pg_catalog.to_jsonb(t) - 'mistake_tags') || pg_catalog.jsonb_build_object(
          'final_net_pnl', t.final_net_pnl::text, 'initial_risk_amount', t.initial_risk_amount::text,
          'r_multiple', t.r_multiple::text, 'open_price', t.open_price::text, 'close_price', t.close_price::text,
          'quantity', t.quantity::text, 'initial_stop_price', t.initial_stop_price::text,
          'final_stop_price', t.final_stop_price::text, 'initial_risk_pct', t.initial_risk_pct::text,
          'planned_rr', t.planned_rr::text, 'strategy_ids', '[]'::jsonb, 'mistake_tag_ids', '[]'::jsonb
        ) ORDER BY t.closed_at DESC NULLS LAST, t.created_at DESC, t.id
      ) FROM public.trades t WHERE t.account_id = a.id AND t.user_id = a.user_id AND t.deleted_at IS NULL), '[]'::jsonb),
      'cash', coalesce((SELECT pg_catalog.jsonb_agg(
        pg_catalog.to_jsonb(f) || pg_catalog.jsonb_build_object('amount', f.amount::text)
        ORDER BY f.occurred_at, f.id
      ) FROM public.cash_transactions f
        WHERE f.account_id = a.id AND f.user_id = a.user_id AND f.deleted_at IS NULL), '[]'::jsonb),
      'strategies', '[]'::jsonb, 'tags', '[]'::jsonb, 'details', NULL
    ) AS payload FROM account a
  )
  SELECT pg_catalog.jsonb_build_object(
    'snapshot', payload,
    'fingerprint', pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(payload::text, 'UTF8')), 'hex')
  ) INTO result FROM journal;
  RETURN result;
END
$$;
REVOKE ALL ON FUNCTION public.my_tradego_journal(text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.my_tradego_journal(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
