import {compareTrades,tradeSequence,usdCents,fromCents,addCents} from './metrics.js';

// Proposed conservative chronology convention: no fabricated order. A timestamp
// identifies an instant including the remaining PostgreSQL microseconds.
function closeKey(value){
 const ms=Date.parse(value);
 if(!value||!Number.isFinite(ms))return null;
 const tail=(String(value).match(/\.(\d+)(?=Z$|[+-]\d{2}:?\d{2}$)/i)?.[1]??'').padEnd(6,'0').slice(3,6);
 return ms+':'+tail;
}
export function chronologyStats(trades,{initial=null,completeCycle=false}={}){
 const live=trades.filter(t=>!t.deleted_at);
 const keys=live.map(t=>closeKey(t.closed_at));
 const known=keys.filter(k=>k!==null);
 const missing=live.length-known.length,tied=known.length-new Set(known).size;
 const cycles=new Set(live.map(t=>t.cycle_id).filter(Boolean));
 const reason=!live.length?'empty':missing?'missing':tied?'tied':cycles.size>1?'multiple_cycles':null;
 const result={count:live.length,missing,tied,reason,maxDrawdown:null,maxDrawdownRate:null,
   percentReason:reason??(!completeCycle||initial==null?'scope':null),
   longestWin:null,longestLoss:null,current:null,currentCount:null,rCount:live.filter(t=>t.r_multiple!=null).length};
 if(reason)return result;
 let wins=0,losses=0,longestWin=0,longestLoss=0,maxDrawdown=0;
 let peak=null,opening=null,maxRate=null;
 if(completeCycle&&initial!=null){
  opening=usdCents(initial);
  if(opening>0){peak=opening;maxRate=0;}
  else result.percentReason='nonpositive_initial';
 }
 for(const p of tradeSequence(live)){
  const pnl=usdCents(p.trade.final_net_pnl);
  if(pnl>0){wins++;losses=0;}
  else if(pnl<0){losses++;wins=0;}
  else{wins=0;losses=0;}
  longestWin=Math.max(longestWin,wins);longestLoss=Math.max(longestLoss,losses);
  maxDrawdown=Math.max(maxDrawdown,p.drawdown);
  if(peak!==null){
   const balance=addCents(opening,p.net);
   peak=Math.max(peak,balance);
   // Absolute and relative maxima can occur at different trades. A negative
   // balance may produce a drawdown over 100%; never clamp it.
   maxRate=Math.max(maxRate,addCents(peak,-balance)/peak);
  }
 }
 return {...result,maxDrawdown:fromCents(maxDrawdown),maxDrawdownRate:maxRate,longestWin,longestLoss,
  current:wins?'win':losses?'loss':'flat',currentCount:wins||losses||0};
}
export const chronologyReason=reason=>({
 empty:'没有交易',missing:'有交易未填写有效平仓时间',tied:'有交易平仓时间完全相同，实际先后无法确定',
 multiple_cycles:'包含多个周期，不拼接交易顺序',scope:'仅完整单一周期可计算百分比',
 nonpositive_initial:'周期初始资金不大于零',}[reason]??'');
export const percentText=value=>value==null?'—':(value*100).toFixed(2)+'%';
export const streakText=s=>s.current==null?'—':s.current==='flat'?'无连续盈亏':(s.current==='win'?'连盈 ':'连亏 ')+s.currentCount+' 笔';
