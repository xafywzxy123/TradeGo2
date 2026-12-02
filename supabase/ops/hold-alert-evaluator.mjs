// Pure candidate evaluator, no network, no credential, no mail or worker execution.
// An independent scheduler must supply a trusted aggregate snapshot and act on this result.
const maxAge = Object.freeze({health:35*60000,watchdog:35*60000,retention:26*3600000});
const codes = new Set(['MISSING','INACTIVE','WRONG_CADENCE','UNRECOVERED_FAILURE','NO_SUCCESS','STALE']);
const fail=(code,job)=>job?{ok:false,code,job}:{ok:false,code};
const parseTime=(value)=>typeof value==='string'&&/Z$|[+-]\d\d:\d\d$/.test(value)?Date.parse(value):NaN;
export function evaluateHoldSnapshot(rows, now=Date.now()) {
 if(!Number.isFinite(now)||!Array.isArray(rows)||rows.length!==3) return fail('INVALID_SNAPSHOT');
 const seen=new Set();
 for(const row of rows){
  if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.job!=='string'||!Object.hasOwn(maxAge,row.job)||seen.has(row.job)) return fail('INVALID_SNAPSHOT');
  seen.add(row.job);
  const checked=parseTime(row.checked_at);
  if(!Number.isFinite(checked)||checked>now+60000||now-checked>20*60000) return fail('SNAPSHOT_STALE',row.job);
  if(row.hold_safe!==true) return fail('HOLD_UNSAFE',row.job);
  if(row.status!=='RECENT_SUCCESS') return fail(codes.has(row.status)?row.status:'INVALID_STATUS',row.job);
  const success=parseTime(row.last_success);
  if(!Number.isFinite(success)||success>checked+60000||success>now+60000||now-success>maxAge[row.job]) return fail('STALE',row.job);
 }
 return {ok:true,code:'HEALTHY'};
}
