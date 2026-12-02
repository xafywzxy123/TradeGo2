import { strategyNamesOf, tradeDay } from './analytics.js';
import { client, unwrap } from './data.js';
import { serverInput } from './metrics.js';

export function reportTrades(workspace, scope, cycleId, start, end) {
  return workspace.trades.filter(trade => {
    if (trade.deleted_at) return false;
    if (scope === 'cycle') return trade.cycle_id === cycleId;
    if (scope === 'date') {
      const day = tradeDay(trade);
      return Boolean(day && day >= start && day <= end);
    }
    return true;
  });
}

export function exportRows(trades, workspace) {
  const cycles = new Map(workspace.cycles.map(c => [c.id, c.name || '周期 ' + c.cycle_number]));
  return trades.map(t => ({
    cycle: cycles.get(t.cycle_id) ?? null, symbol_code: t.symbol_code,
    direction: t.direction === 'long' ? '做多' : '做空',
    opened_at: serverInput(t.opened_at).replace('T',' ') || null,
    closed_at: serverInput(t.closed_at).replace('T',' ') || null,
    final_net_pnl: Number(t.final_net_pnl),
    initial_risk_amount: t.initial_risk_amount, r_multiple: t.r_multiple,
    open_price: t.open_price, close_price: t.close_price, quantity: t.quantity, quantity_unit: t.quantity_unit,
    initial_stop_price: t.initial_stop_price, final_stop_price: t.final_stop_price,
    strategy: strategyNamesOf(t, workspace.strategies).join('、') || '未分类', review_notes: t.review_notes,
    mistake_tag_names: (t.mistake_tag_ids ?? []).map(id => workspace.tags.find(tag => tag.id === id)?.name ?? '未知标签'),
  }));
}

const reportBucket = () => client.storage.from('trade-reports');
const reportPath = (userId, cycleId) => userId + '/' + cycleId + '/report.pdf';

export async function saveCycleReport(userId, cycleId, file) {
  return unwrap(await reportBucket().upload(reportPath(userId, cycleId), file, { contentType:'application/pdf', upsert:true, cacheControl:'0' }));
}

export async function readCycleReport(userId, cycleId) {
  return unwrap(await reportBucket().download(reportPath(userId, cycleId)));
}

export function downloadFile(file, filename) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
