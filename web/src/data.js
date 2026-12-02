import { createClient } from '@supabase/supabase-js';
import { projectKey, projectUrl } from './config.js';
import { normalizeQueuedTrade } from './offline.js';
import { assertFinancialWorkspace,usdCents } from './metrics.js';

// Capture callback intent before the SDK consumes and clears URL fragments.
const callbackUrl = new URL(location.href);
const callbackFragment = new URLSearchParams(callbackUrl.hash.slice(1));
export const emailChangeLanding = callbackUrl.searchParams.get('tg_callback') === 'email_change' || callbackFragment.get('type') === 'email_change';
export const recoveryLanding = !emailChangeLanding && (callbackFragment.get('type') === 'recovery'
  || callbackUrl.searchParams.get('type') === 'recovery'
  || callbackFragment.has('error') || callbackFragment.has('error_code')
  || callbackUrl.searchParams.has('error') || callbackUrl.searchParams.has('error_code'));
export const client = createClient(projectUrl, projectKey, { auth: { flowType:'implicit', detectSessionInUrl:true } });
export const redirectTo = new URL(location.pathname, location.origin).href;
export const emailChangeRedirectTo = new URL('?tg_callback=email_change',redirectTo).href;

export function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

export async function list(table, configure, columns = '*') {
  const limit = 250;
  const rows = [];
  for (let offset = 0; ; offset += limit) {
    const page = unwrap(await configure(client.from(table).select(columns)).range(offset, offset + limit - 1));
    rows.push(...page);
    if (page.length < limit) return rows;
  }
}

export async function readWorkspace() {
  const accounts = unwrap(await client.from('accounts').select('id,name,initial_capital,version')
    .is('deleted_at', null).order('is_default', { ascending: false }).order('created_at').limit(1));
  const account = accounts[0];
  if (!account) throw new Error('账户初始化尚未完成。请重试。');
  const [cycles, trades, cash, strategies, tags] = await Promise.all([
    list('trading_cycles', query => query.eq('account_id', account.id).order('cycle_number', { ascending: false })),
    list('trades', query => query.eq('account_id', account.id)
      .order('closed_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).order('id'), 'id,user_id,account_id,symbol_code,direction,opened_at,closed_at,status,final_net_pnl,currency,open_price,close_price,quantity,quantity_unit,initial_stop_price,final_stop_price,initial_risk_amount,initial_risk_pct,planned_rr,r_multiple,timeframe,entry_reason,exit_reason,trade_plan,emotion_before,emotion_after,followed_plan,violated_discipline,early_exit,impulsive,chased,broke_stop_rule,emotion_affected,mistake_tags,review_notes,review_status,version,created_at,updated_at,deleted_at,cycle_id,trade_strategies(strategy_id),trade_mistake_tags(tag_id)'),
    list('cash_transactions', query => query.eq('account_id', account.id).is('deleted_at', null).order('occurred_at').order('id')),
    list('strategies', query => query.order('name').order('id')),
    list('mistake_tags', query => query.order('sort_order').order('name').order('id')),
  ]);
  const workspace={ account, cycles, trades: trades.map(({ trade_strategies, trade_mistake_tags, ...trade }) => ({
    ...trade, strategy_ids: (trade_strategies ?? []).map(link => link.strategy_id),
    mistake_tag_ids: (trade_mistake_tags ?? []).map(link => link.tag_id),
  })), cash, strategies, tags };
  assertFinancialWorkspace(workspace);
  return workspace;
}

async function writeVersioned(table, payload, original, label) {
  if (!original) return unwrap(await client.from(table).insert(payload).select('id').single());
  const updated = unwrap(await client.from(table).update(payload)
    .eq('id', original.id).eq('version', original.version).select('id').maybeSingle());
  if (!updated) throw new Error(label + '已在其他设备更新。请关闭窗口并刷新后重试。');
  return updated;
}

export function writeTrade(payload, original) {
  return writeVersioned('trades', payload, original, '这笔交易');
}

// Trade fields and strategy associations are committed in one database transaction.
export async function writeTradeWithStrategies(payload, original, strategyIds, tradeId = original?.id ?? crypto.randomUUID()) {
  return unwrap(await client.rpc('save_trade_with_strategies', {
    p_trade_id: tradeId,
    p_expected_version: original?.version ?? null,
    p_payload: payload,
    p_strategy_ids: strategyIds,
  }));
}

export function writeCash(payload, original) {
  return writeVersioned('cash_transactions', payload, original, '这笔资金流水');
}

export function writeStrategy(payload, original) {
  return writeVersioned('strategies', payload, original, '这个策略');
}

export function writeMistakeTag(payload, original) {
  return writeVersioned('mistake_tags', payload, original, '这个错误标签');
}

export function readTradeTags(tradeId) {
  return list('trade_mistake_tags', query => query.eq('trade_id', tradeId).order('tag_id'));
}

export async function setTradeTag(tradeId, tagId, enabled) {
  const query = client.from('trade_mistake_tags');
  if (enabled) {
    unwrap(await query.insert({ trade_id: tradeId, tag_id: tagId }));
  } else {
    unwrap(await query.delete().eq('trade_id', tradeId).eq('tag_id', tagId));
  }
}

export async function writeQueuedTrade(userId, entry) {
  const find = () => client.from('trades').select('id').eq('id', entry.id).eq('user_id', userId).maybeSingle();
  if (unwrap(await find())) return;
  const normalized = normalizeQueuedTrade(entry);
  usdCents(normalized.payload.final_net_pnl);
  if(normalized.payload.initial_risk_amount!=null)usdCents(normalized.payload.initial_risk_amount);
  const { error } = await client.rpc('save_trade_with_strategies', {
    p_trade_id: normalized.id, p_expected_version: null, p_payload: normalized.payload,
    p_strategy_ids: normalized.strategyIds,
  });
  if (!error) return;
  // Another tab may have inserted this UUID, or the original response may have been lost.
  const existing = await find();
  if (existing.data) return;
  throw error;
}

export function readStopHistory(tradeId) {
  return list('trade_stop_history',q=>q.eq('trade_id',tradeId).order('moved_at').order('created_at').order('id'));
}
export function writeStopHistory(tradeId,payload,original) {
  return writeVersioned('trade_stop_history',original?payload:{...payload,trade_id:tradeId},original,'这条止损记录');
}
export async function deleteStopHistory(original) {
  const row=unwrap(await client.from('trade_stop_history').delete().eq('id',original.id).eq('version',original.version).select('id').maybeSingle());
  if(!row) throw new Error('这条止损记录已在其他设备更新，请重新加载。');
}
