// Non-privileged, non-mutating health probe. No database client, network or worker imports.
// Distinct random 256-bit tokens. Neither credential is a Supabase service role key.
const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
const valid=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
async function match(candidate,expected){
 if(!valid(candidate)||!valid(expected))return false;
 const hash=s=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
 const [a,b]=await Promise.all([hash(candidate),hash(expected)]);
 const x=new Uint8Array(a),y=new Uint8Array(b);let diff=0;
 for(let i=0;i<x.length;i++)diff|=x[i]^y[i];
 return diff===0;
}
export function createHealthProbe({enabled=false,schedulerToken,probeToken}={}){
 return async req=>{
  if(!enabled||!valid(schedulerToken)||!valid(probeToken)||schedulerToken===probeToken)return reply(503,{error:'disabled'});
  if(req.method!=='POST')return reply(405,{error:'method'});
  const [a,b]=await Promise.all([match(req.headers.get('x-tradego-scheduler-token'),schedulerToken),match(req.headers.get('x-tradego-probe-token'),probeToken)]);
  if(!a||!b)return reply(401,{error:'unauthorized'});
  return reply(200,{ok:true,mode:'health-only',cleanup:false,mail:false});
 };
}
