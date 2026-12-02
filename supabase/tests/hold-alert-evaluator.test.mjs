import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateHoldSnapshot} from '../ops/hold-alert-evaluator.mjs';
const now=Date.parse('2026-12-02T14:00:00Z'), at=(ms)=>new Date(now-ms).toISOString();
const snapshot=()=>['health','watchdog','retention'].map(job=>({job,status:'RECENT_SUCCESS',checked_at:at(60000),last_success:at(120000),hold_safe:true}));
test('complete fresh safe snapshot passes',()=>assert.deepEqual(evaluateHoldSnapshot(snapshot(),now),{ok:true,code:'HEALTHY'}));
test('missing, duplicate, malformed snapshots fail closed',()=>{
 for(const rows of [null,[],snapshot().slice(1),[...snapshot().slice(0,2),snapshot()[0]], [null,...snapshot().slice(1)]]) assert.equal(evaluateHoldSnapshot(rows,now).ok,false);
});
test('dead scheduler, future or invalid timestamp fails',()=>{
 for(const checked_at of [at(21*60000),at(-2*60000),'invalid','2026-12-02T14:00:00']){
  const rows=snapshot();rows[0].checked_at=checked_at;assert.equal(evaluateHoldSnapshot(rows,now).code,'SNAPSHOT_STALE');
 }
});
test('all explicit status alerts and unsafe HOLD fail',()=>{
 for(const status of ['MISSING','INACTIVE','WRONG_CADENCE','UNRECOVERED_FAILURE','NO_SUCCESS','STALE','unknown']){
  const rows=snapshot();rows[1].status=status;assert.equal(evaluateHoldSnapshot(rows,now).ok,false);
 }
 const rows=snapshot();rows[2].hold_safe=false;assert.equal(evaluateHoldSnapshot(rows,now).code,'HOLD_UNSAFE');
});
test('health/watchdog 35m, retention 26h, future success',()=>{
 for(const [i,age] of [[0,36*60000],[1,36*60000],[2,27*3600000],[0,-120000]]){
  const rows=snapshot();rows[i].last_success=at(age);assert.equal(evaluateHoldSnapshot(rows,now).code,'STALE');
 }
 const rows=snapshot();rows[2].last_success=at(25*3600000);assert.equal(evaluateHoldSnapshot(rows,now).ok,true);
});

test('coercible non-string job IDs fail closed',()=>{
 for(const job of [['health'],{toString:()=> 'health'},1,null]){
  const rows=snapshot();rows[0].job=job;assert.equal(evaluateHoldSnapshot(rows,now).code,'INVALID_SNAPSHOT');
 }
});
