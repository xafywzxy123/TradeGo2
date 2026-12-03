import { createClient } from '@supabase/supabase-js';
import { projectKey, projectUrl } from './config.js';
import { normalizeQueuedTrade } from './offline.js';
import { usdCents } from './metrics.js';
import {financialColumns} from './financial-wire.js';
import {SnapshotChangedError,strategySaveArgs} from './snapshot.js';
import {parseAtomicWorkspace,readWorkspaceFromSources} from './atomic-workspace.js';
import {readAllPages} from './pagination.js';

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
  return readAllPages(async(from,to)=>unwrap(await configure(client.from(table).select(columns)).range(from,to)));
}

async function readWorkspaceOnce() {
  const accounts = unwrap(await client.from('accounts').select(financialColumns.accounts)
    .is('deleted_at', null).order('is_default', { ascending: false }).order('created_at').limit(1));
  const account = accounts[0];
  if (!account) throw new Error('账户初始化尚未完成。请重试。');
  const [cycles, trades, cash, strategies, tags] = await Promise.all([
    list('trading_cycles', query => query.eq('account_id', account.id).order('cycle_number', { ascending: false }),financialColumns.cycles),
    list('trades', query => query.eq('account_id', account.id)
      .order('closed_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).order('id'), financialColumns.trades),
    list('cash_transactions', query => query.eq('account_id', account.id).is('deleted_at', null).order('occurred_at').order('id'),financialColumns.cash),
    list('strategies', query => query.order('name').order('id')),
    list('mistake_tags', query => query.order('sort_order').order('name').order('id')),
  ]);
  const workspace={ account, cycles, trades: trades.map(({ trade_strategies, trade_mistake_tags, ...trade }) => ({
    ...trade, strategy_ids: (trade_strategies ?? []).map(link => link.strategy_id),
    mistake_tag_ids: (trade_mistake_tags ?? []).map(link => link.tag_id),
  })), cash, strategies, tags };
  return workspace;
}
export async function readWorkspace({mode='backtest',includeDetails=false,requireAtomic=false}={}){
  if (!includeDetails && !requireAtomic) {
    const result = await client.rpc('my_tradego_journal', {p_mode:mode});
    if (!result.error) {
      if (result.data === null && mode === 'live') return {account:null, cycles:[], trades:[], cash:[]};
      const workspace = parseAtomicWorkspace(result.data, false);
      if (workspace.account.journal_mode !== mode) throw new SnapshotChangedError('交易日志归属不一致，请重新加载。');
      return workspace;
    }
    const missing = result.status===404 && result.error.code==='PGRST202';
    if (!missing) throw result.error;
    if (mode === 'live') throw new Error('实盘入口需要同步数据库更新后启用。');
  }
  return readWorkspaceFromSources({includeDetails,requireAtomic,legacy:readWorkspaceOnce,rpc:flag=>client.rpc('my_tradego_workspace_snapshot',{p_include_details:flag})});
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
  return unwrap(await client.rpc('save_trade_with_strategies',strategySaveArgs(payload,original,strategyIds,tradeId)));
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
  const {error} = entry.journalMode
    ? await client.from('trades').insert({...normalized.payload,id:normalized.id})
    : await client.rpc('save_trade_with_strategies',strategySaveArgs(normalized.payload,null,normalized.strategyIds,normalized.id));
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
