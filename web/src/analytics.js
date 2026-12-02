import { serverInput, summarize } from './metrics.js';

const dayMs = 86400000;
const dayKey = value => new Date(value).toISOString().slice(0, 10);

export function tradeDay(trade) {
  return trade.closed_at ? serverInput(trade.closed_at).slice(0, 10) : '';
}

export function periodKey(day, period) {
  if (period === 'year') return day.slice(0, 4);
  if (period === 'month') return day.slice(0, 7);
  if (period === 'week') {
    const date = new Date(day + 'T00:00:00Z');
    return dayKey(+date - ((date.getUTCDay() + 6) % 7) * dayMs);
  }
  return day;
}

export function groupTrades(trades, period) {
  const groups = new Map();
  for (const trade of trades) {
    const day = tradeDay(trade);
    if (!day) continue;
    const key = periodKey(day, period);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(trade);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([key, rows]) => ({
    key, count: rows.length, ...summarize(rows),
  }));
}

export function tradeStatistics(trades) {
  const results = summarize(trades);
  const ordered = [...trades].sort((a, b) =>
    Date.parse(a.closed_at ?? a.created_at) - Date.parse(b.closed_at ?? b.created_at) ||
    Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id ?? '').localeCompare(b.id ?? ''));
  let net = 0;
  let peak = 0;
  let drawdown = 0;
  let profit = 0;
  let loss = 0;
  for (const trade of ordered) {
    const pnl = Math.round(Number(trade.final_net_pnl) * 100);
    net += pnl;
    peak = Math.max(peak, net);
    drawdown = Math.max(drawdown, peak - net);
    profit += Math.max(pnl, 0);
    loss += Math.max(-pnl, 0);
  }
  return {
    ...results,
    breakeven: trades.length - results.wins - results.losses,
    averageWin: results.wins ? profit / (100 * results.wins) : null,
    averageLoss: results.losses ? loss / (100 * results.losses) : null,
    payoffRatio: results.wins && results.losses ? (profit / results.wins) / (loss / results.losses) : null,
    expectancy: trades.length ? results.net / trades.length : null,
    drawdown: drawdown / 100,
  };
}


export function strategyIdsOf(trade) {
  const ids = Array.isArray(trade?.strategy_ids) ? trade.strategy_ids : [];
  return [...new Set(ids.filter(id => typeof id === 'string' && id))];
}

export function strategyNamesOf(trade, strategies) {
  const names = new Map(strategies.map(s => [s.id, s.name]));
  return strategyIdsOf(trade).map(id => names.get(id) ?? '未知策略');
}

// Each trade contributes once to each linked strategy, and once to the unfiltered total.
// Strategy rows deliberately overlap; they must never be summed into account totals.
export function strategyBreakdown(trades, strategies) {
  const catalog = new Map(strategies.map(s => [s.id, s]));
  const groups = new Map();
  for (const trade of trades) {
    if (trade.deleted_at) continue;
    const ids = strategyIdsOf(trade);
    for (const id of ids.length ? ids : [null]) {
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(trade);
    }
  }
  return [...groups].map(([id, rows]) => {
    const strategy = catalog.get(id);
    return {
      id, name: id === null ? '未分类' : strategy?.name ?? '未知策略',
      inactive: Boolean(strategy && (strategy.is_active === false || strategy.deleted_at)),
      count: rows.length, ...tradeStatistics(rows),
    };
  }).sort((a, b) => Number(a.id === null) - Number(b.id === null) || b.count - a.count || a.name.localeCompare(b.name, 'zh-CN') || String(a.id).localeCompare(String(b.id)));
}

// Each trade belongs to exactly one symbol; strategy groups can overlap.
export function symbolBreakdown(trades) {
  const groups = new Map();
  for (const trade of trades) {
    if (trade.deleted_at) continue;
    if (!groups.has(trade.symbol_code)) groups.set(trade.symbol_code, []);
    groups.get(trade.symbol_code).push(trade);
  }
  return [...groups].sort(([a],[b]) => a.localeCompare(b)).map(([symbol, rows]) => ({
    symbol, count: rows.length, ...tradeStatistics(rows),
  }));
}

export function shiftMonth(month, offset) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export function calendarDays(month) {
  const first = new Date(month + '-01T00:00:00Z');
  const count = Math.round((Date.parse(shiftMonth(month, 1) + '-01T00:00:00Z') - +first) / dayMs);
  return {
    padding: (first.getUTCDay() + 6) % 7,
    days: Array.from({ length: count }, (_, i) => dayKey(+first + i * dayMs)),
  };
}
