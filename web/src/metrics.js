export const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const money = value => currency.format(Number(value));

// Within this conservative bound, both integer arithmetic and Number USD presentation
// preserve a distinct cent. PostgreSQL numeric(18,2) permits larger values, which
// must not be silently rounded in the browser. This is a calculation guard, not a DB cap.
export const MAX_SAFE_UNITS = 2**52-1;
export class FinancialDataError extends Error {
  constructor(message='金额或统计值超出安全精度范围，已停止显示统计；原始记录未删除。'){
    super(message);this.name='FinancialDataError';
  }
}
function checkedUnits(n){
  if(!Number.isSafeInteger(n)||Math.abs(n)>MAX_SAFE_UNITS)throw new FinancialDataError();
  return n===0?0:n;
}
function fixedUnits(value,scale){
  if(typeof value!=='string'&&typeof value!=='number')throw new FinancialDataError('无效的金额或R值，已停止计算。');
  const match=String(value).trim().match(/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/);
  if(!match)throw new FinancialDataError('金额或R值必须为有效十进制数字。');
  const fraction=match[3]??match[4]??'';
  if(fraction.length>scale&&/[^0]/.test(fraction.slice(scale)))throw new FinancialDataError('金额或R值的小数位数超出允许精度。');
  const digits=(match[2]??'0')+fraction.slice(0,scale).padEnd(scale,'0');
  const units=BigInt(digits)*(match[1]==='-'?-1n:1n);
  if(units>BigInt(MAX_SAFE_UNITS)||units< -BigInt(MAX_SAFE_UNITS))throw new FinancialDataError();
  return Number(units);
}
export const usdCents=value=>fixedUnits(value,2);
export const addCents=(a,b)=>checkedUnits(checkedUnits(a)+checkedUnits(b));
export const fromCents=n=>checkedUnits(n)/100;
export const sumCents=values=>values.reduce(addCents,0);
export function cashCents(flow){
  if(!['deposit','withdrawal','adjustment'].includes(flow.type))throw new FinancialDataError('资金流水类型无效。');
  const amount=usdCents(flow.amount);
  if(amount===0||(flow.type!=='adjustment'&&amount<0))throw new FinancialDataError('资金流水金额无效。');
  return flow.type==='withdrawal'?-amount:amount;
}
export const cashDelta=flow=>fromCents(cashCents(flow));

function instant(value){
  const ms=Date.parse(value);
  if(!Number.isFinite(ms))return [-Infinity,0];
  // Date.parse keeps milliseconds; retain the remaining PostgreSQL microseconds.
  const frac=String(value).match(/\.(\d+)(?=Z$|[+-]\d{2}:?\d{2}$)/i)?.[1]??'';
  return [ms,Number(frac.padEnd(6,'0').slice(3,6))||0];
}
function compareTime(a,b){
  const x=instant(a),y=instant(b);
  return x[0]<y[0]?-1:x[0]>y[0]?1:x[1]-y[1];
}
const compareId=(a,b)=>String(a??'')<String(b??'')?-1:String(a??'')>String(b??'')?1:0;
// The legacy creation-time fallback is retained ONLY for the provisional sequence
// metric; real date projections must filter missing closed_at before calling this.
export function compareTrades(a,b){
  return compareTime(a.closed_at??a.created_at,b.closed_at??b.created_at)||
    compareTime(a.created_at,b.created_at)||compareId(a.id,b.id);
}
export function tradeSequence(trades){
  let net=0,peak=0;
  return [...trades].sort(compareTrades).map(trade=>{
    net=addCents(net,usdCents(trade.final_net_pnl));peak=Math.max(peak,net);
    return {trade,net,drawdown:addCents(peak,-net)};
  });
}
export function aggregateTrades(trades){
  let wins=0,losses=0,profit=0,loss=0,r=0n,rCount=0;
  for(const trade of trades){
    const pnl=usdCents(trade.final_net_pnl);
    if(pnl>0){wins++;profit=addCents(profit,pnl);}
    if(pnl<0){losses++;loss=addCents(loss,-pnl);}
    if(trade.r_multiple!=null){r+=BigInt(fixedUnits(trade.r_multiple,4));rCount++;}
  }
  return {profit,loss,wins,losses,net:fromCents(addCents(profit,-loss)),
    winRate:trades.length?wins/trades.length:null,
    profitFactor:loss?profit/loss:profit?Infinity:null,
    meanR:rCount?Number(r)/10000/rCount:null};
}
export function summarize(trades){
  const {profit,loss,...summary}=aggregateTrades(trades);
  return summary;
}
export function curveSeries(initial,trades,cash){
  const events=[...trades.map(trade=>({at:trade.closed_at??trade.created_at,trade,pnl:usdCents(trade.final_net_pnl),flow:0})),
    ...cash.map(c=>({at:c.occurred_at,cash:c,pnl:0,flow:cashCents(c)}))];
  events.sort((a,b)=>compareTime(a.at,b.at)||
    (a.trade&&b.trade?compareTrades(a.trade,b.trade):a.cash&&b.cash?compareTime(a.cash.created_at,b.cash.created_at)||compareId(a.cash.id,b.cash.id):a.trade?-1:1));
  let trading=usdCents(initial),equity=trading,net=0;
  const points=[{trading,equity,net}];
  for(const {pnl,flow} of events){
    net=addCents(net,pnl);trading=addCents(trading,pnl);equity=addCents(equity,addCents(pnl,flow));
    points.push({trading,equity,net});
  }
  return {events,points};
}
export function curves(initial,trades,cash){
  return curveSeries(initial,trades,cash).points.map(p=>({trading:fromCents(p.trading),equity:fromCents(p.equity)}));
}
// Fail closed before displaying a partially rounded workspace. Bound every subset
// by absolute transaction totals plus the largest opening balance; this conservative
// guard can reject extreme datasets even if their net balance happens to be small.
export function assertFinancialWorkspace({account,cycles,trades,cash}){
  let opening=Math.abs(usdCents(account.initial_capital)),absolute=0;
  for(const c of cycles){
    opening=Math.max(opening,Math.abs(usdCents(c.initial_capital)));
    if(c.ending_capital!=null)usdCents(c.ending_capital);
  }
  for(const t of trades){
    const pnl=usdCents(t.final_net_pnl);
    if(t.initial_risk_amount!=null)usdCents(t.initial_risk_amount);
    if(t.r_multiple!=null)fixedUnits(t.r_multiple,4);
    if(!t.deleted_at)absolute=addCents(absolute,Math.abs(pnl));
  }
  for(const f of cash){
    const delta=cashCents(f);
    if(!f.deleted_at)absolute=addCents(absolute,Math.abs(delta));
  }
  addCents(opening,absolute);
}

export function serverInput(value) {
  if (!value) return '';
  return new Date(Date.parse(value) + 7200000).toISOString().slice(0, 16);
}

export function serverTime(value) {
  return value ? new Date(value + ':00+02:00').toISOString() : null;
}
