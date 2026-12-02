import {tradeDay,periodKey,groupTrades,strategyIdsOf} from './analytics.js';
// View-only helpers. Existing metrics and final_net_pnl remain authoritative.
export function filterAnalytics(trades,{cycle,scope='cycle',from='',to='',symbol='',direction='',strategies=[]}={}){
 return trades.filter(t=>!t.deleted_at&&(scope!=='cycle'||t.cycle_id===cycle)
   &&(scope!=='date'||((from||to)?tradeDay(t)&&(!from||tradeDay(t)>=from)&&(!to||tradeDay(t)<=to):true))
   &&(!symbol||t.symbol_code===symbol)&&(!direction||t.direction===direction)
   &&(!strategies.length||strategies.some(id=>id==='none'?!strategyIdsOf(t).length:strategyIdsOf(t).includes(id))));
}
export function analysisSeries(trades,period){
 const groups=groupTrades(trades,period);
 const ordered=trades.filter(t=>tradeDay(t)).sort((a,b)=>Date.parse(a.closed_at)-Date.parse(b.closed_at)||Date.parse(a.created_at??a.closed_at)-Date.parse(b.created_at??b.closed_at)||String(a.id??'').localeCompare(String(b.id??'')));
 const details=new Map();let cents=0,peak=0;
 for(const t of ordered){
   const key=periodKey(tradeDay(t),period);
   const row=details.get(key)??{key,trades:[],before:cents/100,beforeDrawdown:(peak-cents)/100,drawdown:0};
   cents+=Math.round(Number(t.final_net_pnl)*100);peak=Math.max(peak,cents);
   row.cumulative=cents/100;row.drawdown=(peak-cents)/100;
   row.trades.push(t);details.set(key,row);
 }
 return groups.map(g=>({...g,...details.get(g.key)})).slice(-30);
}
export function behaviorStats(trades){
 const durations=trades.filter(t=>t.opened_at&&t.closed_at).map(t=>Date.parse(t.closed_at)-Date.parse(t.opened_at)).filter(n=>Number.isFinite(n)&&n>=0);
 const values=trades.map(t=>Number(t.final_net_pnl));
 return {duration:durations.length?durations.reduce((a,b)=>a+b,0)/durations.length:null, durationCount:durations.length,
 best:values.length?values.reduce((a,b)=>Math.max(a,b)):null,worst:values.length?values.reduce((a,b)=>Math.min(a,b)):null};
}
