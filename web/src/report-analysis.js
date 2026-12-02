// Financial report projections share the existing integer-cent engine.
// Only a complete single cycle has a capital base; no synthetic cross-cycle equity.
import {usdCents,fromCents,addCents,sumCents,cashCents,tradeSequence} from './metrics.js';
import {dashboardDays} from './dashboard.js';
import {tradeStatistics,groupTrades} from './analytics.js';
import {chronologyStats} from './chronology.js';
import {behaviorStats} from './analytics-view.js';
const validDate=v=>Boolean(v&&Number.isFinite(Date.parse(v)));
export function reportAnalysis(trades,{cycle=null,cash=[]}={}){
 const live=trades.filter(t=>!t.deleted_at);
 const stats=tradeStatistics(live),sequence=tradeSequence(live);
 const chronological=chronologyStats(live,{initial:cycle?.initial_capital??null,completeCycle:Boolean(cycle)});
 const undated=live.filter(t=>!validDate(t.closed_at));
 const undatedNet=fromCents(sumCents(undated.map(t=>usdCents(t.final_net_pnl))));
 const dated=live.filter(t=>validDate(t.closed_at));
 const monthly=groupTrades(dated,'month');
 const result={stats,chronological,undatedCount:undated.length,undatedNet,
  pnl:[0,...sequence.map(p=>fromCents(p.net))],
  drawdown:chronological.reason?null:[0,...sequence.map(p=>fromCents(p.drawdown))],
  monthly:monthly.slice(-30),monthCount:monthly.length,behavior:behaviorStats(live),
  direction:['long','short'].map(direction=>{const rows=live.filter(t=>t.direction===direction);return {direction,count:rows.length,...tradeStatistics(rows)};}),
  capital:null};
 if(!cycle)return result;
 if(live.some(t=>t.cycle_id!==cycle.id))throw Error('报告包含其他周期交易，不能计算资金对账。');
 const flows=cash.filter(c=>!c.deleted_at&&c.cycle_id===cycle.id);
 const sumType=type=>sumCents(flows.filter(c=>c.type===type).map(c=>usdCents(c.amount)));
 const initial=usdCents(cycle.initial_capital),deposit=sumType('deposit'),withdrawal=sumType('withdrawal'),adjustment=sumType('adjustment');
 const netCash=sumCents(flows.map(cashCents)),trading=addCents(initial,usdCents(stats.net)),ending=addCents(trading,netCash);
 if(cycle.status==='archived'&&(cycle.ending_capital==null||usdCents(cycle.ending_capital)!==ending))throw Error('封存周期结束资金与交易及资金流水对账不一致，已停止生成报告。');
 const missingCash=flows.filter(c=>!validDate(c.occurred_at));
 const days=dashboardDays(cycle.initial_capital,live,flows);
 const daily=[{day:'起点',trading:fromCents(initial),equity:fromCents(initial)},...days.map(d=>({day:d.day,trading:fromCents(addCents(initial,usdCents(d.pnl))),equity:d.equity}))];
 const datedEnding=daily.at(-1).equity;
 const omittedNet=addCents(usdCents(undatedNet),sumCents(missingCash.map(cashCents)));
 if(addCents(usdCents(datedEnding),omittedNet)!==ending)throw Error('日期曲线与周期资金对账不一致，已停止生成报告。');
 result.capital={initial:fromCents(initial),ending:fromCents(ending),trading:fromCents(trading),archived:cycle.status==='archived',
  deposit:fromCents(deposit),withdrawal:fromCents(withdrawal),adjustment:fromCents(adjustment),netCash:fromCents(netCash),
  datedEnding,omittedNet:fromCents(omittedNet),missingCashCount:missingCash.length,daily};
 return result;
}
