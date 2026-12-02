import {tradeDay,periodKey,groupTrades,strategyIdsOf} from './analytics.js';
import {tradeSequence,fromCents} from './metrics.js';
// View-only helpers. Existing metrics and final_net_pnl remain authoritative.
export function filterAnalytics(trades,{cycle,scope='cycle',from='',to='',symbol='',direction='',strategies=[]}={}){
 return trades.filter(t=>!t.deleted_at&&(scope!=='cycle'||t.cycle_id===cycle)
   &&(scope!=='date'||(tradeDay(t)&&(!from||tradeDay(t)>=from)&&(!to||tradeDay(t)<=to)))
   &&(!symbol||t.symbol_code===symbol)&&(!direction||t.direction===direction)
   &&(!strategies.length||strategies.some(id=>id==='none'?!strategyIdsOf(t).length:strategyIdsOf(t).includes(id))));
}
export function analysisSeries(trades,period){
 const groups=groupTrades(trades,period);
 const ordered=tradeSequence(trades.filter(t=>tradeDay(t)));
 const details=new Map();let before=0,beforeDrawdown=0;
 for(const p of ordered){
   const t=p.trade,key=periodKey(tradeDay(t),period);
   const row=details.get(key)??{key,trades:[],before,beforeDrawdown,drawdown:0};
   row.cumulative=fromCents(p.net);row.drawdown=fromCents(p.drawdown);
   before=row.cumulative;beforeDrawdown=row.drawdown;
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
