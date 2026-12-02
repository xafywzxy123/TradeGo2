import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calendarMonth,calendarYear,calendarTone} from '../src/calendar-view.js';
const trades=[
{id:'a',closed_at:'2026-11-30T22:30:00Z',final_net_pnl:20},
{id:'b',closed_at:'2026-12-01T01:00:00Z',final_net_pnl:-5},
{id:'c',closed_at:'2026-12-02T01:00:00Z',final_net_pnl:0},
{id:'d',closed_at:'2026-12-03T01:00:00Z',final_net_pnl:-10},
{id:'e',closed_at:'2026-12-04T01:00:00Z',final_net_pnl:999,deleted_at:'2026-12-05'},
{id:'f',final_net_pnl:123}
];
test('UTC+2 daily heatmap, exact net, count, win rate and no-trade distinction',()=>{
 const m=calendarMonth(trades,'2026-12');
 assert.equal(m.padding,1);assert.equal(m.days.length,31);assert.equal(m.count,4);
 assert.equal(m.groups.get('2026-12-01').net,15);assert.equal(m.groups.get('2026-12-01').count,2);assert.equal(m.groups.get('2026-12-01').winRate,.5);
 assert.equal(m.stats.net,5);assert.equal(m.profitDays,1);assert.equal(m.lossDays,1);assert.equal(m.flatDays,1);
 assert.equal(calendarTone(m.groups.get('2026-12-02'),m.maximum),'flat-day');assert.equal(calendarTone(m.groups.get('2026-12-04'),m.maximum),'no-trade');
 assert.equal(calendarTone(m.groups.get('2026-12-01'),m.maximum),'gain-day heat-3');
 assert.equal(calendarMonth(trades,'2026-11').count,0);
});
test('twelve months and leap year calendar, no fake trades',()=>{
 const y=calendarYear(trades,'2026');assert.equal(y.length,12);assert.equal(y[11].count,4);
 assert.equal(y[0].count,0);assert.equal(calendarMonth([],'2024-02').days.length,29);assert.equal(calendarMonth([],'2026-02').days.length,28);
});
