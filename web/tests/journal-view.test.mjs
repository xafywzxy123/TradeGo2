import test from 'node:test';
import assert from 'node:assert/strict';
import {backtestProgress, livePeriodOptions} from '../src/journal-view.js';

test('the 100th confirmed trade enables manual seal and pending trades reserve local capacity',()=>{
  const cycle={id:'c',status:'active',backtest_trade_target:100};
  const queued=[{payload:{cycle_id:'c'}},{payload:{cycle_id:'other'}},{attachmentOnly:true,payload:{cycle_id:'c'}}];
  assert.equal(backtestProgress(cycle,98,queued).canAdd,true);
  assert.deepEqual(backtestProgress(cycle,99,queued),{target:100,confirmed:99,pending:1,canAdd:false,canSeal:false});
  assert.equal(backtestProgress(cycle,100).canSeal,true);
  assert.equal(backtestProgress({...cycle,status:'archived'},100).canSeal,false);
  assert.equal(backtestProgress({...cycle,backtest_trade_target:null},150).canAdd,true);
});

test('live periods include cash-only periods and use MT5 UTC+2 at year boundaries',()=>{
  const trades=[{closed_at:'2026-12-31T22:05:00Z'},{closed_at:'2026-11-01T00:00:00Z'},{closed_at:null}];
  const flows=[{occurred_at:'2025-04-01T00:00:00Z'}];
  const today='2027-02-01';
  assert.deepEqual(livePeriodOptions(today,trades,flows,'day'),['2027-02-01','2027-01-01','2026-11-01','2025-04-01']);
  assert.deepEqual(livePeriodOptions(today,trades,flows,'month'),['2027-02','2027-01','2026-11','2025-04']);
  assert.deepEqual(livePeriodOptions(today,trades,flows,'year'),['2027','2026','2025']);
});
