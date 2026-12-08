export function holdingDuration({ opened_at, closed_at }) {
  if (!opened_at || !closed_at) return null;
  const duration = Date.parse(closed_at) - Date.parse(opened_at);
  return Number.isFinite(duration) && duration >= 0 ? duration : null;
}

export function averageHoldingDuration(trades) {
  let total = 0;
  let count = 0;
  for (const trade of trades) {
    if (trade.deleted_at) continue;
    const duration = holdingDuration(trade);
    if (duration === null) continue;
    total += duration;
    count += 1;
  }
  return { duration: count ? total / count : null, durationCount: count };
}

export function formatHoldingDuration(duration) {
  if (duration === null) return '—';
  if (duration === 0) return '0 秒';
  if (duration < 1000) return '不足 1 秒';

  let seconds = Math.floor(duration / 1000);
  const parts = [];
  for (const [unit, size] of [['天', 86400], ['小时', 3600], ['分', 60], ['秒', 1]]) {
    const amount = Math.floor(seconds / size);
    if (amount) parts.push(amount + ' ' + unit);
    seconds %= size;
  }
  return parts.join(' ');
}
