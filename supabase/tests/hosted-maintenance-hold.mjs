// Public, inert hosted endpoint probe. No credentials, no data writes.
import assert from 'node:assert/strict';
const endpoint='https://bdzujkqrlfaafpqapwbo.supabase.co/functions/v1/tradego-maintenance';
for(const method of ['GET','POST']){
 const res=await fetch(endpoint,{method,redirect:'error',headers:{'content-type':'application/json','x-tradego-scheduler-token':'invalid-public-probe'},...(method==='POST'?{body:'{}'}:{}),signal:AbortSignal.timeout(20000)});
 assert.equal(res.status,503,method+' must return disabled');
 assert.deepEqual(await res.json(),{error:'disabled'});
 assert.match(res.headers.get('cache-control')??'',/no-store/i);
}
console.log('PASS: hosted maintenance v1 returns inert 503 for GET and POST without service credentials');
