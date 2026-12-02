import { curves, serverInput } from './metrics.js';

// Real date projections exclude undated trades, never substitute record creation time.
// Full account balance remains calculated separately from ALL non-deleted trades.
export function dashboardDays(initial,trades,cash) {
  const dated=trades.filter(t=>!t.deleted_at&&t.closed_at&&Number.isFinite(Date.parse(t.closed_at)));
  const datedCash=cash.filter(c=>!c.deleted_at&&c.occurred_at&&Number.isFinite(Date.parse(c.occurred_at)));
  const events=[...dated.map(t=>({at:t.closed_at,trade:t})),...datedCash.map(c=>({at:c.occurred_at}))];
  events.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const points=curves(initial,dated,datedCash);
  const byDay=new Map();
  events.forEach((event,i)=>{
    if(!event.at||!Number.isFinite(Date.parse(event.at)))return;
    const day=serverInput(event.at).slice(0,10);
    const row=byDay.get(day)??{day,trades:[],beforePnl:Math.round((points[i].trading-points[0].trading)*100)/100,beforeEquity:points[i].equity};
    row.pnl=Math.round((points[i+1].trading-points[0].trading)*100)/100;
    row.equity=points[i+1].equity;
    if(event.trade)row.trades.push(event.trade);
    byDay.set(day,row);
  });
  return [...byDay.values()];
}
export function dashboardWindow(rows,range) {
  if(!rows.length||range==='all')return rows;
  const days={week:7,month:30,quarter:90}[range]??7;
  const anchor=Date.parse(rows.at(-1).day+'T00:00:00Z');
  const cutoff=new Date(anchor-(days-1)*86400000).toISOString().slice(0,10);
  return rows.filter(r=>r.day>=cutoff);
}
