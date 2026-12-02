import {calendarDays,groupTrades,tradeDay,tradeStatistics} from './analytics.js';

// Calendar is a presentation projection of existing net P&L metrics, by MT5 close date.
export function calendarMonth(trades,month){
 const rows=trades.filter(t=>!t.deleted_at&&tradeDay(t).startsWith(month+'-'));
 const daily=groupTrades(rows,'day');
 const groups=new Map(daily.map(g=>[g.key,g]));
 const maximum=daily.reduce((n,g)=>Math.max(n,Math.abs(g.net)),0);
 const stats=tradeStatistics(rows);
 return {...calendarDays(month),rows,groups,stats,
   count:rows.length,profitDays:daily.filter(g=>g.net>0).length,lossDays:daily.filter(g=>g.net<0).length,
   flatDays:daily.filter(g=>g.net===0).length,
   maximum};
}
export function calendarYear(trades,year){
 return Array.from({length:12},(_,i)=>{
   const month=year+'-'+String(i+1).padStart(2,'0');
   return {month,...calendarMonth(trades,month)};
 });
}
export function calendarTone(group,max){
 if(!group)return 'no-trade';
 if(group.net===0)return 'flat-day';
 const strength=max?Math.abs(group.net)/max:0;
 return (group.net>0?'gain-day':'loss-day')+' heat-'+(strength>2/3?3:strength>1/3?2:1);
}
