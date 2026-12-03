const quoteDigits = { XAUUSD: 2, BTCUSD: 2, ETHUSD: 1 };

// Positive movement is in the trade's direction. The trade's net P&L is recorded separately.
export function tradePriceMovement({symbol_code, direction, open_price, close_price}) {
  if (!Object.hasOwn(quoteDigits, symbol_code) || !['long','short'].includes(direction)) return null;
  const open = Number(open_price), close = Number(close_price);
  if (!Number.isFinite(open) || !Number.isFinite(close) || open <= 0 || close <= 0) return null;

  const digits = quoteDigits[symbol_code];
  const scale = 10 ** digits;
  const openTicks = Math.round(open * scale), closeTicks = Math.round(close * scale);
  if (!Number.isSafeInteger(openTicks) || !Number.isSafeInteger(closeTicks)) return null;
  const points = direction === 'long' ? closeTicks - openTicks : openTicks - closeTicks;
  const sign = points > 0 ? '+' : '';
  return { difference: sign + (points / scale).toFixed(digits), points: sign + String(points) };
}
