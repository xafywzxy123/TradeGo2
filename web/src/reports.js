import { tradeDay } from './analytics.js';
import { client, unwrap } from './data.js';
import { serverInput } from './metrics.js';

export const exportColumns = [
  ['cycle','周期'], ['symbol_code','品种'], ['direction','方向'],
  ['opened_at','开仓时间 UTC+2'], ['closed_at','平仓时间 UTC+2'],
  ['final_net_pnl','最终净盈亏 USD'], ['initial_risk_amount','初始风险 USD'], ['r_multiple','R 值'],
  ['open_price','开仓价'], ['close_price','平仓价'], ['quantity','仓位数量'], ['quantity_unit','仓位单位'],
  ['initial_stop_price','初始止损价'], ['final_stop_price','最终止损价'],
  ['strategy','策略'], ['review_notes','复盘笔记'],
];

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
  const strategies = new Map(workspace.strategies.map(s => [s.id, s.name]));
  return trades.map(t => ({
    cycle: cycles.get(t.cycle_id) ?? null, symbol_code: t.symbol_code,
    direction: t.direction === 'long' ? '做多' : '做空',
    opened_at: serverInput(t.opened_at).replace('T',' ') || null,
    closed_at: serverInput(t.closed_at).replace('T',' ') || null,
    final_net_pnl: Number(t.final_net_pnl),
    initial_risk_amount: t.initial_risk_amount, r_multiple: t.r_multiple,
    open_price: t.open_price, close_price: t.close_price, quantity: t.quantity, quantity_unit: t.quantity_unit,
    initial_stop_price: t.initial_stop_price, final_stop_price: t.final_stop_price,
    strategy: strategies.get(t.strategy_id) ?? null, review_notes: t.review_notes,
  }));
}

export function csvText(rows) {
  const csvCell = value => {
    if (value == null) return '';
    if (typeof value === 'number') return String(value);
    const text = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : String(value);
    return '"' + text.replaceAll('"','""') + '"';
  };
  return '\uFEFF' + [
    exportColumns.map(([,label]) => csvCell(label)),
    ...rows.map(row => exportColumns.map(([key]) => csvCell(row[key]))),
  ].map(cells => cells.join(',')).join('\r\n');
}

export async function dataFile(format, rows) {
  if (format === 'csv') return new Blob([csvText(rows)], { type:'text/csv;charset=utf-8' });
  if (format === 'json') return new Blob([JSON.stringify({
    version: 1, currency: 'USD', timezone: 'UTC+02:00', trades: rows,
  }, null, 2)], { type:'application/json' });
  const { default: ExcelJS } = await import('exceljs/dist/exceljs.min.js');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('交易记录', { views:[{ state:'frozen',ySplit:1 }] });
  sheet.columns = exportColumns.map(([key,header]) => ({key,header,width:key === 'review_notes' ? 45 : 21}));
  sheet.addRows(rows);
  sheet.getRow(1).font = {bold:true};
  sheet.autoFilter = {from:{row:1,column:1},to:{row:1,column:exportColumns.length}};
  return new Blob([await workbook.xlsx.writeBuffer()], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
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
