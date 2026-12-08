import {usdCents} from './metrics.js';

// Use the original amounts, never planned_rr, a moved stop or rounded r_multiple.
export function winningRatio(trade){
  if(trade.deleted_at || trade.initial_risk_amount==null || trade.final_net_pnl==null)return null;
  const profit=usdCents(trade.final_net_pnl),risk=usdCents(trade.initial_risk_amount);
  return profit>0 && risk>0 ? profit/risk : null;
}

export function winningRatios(trades){
  const values=trades.map(winningRatio).filter(x=>x!==null).sort((a,b)=>a-b);
  const count=values.length;
  if(!count)return {count,mean:null,median:null,max:null};
  // Compensated sum keeps small wins when a large outlier is present.
  let sum=0,error=0;
  for(const value of values){
    const y=value-error,next=sum+y;
    error=(next-sum)-y;
    sum=next;
  }
  const mid=Math.floor(count/2);
  return {count,mean:sum/count,median:count%2?values[mid]:(values[mid-1]+values[mid])/2,max:values[count-1]};
}

const decimal=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false});
export const ratioText=value=>value==null?'—':decimal.format(value)+':1';
