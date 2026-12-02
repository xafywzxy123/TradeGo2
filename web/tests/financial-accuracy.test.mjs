import assert from 'node:assert/strict';
import {test} from 'node:test';
import {summarize,curves,serverInput,usdCents,fromCents,addCents,MAX_SAFE_UNITS,tradeSequence,compareTrades,assertFinancialWorkspace,FinancialDataError} from '../src/metrics.js';
import {tradeStatistics,groupTrades,strategyBreakdown,symbolBreakdown} from '../src/analytics.js';
import {dashboardDays} from '../src/dashboard.js';
import {analysisSeries,filterAnalytics} from '../src/analytics-view.js';
import {calendarMonth} from '../src/calendar-view.js';
import {assertCycleSealReady} from '../src/offline.js';

// Independent hand-calculated fixture: 4 trades + 3 non-trade cash events.
// The existing win-rate convention and USD drawdown are retained pending final confirmation.
const rows=[30,-10,0,20].map((p,i)=>({
 id:String(i),cycle_id:'cycle',symbol_code:i===1?'BTCUSD':'XAUUSD',
 final_net_pnl:p,closed_at:'2026-12-0'+(i+1)+'T12:00:00Z',
 created_at:'2026-12-05T00:00:00Z',r_multiple:[3,-1,0,null][i],
 strategy_ids:i===0?['s1','s2']:[],
}));
const flows=[{type:'deposit',amount:40,occurred_at:'2026-12-01T13:00:00Z'},
 {type:'withdrawal',amount:15,occurred_at:'2026-12-02T13:00:00Z'},
 {type:'adjustment',amount:-5,occurred_at:'2026-12-03T13:00:00Z'}];
test('independent hand-calculated USD fixture, exact totals and ratios across modules',()=>{
 const s=tradeStatistics(rows);
 assert.equal(s.net,40);assert.equal(s.wins,2);assert.equal(s.losses,1);assert.equal(s.breakeven,1);
 assert.equal(s.winRate,.5);assert.equal(s.profitFactor,5);assert.equal(s.averageWin,25);
 assert.equal(s.averageLoss,10);assert.equal(s.payoffRatio,2.5);assert.equal(s.expectancy,10);
 assert.equal(s.meanR,2/3);assert.equal(s.drawdown,10);
 assert.deepEqual(curves(100,rows,flows).at(-1),{trading:140,equity:160});
 assert.equal(dashboardDays(100,rows,flows).at(-1).equity,160);
 assert.equal(dashboardDays(100,rows,flows).at(-1).pnl,40);
 assert.equal(calendarMonth(rows,'2026-12').stats.net,40);
 assert.equal(analysisSeries(rows,'month')[0].cumulative,40);
 assert.equal(groupTrades(rows,'day').reduce((n,g)=>n+g.net,0),40);
 assert.equal(symbolBreakdown(rows).reduce((n,g)=>n+g.net,0),40);
 assert.equal(strategyBreakdown(rows,[]).filter(g=>g.id).length,2);
 assert.equal(filterAnalytics(rows,{scope:'all',strategies:['s1','s2']}).length,1);
});
test('empty, only wins, only losses, breakeven, and missing R are distinct',()=>{
 assert.equal(summarize([]).winRate,null);assert.equal(summarize([]).profitFactor,null);
 assert.equal(summarize([rows[0]]).profitFactor,Infinity);assert.equal(summarize([rows[1]]).profitFactor,0);
 assert.equal(summarize([rows[2]]).profitFactor,null);assert.equal(summarize([rows[2]]).meanR,0);
 assert.equal(summarize([rows[3]]).meanR,null);
 assert.equal(tradeStatistics([rows[1]]).drawdown,10);
});
test('10,000 fractional-dollar records accumulate in cents, not repeated float additions',()=>{
 const many=Array.from({length:10000},(_,i)=>({id:String(i),final_net_pnl:i%2?'0.03':'-0.01',created_at:'2026-12-01T00:00:00Z'}));
 assert.equal(summarize(many).net,100);assert.equal(summarize(many).profitFactor,3);
 assert.equal(curves(0,many,[]).at(-1).equity,100);
});
test('missing close date never appears on daily curves, date filters or calendar; full balance retains it',()=>{
 const undated={...rows[0],id:'unknown',closed_at:null,created_at:'2026-11-30T23:30:00Z',final_net_pnl:7};
 const deleted={...rows[1],id:'deleted',deleted_at:'2026-12-03T00:00:00Z',final_net_pnl:999};
 const set=[...rows,undated];
 assert.equal(tradeStatistics(set).net,47);
 assert.equal(curves(100,set,flows).at(-1).equity,167);
 const dated=dashboardDays(100,[...set,deleted],flows);
 assert.equal(dated.at(-1).equity,160);assert.equal(dated.at(-1).pnl,40);
 assert.ok(!dated.flatMap(r=>r.trades).some(t=>t.id==='unknown'||t.id==='deleted'));
 assert.deepEqual(dashboardDays(100,[undated],[]),[]);
 assert.equal(calendarMonth(set,'2026-12').count,4);
 assert.equal(filterAnalytics(set,{scope:'date'}).length,4);
 assert.equal(filterAnalytics(set,{scope:'all'}).length,5);
 assert.equal(analysisSeries(set,'month')[0].cumulative,40);
});
test('UTC+2 boundary and Monday grouping around a year boundary',()=>{
 const a={...rows[0],closed_at:'2026-12-31T21:59:59Z'};
 const b={...rows[1],closed_at:'2026-12-31T22:00:00Z'};
 assert.equal(serverInput(a.closed_at).slice(0,10),'2026-12-31');
 assert.equal(serverInput(b.closed_at).slice(0,10),'2027-01-01');
 assert.deepEqual(groupTrades([a,b],'year').map(x=>[x.key,x.net]),[['2026',30],['2027',-10]]);
 assert.deepEqual(groupTrades([a,b],'week').map(x=>[x.key,x.net]),[['2026-12-28',20]]);
});
test('seal rejects pending or malformed local queue and offline state',()=>{
 assert.throws(()=>assertCycleSealReady([{id:'pending'}],true),/待同步/);
 assert.throws(()=>assertCycleSealReady([],false),/联网/);
 assert.throws(()=>assertCycleSealReady(null,true),/待同步/);
 assert.doesNotThrow(()=>assertCycleSealReady([],true));
});

test('strict decimal cents rejects missing, non-finite, excess precision and unsafe values',()=>{
 for(const [v,expected] of [['0.29',29],['-0.29',-29],['.01',1],['-0.00',0],[0.07,7],['12.3400',1234]])
   assert.equal(usdCents(v),expected);
 for(const v of [null,undefined,'',true,NaN,Infinity,'NaN','1e9','0.001','45035996273704.96','9999999999999999.99'])
   assert.throws(()=>usdCents(v),FinancialDataError);
 assert.equal(usdCents('45035996273704.95'),MAX_SAFE_UNITS);
 assert.equal(usdCents(fromCents(MAX_SAFE_UNITS)),MAX_SAFE_UNITS);
 assert.throws(()=>addCents(MAX_SAFE_UNITS,1),FinancialDataError);
 assert.throws(()=>summarize([{final_net_pnl:'45035996273704.95'},{final_net_pnl:'0.01'}]),FinancialDataError);
 assert.throws(()=>summarize([{final_net_pnl:'1.00',r_multiple:'oops'}]),FinancialDataError);
});
test('large but safe initial capital does not erase a one-cent dated PnL',()=>{
 const t={...rows[0],final_net_pnl:'0.01'};
 const day=dashboardDays('35184372088832.00',[t],[])[0];
 assert.equal(day.pnl,0.01);assert.equal(usdCents(day.equity),3518437208883201);
 assert.equal(tradeStatistics([t]).net,0.01);
});
test('same-close ties are stable across reversed input; actual microseconds precede tie keys',()=>{
 const base={...rows[0],closed_at:'2026-12-01T12:00:00.000001Z',created_at:'2026-12-05T00:00:00Z'};
 const set=[{...base,id:'z',final_net_pnl:30},{...base,id:'a',final_net_pnl:-10},
   {...base,id:'0',closed_at:'2026-12-01T12:00:00.000002Z',final_net_pnl:-20}];
 assert.deepEqual([...set].sort(compareTrades).map(x=>x.id),['a','z','0']);
 assert.deepEqual(tradeSequence(set).map(p=>p.net),[-1000,2000,0]);
 assert.deepEqual(tradeSequence([...set].reverse()).map(p=>p.net),[-1000,2000,0]);
 assert.equal(tradeStatistics(set).drawdown,20);
 assert.equal(analysisSeries(set,'day')[0].drawdown,20);
 assert.deepEqual(curves(100,set,[]),curves(100,[...set].reverse(),[]));
 assert.deepEqual(dashboardDays(100,set,[])[0].trades.map(t=>t.id),['a','z','0']);
});
test('workspace safety rejects an unsafe aggregate even if individual inputs fit; leaves source intact',()=>{
 const safe={account:{initial_capital:'100.00'},cycles:[{initial_capital:'100.00'}],trades:rows,cash:flows};
 assert.doesNotThrow(()=>assertFinancialWorkspace(safe));
 const large={...safe,trades:[{final_net_pnl:'45035996273704.95'}],cash:[]};
 assert.throws(()=>assertFinancialWorkspace(large),FinancialDataError);
 assert.equal(large.trades[0].final_net_pnl,'45035996273704.95');
});

import {financialColumns} from '../src/financial-wire.js';
test('financial REST projections cast monetary columns before JSON parsing',()=>{
 for(const [table,fields] of Object.entries({accounts:['initial_capital'],cycles:['initial_capital','ending_capital'],trades:['final_net_pnl','initial_risk_amount','r_multiple'],cash:['amount']})){
  const cols=financialColumns[table].split(',');
  assert.ok(!cols.includes('*'));
  for(const field of fields){assert.ok(cols.includes(field+'::text'));assert.ok(!cols.includes(field));}
  assert.equal(new Set(cols).size,cols.length);
 }
});

import {chronologyStats,percentText,streakText} from '../src/chronology.js';
const sequenceRows=(pnls,cycle='cycle')=>pnls.map((final_net_pnl,i)=>({id:String(i),cycle_id:cycle,final_net_pnl,
 closed_at:new Date(Date.UTC(2026,11,1,12,i)).toISOString(),created_at:'2026-12-05T00:00:00Z'}));
test('relative and absolute maximum drawdown are independent and exceed 100 percent when negative',()=>{
 const s=chronologyStats(sequenceRows([-50,950,-100]),{initial:100,completeCycle:true});
 assert.equal(s.maxDrawdown,100);assert.equal(s.maxDrawdownRate,.5);
 const neg=chronologyStats(sequenceRows([-120]),{initial:100,completeCycle:true});
 assert.equal(neg.maxDrawdown,120);assert.equal(neg.maxDrawdownRate,1.2);
 assert.equal(percentText(neg.maxDrawdownRate),'120.00%');
});
test('streaks reset on exact breakeven, and preserve chronological order on reversed input',()=>{
 const set=sequenceRows([1,2,0,-1,-2,-3,2,3,4,0,-1]);
 const s=chronologyStats(set,{initial:100,completeCycle:true});
 assert.equal(s.longestWin,3);assert.equal(s.longestLoss,3);assert.equal(s.current,'loss');assert.equal(s.currentCount,1);
 assert.equal(streakText(s),'连亏 1 笔');
 assert.deepEqual(chronologyStats([...set].reverse(),{initial:100,completeCycle:true}),s);
 assert.equal(chronologyStats(sequenceRows([1,0])).current,'flat');
});
test('unknown timestamps, exact ties across offsets, or multiple cycles never fabricate chronology',()=>{
 const set=sequenceRows([10,-5]);
 const unknown=chronologyStats([set[0],{...set[1],closed_at:null}],{initial:100,completeCycle:true});
 assert.equal(unknown.reason,'missing');assert.equal(unknown.longestWin,null);assert.equal(unknown.maxDrawdownRate,null);
 const tied=chronologyStats([{...set[0],closed_at:'2026-12-01T12:00:00.000001Z'},{...set[1],closed_at:'2026-12-01T14:00:00.000001+02:00'}]);
 assert.equal(tied.reason,'tied');assert.equal(tied.maxDrawdown,null);
 const distinct=chronologyStats([{...set[0],closed_at:'2026-12-01T12:00:00.000001Z'},{...set[1],closed_at:'2026-12-01T12:00:00.000002Z'}]);
 assert.equal(distinct.reason,null);assert.equal(distinct.maxDrawdown,5);
 assert.equal(chronologyStats([set[0],{...set[1],cycle_id:'other'}]).reason,'multiple_cycles');
});
test('empty, zero starting capital, filtered scope and recycled rows have distinct unavailable states',()=>{
 assert.equal(chronologyStats([]).reason,'empty');
 const set=sequenceRows([10,-5]);
 const zero=chronologyStats(set,{initial:0,completeCycle:true});
 assert.equal(zero.maxDrawdown,5);assert.equal(zero.maxDrawdownRate,null);assert.equal(zero.percentReason,'nonpositive_initial');
 assert.equal(chronologyStats(set,{initial:100}).percentReason,'scope');
 const deleted={...set[0],id:'deleted',closed_at:null,deleted_at:'2026-12-03T00:00:00Z'};
 const s=chronologyStats([...set,deleted],{initial:100,completeCycle:true});
 assert.equal(s.count,2);assert.equal(s.reason,null);assert.equal(s.maxDrawdownRate,5/110);
});

import {workspaceSignature,readStableWorkspace,SnapshotChangedError,assertReportSnapshot,strategySaveArgs} from '../src/snapshot.js';
const snapshotFixture=()=>({account:{id:'a',version:1,initial_capital:'100.00'},cycles:[{id:'c',version:1}],trades:[{id:'x',version:1,final_net_pnl:'1.00',strategy_ids:['s1','s2'],mistake_tag_ids:['t']},{id:'y',version:1,final_net_pnl:'2.00'}],cash:[],strategies:[{id:'s1',name:'one'},{id:'s2',name:'two'}],tags:[{id:'t',name:'tag'}]});
test('stable read ignores row/link order but detects changed values and links with unchanged versions',async()=>{
 const first=snapshotFixture(),second=structuredClone(first);
 second.trades.reverse();second.trades[1].strategy_ids.reverse();
 assert.equal(workspaceSignature(first),workspaceSignature(second));
 second.trades[1].strategy_ids=['s2'];assert.notEqual(workspaceSignature(first),workspaceSignature(second));
 let reads=0;const states=[first,second,structuredClone(second)];
 assert.deepEqual(await readStableWorkspace(async()=>states[reads++]),second);assert.equal(reads,3);
});
test('persistent changes and duplicate pagination fail closed after bounded reads',async()=>{
 let reads=0;
 await assert.rejects(()=>readStableWorkspace(async()=>{const ws=snapshotFixture();ws.trades[0].version=++reads;return ws;}),SnapshotChangedError);
 assert.equal(reads,3);
 const bad=snapshotFixture();bad.trades.push({...bad.trades[0]});
 assert.throws(()=>workspaceSignature(bad),SnapshotChangedError);
 await assert.rejects(()=>readStableWorkspace(async()=>bad),SnapshotChangedError);
});
test('report detects ordinary financial, strategy, stop and image metadata changes',()=>{
 const ws=snapshotFixture(),detail={x:{stops:[{id:'stop',version:1,stop_price:1}],images:[{id:'image',storage_path:'a/x/entry/1.png'}]},y:{stops:[],images:[]}};
 assert.doesNotThrow(()=>assertReportSnapshot(ws,structuredClone(ws),detail,structuredClone(detail)));
 for(const field of ['final_net_pnl','strategy_ids']){
  const next=structuredClone(ws);next.trades[0][field]=field==='final_net_pnl'?'9.99':[];
  assert.throws(()=>assertReportSnapshot(ws,next,detail,detail),SnapshotChangedError);
 }
 for(const field of ['stops','images']){
  const next=structuredClone(detail);next.x[field]=[];
  assert.throws(()=>assertReportSnapshot(ws,ws,detail,next),SnapshotChangedError);
 }
});
test('trade RPC compares both expected row version and original strategy links; new entries expect no links',()=>{
 const original={id:'x',version:7,strategy_ids:['s1','s2']};
 assert.deepEqual(strategySaveArgs({final_net_pnl:'1.00'},original,['s2'],'x'),{p_trade_id:'x',p_expected_version:7,p_expected_strategy_ids:['s1','s2'],p_payload:{final_net_pnl:'1.00'},p_strategy_ids:['s2']});
 assert.deepEqual(strategySaveArgs({},null,[],'new').p_expected_strategy_ids,[]);
 assert.throws(()=>strategySaveArgs({}, {version:7},[],'x'),SnapshotChangedError);
});

import {makeReportSource,encodeReportSource,decodeReportSource,reportSourceStatus} from '../src/report-source.js';
test('report provenance is stable under ordering changes and detects financial/attachment/epoch changes',async()=>{
 const ws=snapshotFixture(),details={x:{stops:[{id:'h',version:1}],images:[]}};
 const scope={kind:'cycle',cycleId:'c',revision:'report.pdf',stages:['exit','entry']};
 const before=await makeReportSource(ws,details,scope);
 assert.match(before.fingerprint,/^[a-f0-9]{64}$/);
 assert.deepEqual(decodeReportSource(encodeReportSource(before)),before);
 const next=structuredClone(ws);next.trades.reverse();next.trades[1].strategy_ids.reverse();
 assert.equal(reportSourceStatus(before,await makeReportSource(next,details,{...scope,stages:['entry','exit']})),'matched');
 next.trades[1].final_net_pnl='1.01';
 assert.equal(reportSourceStatus(before,await makeReportSource(next,details,scope)),'stale');
 const changed=structuredClone(details);changed.x.stops[0].version++;
 assert.equal(reportSourceStatus(before,await makeReportSource(ws,changed,scope)),'stale');
 assert.equal(reportSourceStatus(before,await makeReportSource(ws,details,{...scope,revision:'report-00000000-0000-4000-8000-000000000123.pdf'})),'stale');
});
test('legacy/malformed report metadata is unknown, never verified',async()=>{
 assert.equal(decodeReportSource(undefined),null);
 assert.equal(decodeReportSource('older PDF'),null);
 assert.equal(decodeReportSource('TradeGo-report-source-v1:{"scope":{"kind":"cycle","cycleId":"c","revision":"../../x","stages":[]},"fingerprint":"'+'a'.repeat(64)+'"}'),null);
 assert.equal(reportSourceStatus(null,null),'unknown');
 await assert.rejects(()=>makeReportSource(snapshotFixture(),{}, {kind:'all',stages:['invalid']}));
});

import {parseAtomicWorkspace,atomicCapture,isMissingAtomicEndpoint,readWorkspaceFromSources,assertSameAtomicCapture} from '../src/atomic-workspace.js';
const atomicFixture=()=>{
 const ws=snapshotFixture();
 ws.cycles=[{id:'c',account_id:'a',initial_capital:'100.00',ending_capital:null,version:1}];
 ws.trades=ws.trades.map(t=>({initial_risk_amount:null,r_multiple:null,open_price:null,close_price:null,quantity:null,initial_stop_price:null,final_stop_price:null,initial_risk_pct:null,planned_rr:null,mistake_tag_ids:[],strategy_ids:[],...t,account_id:'a',cycle_id:'c',deleted_at:null}));
 return {fingerprint:'a'.repeat(64),snapshot:{...ws,details:{x:{stops:[],images:[]},y:{stops:[],images:[]}}}};
};
test('atomic workspace reads once, validates precise fields and excludes details from cache',async()=>{
 const response=atomicFixture();let calls=0;
 const ws=await readWorkspaceFromSources({includeDetails:true,rpc:async flag=>{assert.equal(flag,true);calls++;return {data:response,error:null};},legacy:async()=>assert.fail('legacy used')});
 assert.equal(calls,1);assert.equal(ws.trades[0].final_net_pnl,'1.00');
 assert.equal(Object.hasOwn(ws,'details'),false);assert.equal(atomicCapture(ws).fingerprint,response.fingerprint);
 assert.deepEqual(atomicCapture(ws).details,response.snapshot.details);
 const invalid=structuredClone(response);invalid.snapshot.trades[0].final_net_pnl=1;
 assert.throws(()=>parseAtomicWorkspace(invalid,true),SnapshotChangedError);
 const missing=structuredClone(response);delete missing.snapshot.details.y;
 assert.throws(()=>parseAtomicWorkspace(missing,true),SnapshotChangedError);
 const foreign=structuredClone(response);foreign.snapshot.trades[0].account_id='other';
 assert.throws(()=>parseAtomicWorkspace(foreign,true),SnapshotChangedError);
});
test('only exact missing endpoint permits legacy; authorization and required atomic mode fail closed',async()=>{
 const missing={status:404,error:{code:'PGRST202',message:'Could not find the function public.my_tradego_workspace_snapshot(p_include_details) in the schema cache'}};
 const old=atomicFixture().snapshot;delete old.details;let reads=0;
 assert.equal(isMissingAtomicEndpoint(missing),true);
 const ws=await readWorkspaceFromSources({rpc:async()=>missing,legacy:async()=>{reads++;return old;}});
 assert.equal(reads,2);assert.equal(atomicCapture(ws),null);
 await assert.rejects(()=>readWorkspaceFromSources({requireAtomic:true,rpc:async()=>missing,legacy:async()=>assert.fail('downgraded')}),SnapshotChangedError);
 await assert.rejects(()=>readWorkspaceFromSources({rpc:async()=>({status:403,error:{code:'42501'}}),legacy:async()=>assert.fail('authorization downgrade')}),SnapshotChangedError);
 await assert.rejects(()=>readWorkspaceFromSources({rpc:async()=>({status:404,error:{code:'PGRST202',message:'other function'}}),legacy:async()=>assert.fail('wrong RPC fallback')}));
});
test('report cannot switch read modes or accept changed server fingerprint',()=>{
 const a=parseAtomicWorkspace(atomicFixture(),true),b=parseAtomicWorkspace(atomicFixture(),true);
 assert.equal(assertSameAtomicCapture(a,b),true);
 const changed=atomicFixture();changed.fingerprint='b'.repeat(64);
 assert.throws(()=>assertSameAtomicCapture(a,parseAtomicWorkspace(changed,true)),SnapshotChangedError);
 assert.throws(()=>assertSameAtomicCapture(a,snapshotFixture()),SnapshotChangedError);
 assert.throws(()=>assertSameAtomicCapture(snapshotFixture(),b),SnapshotChangedError);
});

import {reportAnalysis} from '../src/report-analysis.js';
test('report reconciles exact cash flows and separate daily and trade curves',()=>{
 const cycle={id:'cycle',initial_capital:'100.00',status:'active'};
 const cash=flows.map(f=>({...f,cycle_id:'cycle'}));
 const p=reportAnalysis(rows,{cycle,cash});
 assert.equal(p.stats.net,40);assert.equal(p.capital.deposit,40);assert.equal(p.capital.withdrawal,15);
 assert.equal(p.capital.adjustment,-5);assert.equal(p.capital.netCash,20);
 assert.equal(p.capital.trading,140);assert.equal(p.capital.ending,160);
 assert.deepEqual(p.capital.daily.at(-1),{day:'2026-12-04',trading:140,equity:160});
 assert.deepEqual(p.pnl,[0,30,20,20,40]);assert.deepEqual(p.drawdown,[0,0,10,10,0]);
 assert.equal(p.monthly[0].net,40);
 assert.equal(reportAnalysis(rows,{cycle:{...cycle,status:'archived',ending_capital:'160.00'},cash}).capital.archived,true);
 assert.throws(()=>reportAnalysis(rows,{cycle:{...cycle,status:'archived',ending_capital:'159.99'},cash}),/对账不一致/);
});
test('report suppresses uncertain drawdown and does not invent dates or multi-cycle equity',()=>{
 const undated={...rows[0],id:'unknown-report',closed_at:null,final_net_pnl:'7.00'};
 const deleted={...rows[1],id:'deleted-report',deleted_at:'2026-12-01T00:00:00Z',final_net_pnl:'999.00'};
 const cash=[...flows.map(f=>({...f,cycle_id:'cycle'})),{type:'deposit',amount:'2.00',cycle_id:'cycle',occurred_at:null}];
 const p=reportAnalysis([...rows,undated,deleted],{cycle:{id:'cycle',initial_capital:'100.00',status:'active'},cash});
 assert.equal(p.stats.net,47);assert.equal(p.undatedCount,1);assert.equal(p.undatedNet,7);
 assert.equal(p.capital.ending,169);assert.equal(p.capital.datedEnding,160);assert.equal(p.capital.omittedNet,9);assert.equal(p.drawdown,null);
 const other={...rows[1],id:'other',cycle_id:'other'};
 const all=reportAnalysis([...rows,other]);
 assert.equal(all.capital,null);assert.equal(all.drawdown,null);
 assert.throws(()=>reportAnalysis([...rows,other],{cycle:{id:'cycle',initial_capital:'100.00'}}),/其他周期/);
});

import {buildImageManifest,verifyImageSize,imageCompletion} from '../src/pdf-integrity.js';
test('PDF attachment manifest handles 100 selected images without duplicates or silent omissions',()=>{
 const trades=[{id:'one'},{id:'two'}];
 const items=Array.from({length:100},(_,i)=>({id:'img'+i,trade_id:'one',storage_path:'one/'+i,stage:i%2?'entry':'exit'}));
 const details={one:{images:items},two:{images:[]}};
 const all=buildImageManifest(trades,details,['entry','exit'],i=>i.stage);
 assert.equal(all.total,100);assert.equal(all.byTrade.get('one').at(-1).number,100);
 const entry=buildImageManifest(trades,details,['entry'],i=>i.stage);
 assert.equal(entry.total,50);
 assert.throws(()=>buildImageManifest(trades,{...details,two:{images:[items[0]]}},['entry','exit'],i=>i.stage),/重复或归属/);
 assert.throws(()=>buildImageManifest(trades,{one:details.one},[],i=>i.stage),/缺少截图清单/);
 assert.deepEqual(imageCompletion(100,99,1),{expected:100,embedded:99,skipped:1,complete:false});
 assert.throws(()=>imageCompletion(100,99,0),/数量校验失败/);
});
test('PDF rejects empty or size-mismatched downloaded screenshots; legacy missing size allowed',()=>{
 const bytes=new Blob(['abc']);
 assert.doesNotThrow(()=>verifyImageSize(bytes,{size_bytes:3}));
 assert.doesNotThrow(()=>verifyImageSize(bytes,{}));
 assert.throws(()=>verifyImageSize(bytes,{size_bytes:2}),/大小/);
 assert.throws(()=>verifyImageSize(new Blob([]),{}),/为空/);
});

import {readAllPages} from '../src/pagination.js';
test('pagination reads exact page multiples, final partial page and empty dataset without skipping IDs',async()=>{
 for(const count of [0,249,250,251,1000,1260,10000]){
  const rows=Array.from({length:count},(_,i)=>({id:String(i)}));const ranges=[];
  const actual=await readAllPages(async(from,to)=>{ranges.push([from,to]);return rows.slice(from,to+1);});
  assert.deepEqual(actual,rows);assert.equal(ranges.length,Math.floor(count/250)+1);
  assert.ok(ranges.every(([from,to],i)=>from===i*250&&to===from+249));
 }
 await assert.rejects(()=>readAllPages(async()=>null),/分页响应异常/);
 await assert.rejects(()=>readAllPages(async()=>Array(251).fill({id:'bad'})),/分页响应异常/);
});
test('extreme gross exposure rejected even when offsetting trades have zero net',()=>{
 const ws={account:{initial_capital:'0.00'},cycles:[],trades:[{final_net_pnl:'30000000000000.00'},{final_net_pnl:'-30000000000000.00'}],cash:[]};
 assert.throws(()=>assertFinancialWorkspace(ws),FinancialDataError);
});

import {sparkSamples} from '../src/chart-samples.js';
test('large decorative sparkline keeps real endpoints, bucket peaks and chronology without changing source',()=>{
 const values=Array.from({length:10000},(_,i)=>i%17-8);
 values[2222]=10000;values[2223]=-9000;
 const copy=values.slice(),{samples,min,max}=sparkSamples(values);
 assert.equal(min,-9000);assert.equal(max,10000);
 assert.equal(samples[0].index,0);assert.equal(samples.at(-1).index,9999);
 assert.ok(samples.length<=258);assert.ok(samples.some(p=>p.index===2222));assert.ok(samples.some(p=>p.index===2223));
 assert.ok(samples.every((p,i)=>p.value===values[p.index]&&(!i||p.index>samples[i-1].index)));
 assert.deepEqual(values,copy);
 assert.deepEqual(sparkSamples([2,1,3]).samples,[{index:0,value:2},{index:1,value:1},{index:2,value:3}]);
});

import {reportObjectFingerprint,guardedReportWrite,ReportConflictError,MAX_CLOUD_REPORT_BYTES} from '../src/report-publication.js';
test('report preflight rejects concurrent replacement, including change during verification',async()=>{
 const a=await reportObjectFingerprint({data:new Blob(['old'])}),b=await reportObjectFingerprint({data:new Blob(['new'])});
 assert.notEqual(a,b);
 let current=a,writes=0;
 const run=(baseline,verify=async()=>{})=>guardedReportWrite({baseline,readVersion:async()=>current,verify,file:new Blob(['next']),write:async options=>{writes++;return options;}});
 current=b;await assert.rejects(()=>run(a),ReportConflictError);
 current=a;await assert.rejects(()=>run(a,async()=>{current=b;}),ReportConflictError);assert.equal(writes,0);
 assert.deepEqual(await run(b),{upsert:true});current=null;assert.deepEqual(await run(null),{upsert:false});assert.equal(writes,2);
 await assert.rejects(()=>guardedReportWrite({baseline:null,readVersion:async()=>null,verify:async()=>{},write:async()=>assert.fail('oversized upload'),file:{size:MAX_CLOUD_REPORT_BYTES+1}}),/50 MiB/);
});
test('report absence requires explicit 404, other errors do not authorize overwrite',async()=>{
 assert.equal(await reportObjectFingerprint({error:{statusCode:'404'}}),null);
 await assert.rejects(()=>reportObjectFingerprint({error:new Error('network')}));
 await assert.rejects(()=>reportObjectFingerprint({error:{status:403,message:'forbidden'}}));
 await assert.rejects(()=>reportObjectFingerprint({data:new Blob([])}),/无法核验/);
});

import {parsePublicationState,readPublicationState,publishManagedReport,captureManagedBaseline} from '../src/managed-report.js';
test('managed report endpoint fallback is restricted to exact missing RPC',async()=>{
 const missing={status:404,error:{code:'PGRST202',message:'Could not find public.my_report_publication_state'}};
 assert.equal(await readPublicationState({rpc:async()=>missing},'cycle'),null);
 await assert.rejects(()=>readPublicationState({rpc:async()=>missing},'cycle',{required:true}));
 await assert.rejects(()=>readPublicationState({rpc:async()=>({status:403,error:{code:'42501'}})},'cycle'));
 assert.throws(()=>parsePublicationState({epoch:'report.pdf',generation:null,filename:'other.pdf'}));
});
test('managed report never commits corrupt staged bytes or falls back to overwrite',async()=>{
 const base={epoch:'report.pdf',generation:null,filename:'report.pdf'},id='00000000-0000-4000-8000-000000000001',name='report-pub-'+id+'.pdf';
 let commits=0,uploads=0;
 const client={rpc:async(n)=>n==='my_report_publication_state'?{data:base}:n==='reserve_my_report_publication'?{data:{id,filename:name}}:(commits++,{data:base}),
 storage:{from:()=>({download:async p=>p.endsWith(name)?{data:new Blob(['wrong'])}:{error:{status:404}},upload:async(p,f,o)=>{uploads++;assert.equal(o.upsert,false);return {data:{}};}})}};
 const baseline=await captureManagedBaseline(client,'user','cycle',base);
 await assert.rejects(()=>publishManagedReport({client,owner:'user',cycleId:'cycle',baseline,file:new Blob(['right']),fingerprint:'a'.repeat(64),verify:async()=>{}}),/校验失败/);
 assert.equal(uploads,1);assert.equal(commits,0);
});
