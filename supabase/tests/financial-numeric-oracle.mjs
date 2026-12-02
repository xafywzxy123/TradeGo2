import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {aggregateTrades,curves,tradeSequence,usdCents} from '../../web/src/metrics.js';
import {tradeStatistics,groupTrades} from '../../web/src/analytics.js';
import {reportAnalysis} from '../../web/src/report-analysis.js';
import {analysisSeries} from '../../web/src/analytics-view.js';
import {performance} from 'node:perf_hooks';
import {dashboardDays} from '../../web/src/dashboard.js';

if(process.env.TRADEGO_ISOLATED_REPLAY!=='1'||process.env.PGHOST!=='127.0.0.1'||process.env.PGPORT!=='54322'||process.env.PGUSER!=='postgres'||process.env.PGDATABASE!=='postgres')throw Error('Requires disposable local replay');
const sql=readFileSync(new URL('./financial-numeric-oracle.sql',import.meta.url),'utf8');
const result=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p','54322','-U','postgres','-d','postgres'],{
 input:'BEGIN READ ONLY; SET LOCAL statement_timeout=30000; '+sql+' ROLLBACK;',encoding:'utf8',timeout:45000,maxBuffer:16*1024*1024,
 env:{PATH:process.env.PATH,PGPASSWORD:'postgres',PGCONNECT_TIMEOUT:'5'}
});
assert.equal(result.status,0,'local SQL oracle failed: '+(result.stderr??''));
const cases=JSON.parse(result.stdout);
assert.equal(cases.length,11);
assert.equal(new Set(cases.map(c=>c.name)).size,11);
const ratio=(a,b,label)=>{
 if(b===null||b==='Infinity')return assert.equal(a,b===null?null:Infinity,label);
 assert.ok(Number.isFinite(a)&&Math.abs(a-Number(b))<=Math.max(1,Math.abs(Number(b)))*1e-12,label);
};
for(const c of cases){
 const started=performance.now();
 const rows=c.trades.filter(t=>!t.deleted_at),e=c.expected,s=tradeStatistics(rows),a=aggregateTrades(rows);
 for(const k of ['wins','losses','breakeven'])assert.equal(s[k],e[k],c.name+' '+k);
 assert.equal(rows.length,e.count);assert.equal(rows.filter(t=>t.r_multiple!=null).length,e.rCount);
 for(const k of ['net','drawdown'])assert.equal(usdCents(s[k]),usdCents(e[k]),c.name+' '+k);
 assert.equal(a.profit,usdCents(e.profit));assert.equal(a.loss,usdCents(e.loss));
 for(const k of ['winRate','profitFactor','averageWin','averageLoss','payoffRatio','expectancy','meanR'])ratio(s[k],e[k],c.name+' '+k);
 assert.equal(usdCents(curves(c.initial,rows,c.cash).at(-1).equity),usdCents(e.equity),c.name+' equity');
 const actual=tradeSequence(rows).map(p=>[p.trade.id,p.net,p.drawdown]);
 assert.deepEqual(actual,e.sequence.map(([id,n,d])=>[id,usdCents(n),usdCents(d)]),c.name+' sequence');
 assert.deepEqual(tradeSequence([...rows].reverse()).map(p=>[p.trade.id,p.net,p.drawdown]),actual,c.name+' reversed order');
 assert.deepEqual(dashboardDays(c.initial,rows,c.cash).map(d=>[d.day,usdCents(d.pnl),usdCents(d.equity)]),e.dated.map(([day,n,v])=>[day,usdCents(n),usdCents(v)]),c.name+' dated');
 if(c.name==='stress_10000'){
  assert.equal(c.trades.length,10000);assert.equal(rows.length,9231);assert.equal(c.cash.length,120);
  const months=e.months.map(([key,count,net])=>[key,count,usdCents(net)]);
  assert.ok(months.length>30);
  assert.deepEqual(groupTrades(rows,'month').map(g=>[g.key,g.count,usdCents(g.net)]),months);
  assert.deepEqual(analysisSeries(rows,'month').map(g=>[g.key,g.count,usdCents(g.net)]),months.slice(-30));
  const cycle={id:'stress',initial_capital:c.initial,status:'active'};
  const report=reportAnalysis(c.trades.map(t=>({...t,cycle_id:cycle.id})),{cycle,cash:c.cash.map(f=>({...f,cycle_id:cycle.id}))});
  assert.equal(usdCents(report.capital.ending),usdCents(e.equity));
  assert.deepEqual(report.monthly.map(g=>[g.key,g.count,usdCents(g.net)]),months.slice(-30));
  assert.equal(report.undatedCount,rows.filter(t=>!t.closed_at).length);
  assert.equal(report.drawdown,null,'unknown chronology must not pretend to be actual drawdown');
  console.log('PASS: 10000 SQL fixtures, 9231 live, 120 cash flows, monthly group/report reconciliation; elapsed JS '+Math.round(performance.now()-started)+' ms');
 }
 console.log('PASS: independent PostgreSQL numeric oracle '+c.name+' ('+rows.length+' active fixture trades)');
}
const mixed=cases.find(c=>c.name==='mixed').expected;
assert.equal(usdCents(mixed.net),4000);assert.equal(usdCents(mixed.equity),16000);assert.equal(Number(mixed.profitFactor),5);
assert.deepEqual(cases.find(c=>c.name==='round_r').trades.map(t=>[t.id,t.r_multiple]).sort(),[['a','0.0313'],['b','-0.0313'],['c','0.3333']]);
console.log('PASS: 11 independent SQL scenarios; exact cents, R rounding, sequence, ratios and real-date curves');
