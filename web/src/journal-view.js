import { tradeDay } from './analytics.js';
import { serverInput } from './metrics.js';

export const journalModes = { backtest: '回测', live: '实盘' };
export const liveRanges = { day: '今日', month: '本月', year: '本年' };

export function livePeriod(day, range) {
  const length = { day: 10, month: 7, year: 4 }[range];
  return day.slice(0, length);
}

export function livePeriodOptions(today, trades, cash, range) {
  const period = day => livePeriod(day, range);
  const keys = new Set([period(today)]);
  for (const trade of trades) {
    const day = tradeDay(trade);
    if (day) keys.add(period(day));
  }
  for (const flow of cash) {
    const day = serverInput(flow.occurred_at).slice(0, 10);
    if (day) keys.add(period(day));
  }
  return [...keys].sort((a,b) => b.localeCompare(a));
}

export function backtestProgress(cycle, confirmed, entries = []) {
  const target = cycle?.backtest_trade_target;
  const pending = entries.filter(entry => !entry.attachmentOnly && entry.payload.cycle_id === cycle?.id).length;
  return {
    target,
    confirmed,
    pending,
    canAdd: cycle?.status === 'active' && (!target || confirmed + pending < target),
    canSeal: cycle?.status === 'active' && (!target || confirmed === target),
  };
}
