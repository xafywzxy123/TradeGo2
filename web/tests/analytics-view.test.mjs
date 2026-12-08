import {test} from 'node:test';
import assert from 'node:assert/strict';
import {filterAnalytics,analysisSeries,behaviorStats} from '../src/analytics-view.js';
import {averageHoldingDuration,formatHoldingDuration,holdingDuration} from '../src/holding-duration.js';
const rows=[
 {id:'a',cycle_id:'c1',symbol_code:'XAUUSD',direction:'long',strategy_ids:['s1','s2'],opened_at:'2026-11-29T21:00:00Z',closed_at:'2026-11-29T23:00:00Z',final_net_pnl:20},
 {id:'b',cycle_id:'c1',symbol_code:'BTCUSD',direction:'short',strategy_ids:['s2'],closed_at:'2026-12-01T01:00:00Z',final_net_pnl:-5},
 {id:'c',cycle_id:'c2',symbol_code:'XAUUSD',direction:'long',strategy_ids:[],closed_at:'2026-12-02T01:00:00Z',final_net_pnl:0},
 {id:'d',cycle_id:'c1',symbol_code:'XAUUSD',direction:'long',strategy_ids:['s1'],closed_at:'2026-12-02T01:00:00Z',final_net_pnl:999,deleted_at:'2026-12-03'},
 {id:'e',cycle_id:'c2',symbol_code:'XAUUSD',direction:'long',strategy_ids:[],final_net_pnl:3}
];
test('combined scope, UTC+2, symbol, direction and multi-strategy OR without double count',()=>{
 assert.deepEqual(filterAnalytics(rows,{cycle:'c1',strategies:['s1','s2'],symbol:'XAUUSD',direction:'long'}).map(t=>t.id),['a']);
 assert.deepEqual(filterAnalytics(rows,{scope:'date',from:'2026-11-30',to:'2026-12-02',strategies:['none','s1']}).map(t=>t.id),['a','c']);
 assert.equal(filterAnalytics(rows,{scope:'all'}).length,4);
});
test('weekly Monday, cumulative and group end drawdown, missing close excluded only from dated charts',()=>{
 const g=analysisSeries(filterAnalytics(rows,{scope:'all'}),'week');
 assert.equal(g.length,1);assert.equal(g[0].key,'2026-11-30');assert.equal(g[0].net,15);assert.equal(g[0].cumulative,15);assert.equal(g[0].drawdown,5);assert.equal(g[0].trades.length,3);
 assert.deepEqual(behaviorStats([]),{duration:null,durationCount:0,best:null,worst:null});
 assert.equal(behaviorStats(rows.slice(0,3)).duration,7200000);
});
test('holding time uses elapsed time and averages valid trades, including zero duration',()=>{
 const overnight={opened_at:'2026-12-01T23:50:00+02:00',closed_at:'2026-12-01T22:20:00Z'};
 const zero={...overnight,closed_at:overnight.opened_at};
 assert.equal(holdingDuration(overnight),1800000);
 assert.equal(holdingDuration(zero),0);
 assert.deepEqual(averageHoldingDuration([
   overnight,zero,rows[1],rows[4],
   {...overnight,closed_at:'invalid'},
   {...overnight,closed_at:'2026-12-01T21:40:00Z'},
   {...overnight,deleted_at:'2026-12-02'},
 ]),{duration:900000,durationCount:2});
 assert.equal(formatHoldingDuration(900000),'15 分');
 assert.equal(formatHoldingDuration(90061000),'1 天 1 小时 1 分 1 秒');
 assert.equal(formatHoldingDuration(500),'不足 1 秒');
 assert.equal(formatHoldingDuration(0),'0 秒');
 assert.equal(formatHoldingDuration(null),'—');
});

import {winningRatio,winningRatios,ratioText} from '../src/winning-ratio.js';
test('winning ratios use original risk, ignore stops, losses and incomplete samples',()=>{
 const trade=(final_net_pnl,initial_risk_amount)=>({final_net_pnl,initial_risk_amount});
 const win={...trade('15.00','5.00'),final_stop_price:200,planned_rr:9,r_multiple:0};
 assert.equal(ratioText(winningRatio(win)),'3.00:1');
 const invalid=[trade(-1,5),trade(0,5),trade(1,null),trade(2,0),trade(3,-1),{...win,deleted_at:'2026-12-01'}];
 assert.deepEqual(winningRatios(invalid),{count:0,mean:null,median:null,max:null});
 assert.deepEqual(winningRatios([...invalid,win,trade(25,10),trade(2.5,5),trade(50,10)]),
   {count:4,mean:2.75,median:2.75,max:5});
 assert.deepEqual(winningRatios([1,1,1,2,20].map(n=>trade(n,1))),{count:5,mean:5,median:1,max:20});
 assert.equal(ratioText(winningRatios([trade(1,3),trade(2,3)]).mean),'0.50:1');
 assert.equal(ratioText(winningRatio(trade(201,200))),'1.01:1');
 assert.equal(ratioText(null),'—');
});
