export const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const money = value => currency.format(Number(value));
const cents = value => Math.round(Number(value) * 100);

export function summarize(trades) {
  let wins = 0;
  let losses = 0;
  let profit = 0;
  let loss = 0;
  let r = 0;
  let rCount = 0;
  for (const trade of trades) {
    const pnl = cents(trade.final_net_pnl);
    if (pnl > 0) { wins++; profit += pnl; }
    if (pnl < 0) { losses++; loss -= pnl; }
    if (trade.r_multiple != null) { r += Number(trade.r_multiple); rCount++; }
  }
  return {
    wins, losses, net: (profit - loss) / 100,
    winRate: trades.length ? wins / trades.length : null,
    profitFactor: loss ? profit / loss : profit ? Infinity : null,
    meanR: rCount ? r / rCount : null,
  };
}

export const cashDelta = flow => Number(flow.amount) * (flow.type === 'withdrawal' ? -1 : 1);

export function curves(initial, trades, cash) {
  const tradeEvents = trades.map(t => ({
    at: t.closed_at ?? t.created_at, pnl: cents(t.final_net_pnl), flow: 0,
  }));
  const cashEvents = cash.map(c => ({
    at: c.occurred_at, pnl: 0, flow: cents(cashDelta(c)),
  }));
  const events = [...tradeEvents, ...cashEvents].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let trading = cents(initial);
  let equity = trading;
  const points = [{ trading: trading / 100, equity: equity / 100 }];
  for (const { pnl, flow } of events) {
    trading += pnl;
    equity += pnl + flow;
    points.push({ trading: trading / 100, equity: equity / 100 });
  }
  return points;
}

export function serverInput(value) {
  if (!value) return '';
  return new Date(Date.parse(value) + 7200000).toISOString().slice(0, 16);
}

export function serverTime(value) {
  return value ? new Date(value + ':00+02:00').toISOString() : null;
}
