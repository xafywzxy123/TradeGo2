import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dashboardDays,dashboardWindow} from '../src/dashboard.js';
test('daily USD curves retain cash and trading separation and UTC+2 dates',()=>{
 const rows=dashboardDays(100,[{closed_at:'2026-11-30T23:00:00Z',final_net_pnl:20},{closed_at:'2026-12-02T01:00:00Z',final_net_pnl:-5}],[{occurred_at:'2026-12-01T08:00:00Z',type:'deposit',amount:10}]);
 assert.deepEqual(rows.map(r=>[r.day,r.pnl,r.equity,r.trades.length]),[['2026-12-01',20,130,1],['2026-12-02',15,125,1]]);
 assert.deepEqual(dashboardDays(100,[],[]),[]);
});
test('date windows do not rebase cumulative values',()=>{
 const rows=[{day:'2026-09-01',pnl:12},{day:'2026-11-28',pnl:25},{day:'2026-12-01',pnl:20}];
 assert.deepEqual(dashboardWindow(rows,'week'),rows.slice(1));
 assert.deepEqual(dashboardWindow(rows,'all'),rows);
});
