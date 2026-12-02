// Real local Auth and PostgREST persistence. Do not run against hosted data.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {financialColumns} from '../../web/src/financial-wire.js';
import {parseAtomicWorkspace,atomicCapture,readWorkspaceFromSources} from '../../web/src/atomic-workspace.js';
import {assertFinancialWorkspace,FinancialDataError,usdCents,curves} from '../../web/src/metrics.js';
import {tradeStatistics} from '../../web/src/analytics.js';
import {dashboardDays} from '../../web/src/dashboard.js';
import {readAllPages} from '../../web/src/pagination.js';
import {performance} from 'node:perf_hooks';
export async function verifyFinancialApi({admin,make,key,ok,login,fixtures,clients,other}){
 assert.equal(process.env.TRADEGO_ISOLATED_REPLAY,'1');
 const fixture={email:'tg-fin-'+randomUUID()+'@example.invalid',password:randomBytes(32).toString('hex')+'Aa1!'};
 fixture.id=ok(await admin.auth.admin.createUser({email:fixture.email,password:fixture.password,email_confirm:true}),'financial fixture user').user.id;
 fixtures.push(fixture);
 const a=make(key),b=make(key);clients.push(a,b);await login(a,fixture);await login(b,fixture);
 const account=ok(await a.from('accounts').select(financialColumns.accounts).eq('is_default',true).single(),'financial account');
 assert.equal(typeof account.initial_capital,'string');
 const create=async mode=>{
  const row=ok(await a.rpc('create_trading_cycle',{p_account_id:account.id,p_capital_mode:mode,p_initial_capital:mode==='reset'?'100.00':null}),'financial cycle');
  return row.id??row[0].id;
 };
 const cycleId=await create('reset');
 const base={account_id:account.id,cycle_id:cycleId,symbol_code:'XAUUSD',direction:'long'};
 const save=async (payload,client=a,id=randomUUID(),version=null)=>{
  ok(await client.rpc('save_trade_with_strategies',{p_trade_id:id,p_expected_version:version,p_payload:payload,p_strategy_ids:[]}),'save financial trade');
  return id;
 };
 const ids=[];
 for(const [i,[pnl,risk]] of [['30.00','10.00'],['-10.00','10.00'],['0.00','5.00'],['20.00',null]].entries()){
  ids.push(await save({...base,final_net_pnl:pnl,initial_risk_amount:risk,closed_at:'2026-12-0'+(i+1)+'T12:00:00Z'}));
 }
 const read=async (client,id)=>ok(await client.from('trades').select(financialColumns.trades).eq('id',id).maybeSingle(),'financial trade read');
 for(const [i,expected] of ['3.0000','-1.0000','0.0000',null].entries()){
  const row=await read(b,ids[i]);assert.equal(row.r_multiple,expected);
  assert.equal(row.final_net_pnl,['30.00','-10.00','0.00','20.00'][i]);
  assert.equal(row.initial_risk_amount,['10.00','10.00','5.00',null][i]);
  assert.equal(await read(other,ids[i]),null,'financial read crosses account boundary');
 }
 const original=await read(a,ids[0]);
 ok(await b.from('trade_stop_history').insert({trade_id:ids[0],moved_at:'2026-12-01T11:00:00Z',stop_price:'2500.00'}),'move stop');
 assert.equal((await read(a,ids[0])).r_multiple,original.r_multiple);
 // Test actual generated R half-rounding in both directions and a value too large
 // for JS cent representation. Return exact database text even for unsafe values.
 const extra=await save({...base,final_net_pnl:'1.00',initial_risk_amount:'32.00'});
 let row=await read(b,extra);assert.equal(row.r_multiple,'0.0313');
 await save({final_net_pnl:'-1.00'},b,extra,row.version);
 row=await read(a,extra);assert.equal(row.r_multiple,'-0.0313');
 await save({final_net_pnl:'9999999999999999.99',initial_risk_amount:null},a,extra,row.version);
 row=await read(b,extra);assert.equal(row.final_net_pnl,'9999999999999999.99');assert.equal(row.r_multiple,null);
 assert.throws(()=>usdCents(row.final_net_pnl),FinancialDataError);
 const defaultWire=ok(await b.from('trades').select('final_net_pnl').eq('id',extra).single(),'default numeric wire');
 assert.notEqual(String(defaultWire.final_net_pnl),row.final_net_pnl,'expected numeric JSON precision loss fixture');
 // Return the extreme test row to an ordinary amount before using the workspace.
 await save({final_net_pnl:'999.00'},b,extra,row.version);
 row=await read(a,extra);
 ok(await a.from('trades').update({deleted_at:new Date().toISOString()}).eq('id',extra).eq('version',row.version).select('id').single(),'soft delete fixture');
 for(const [i,[type,amount]] of [['deposit','40.00'],['withdrawal','15.00'],['adjustment','-5.00']].entries()){
  ok(await a.from('cash_transactions').insert({account_id:account.id,cycle_id:cycleId,type,amount,occurred_at:'2026-12-0'+(i+1)+'T13:00:00Z'}).select('id').single(),'financial cash');
 }
 const snapshot=async client=>({
  account:ok(await client.from('accounts').select(financialColumns.accounts).eq('id',account.id).single(),'account read'),
  cycles:ok(await client.from('trading_cycles').select(financialColumns.cycles).eq('account_id',account.id).order('cycle_number'),'cycles read'),
  trades:ok(await client.from('trades').select(financialColumns.trades).eq('cycle_id',cycleId).order('id'),'trades read'),
  cash:ok(await client.from('cash_transactions').select(financialColumns.cash).eq('cycle_id',cycleId).is('deleted_at',null).order('id'),'cash read')
 });
 let ws=await snapshot(b);assert.deepEqual(ws,await snapshot(a));assertFinancialWorkspace(ws);
 assert.equal(ws.cycles[0].initial_capital,'100.00');assert.equal(ws.cycles[0].ending_capital,null);
 assert.equal(ws.cash.length,3);assert(ws.cash.every(c=>typeof c.amount==='string'));
 let live=ws.trades.filter(t=>!t.deleted_at),s=tradeStatistics(live);
 assert.equal(live.length,4);assert.equal(s.net,40);assert.equal(s.profitFactor,5);assert.equal(s.meanR,2/3);assert.equal(s.winRate,.5);
 assert.equal(curves(ws.cycles[0].initial_capital,live,ws.cash).at(-1).equity,160);
 assert.equal(dashboardDays(ws.cycles[0].initial_capital,live,ws.cash).at(-1).equity,160);
 row=await read(b,extra);
 ok(await b.from('trades').update({deleted_at:null}).eq('id',extra).eq('version',row.version).select('id').single(),'restore fixture');
 assert.equal(tradeStatistics((await snapshot(a)).trades.filter(t=>!t.deleted_at)).net,1039);
 row=await read(a,extra);
 ok(await a.from('trades').update({deleted_at:new Date().toISOString()}).eq('id',extra).eq('version',row.version).select('id').single(),'recycle again');
 ok(await a.rpc('archive_trading_cycle',{p_cycle_id:cycleId}),'financial archive');
 ws=await snapshot(b);assert.equal(ws.cycles[0].ending_capital,'160.00');
 assert.equal(ws.cycles[0].status,'archived');
 assert((await b.rpc('save_trade_with_strategies',{p_trade_id:ids[0],p_expected_version:(await read(b,ids[0])).version,p_payload:{final_net_pnl:'0.00'},p_strategy_ids:[]})).error,'archived PnL editable');
 const carried=await create('carry');
 const next=ok(await b.from('trading_cycles').select(financialColumns.cycles).eq('id',carried).single(),'read carry');
 assert.equal(next.initial_capital,'160.00');
 assert.equal(next.previous_cycle_id,cycleId);
 // Negative ending capital is legitimate, but cannot be carried.
 await save({...base,cycle_id:carried,final_net_pnl:'-170.00'});
 ok(await a.rpc('archive_trading_cycle',{p_cycle_id:carried}),'negative archive');
 const neg=ok(await b.from('trading_cycles').select(financialColumns.cycles).eq('id',carried).single(),'negative read');
 assert.equal(neg.ending_capital,'-10.00');
 assert((await a.rpc('create_trading_cycle',{p_account_id:account.id,p_capital_mode:'carry',p_initial_capital:null})).error,'negative carry allowed');
 const reset=await create('reset');
 assert.equal(ok(await b.from('trading_cycles').select(financialColumns.cycles).eq('id',reset).single(),'reset read').initial_capital,'100.00');
 console.log('PASS: real isolated financial API exact decimal text, generated R, two sessions, recycle/restore, archived equity, carry and negative reset');
 const snap=async (c,include=true)=>ok(await c.rpc('my_tradego_workspace_snapshot',{p_include_details:include}),'atomic workspace');
 const first=await snap(a);assert.match(first.fingerprint,/^[0-9a-f]{64}$/);
 assert.deepEqual(await snap(b),first);
 const accepted=await readWorkspaceFromSources({includeDetails:true,requireAtomic:true,rpc:flag=>a.rpc('my_tradego_workspace_snapshot',{p_include_details:flag}),legacy:async()=>assert.fail('legacy used in actual atomic endpoint')});
 assert.equal(atomicCapture(accepted).fingerprint,first.fingerprint);
 assert.equal(Object.hasOwn(accepted,'details'),false);
 assert.deepEqual(accepted,parseAtomicWorkspace(first,true));
 assertFinancialWorkspace(first.snapshot);
 assert.equal(first.snapshot.account.id,account.id);
 assert.equal(first.snapshot.cycles.find(c=>c.id===cycleId).ending_capital,'160.00');
 assert.equal(first.snapshot.trades.find(t=>t.id===ids[0]).r_multiple,'3.0000');
 assert.equal(first.snapshot.trades.find(t=>t.id===extra).deleted_at!=null,true);
 assert.equal(Object.hasOwn(first.snapshot.details,extra),false);
 assert.equal(first.snapshot.details[ids[0]].stops.length,1);
 assert.equal(typeof first.snapshot.details[ids[0]].stops[0].stop_price,'string');
 assert.equal((await snap(b,false)).snapshot.details,null);
 const foreign=await snap(other);
 assert.notEqual(foreign.snapshot.account.id,account.id);
 assert.ok(!foreign.snapshot.trades.some(t=>ids.includes(t.id)));
 assert.equal(Object.hasOwn(foreign.snapshot.details,ids[0]),false);
 assert((await make(key).rpc('my_tradego_workspace_snapshot',{p_include_details:true})).error,'anonymous snapshot accepted');
 assert((await a.rpc('my_tradego_workspace_snapshot',{p_include_details:null})).error,'null scope accepted');
 // More rows than the ordinary REST pagination size, including precise amounts.
 const bulk=Array.from({length:260},()=>({id:randomUUID(),account_id:account.id,cycle_id:reset,symbol_code:'BTCUSD',direction:'long',final_net_pnl:'0.01',initial_risk_amount:'0.03'}));
 ok(await a.from('trades').insert(bulk),'atomic snapshot bulk fixture');
 let large=await snap(b);
 assert.notEqual(large.fingerprint,first.fingerprint);
 assert.equal(large.snapshot.trades.filter(t=>t.cycle_id===reset).length,260);
 assert.equal(tradeStatistics(large.snapshot.trades.filter(t=>t.cycle_id===reset)).net,2.6);
 assert.ok(large.snapshot.trades.filter(t=>t.cycle_id===reset).every(t=>t.final_net_pnl==='0.01'&&t.r_multiple==='0.3333'));
 assert.deepEqual(await snap(a),large);
 // Exceed the common 1000-row REST cap with real authenticated inserts.
 const patterns=['0.01','-0.03','0.00','1.27','-0.25'];
 const additional=Array.from({length:1000},(_,i)=>({id:randomUUID(),account_id:account.id,cycle_id:reset,symbol_code:['XAUUSD','BTCUSD','ETHUSD'][i%3],direction:i%2?'long':'short',final_net_pnl:patterns[i%5],initial_risk_amount:'0.03',closed_at:new Date(Date.UTC(2024,0,1,12)+i*86400000).toISOString()}));
 for(let i=0;i<additional.length;i+=100)ok(await a.from('trades').insert(additional.slice(i,i+100)),'large authenticated fixture batch');
 const expectedIds=[...bulk,...additional].map(t=>t.id).sort();
 const start=performance.now();
 large=await snap(b);
 const elapsed=Math.round(performance.now()-start);
 const actual=large.snapshot.trades.filter(t=>t.cycle_id===reset);
 assert.equal(actual.length,1260);assert.deepEqual(actual.map(t=>t.id).sort(),expectedIds);
 const stats=tradeStatistics(actual);assert.equal(stats.net,202.6);assert.equal(stats.wins,660);assert.equal(stats.losses,400);assert.equal(stats.breakeven,200);
 assert.equal(curves('100.00',actual,[]).at(-1).equity,302.6);
 const parsed=parseAtomicWorkspace(large,true);assert.equal(parsed.trades.filter(t=>t.cycle_id===reset).length,1260);
 assert.deepEqual(await snap(a),large);
 let pages=0;
 const paged=await readAllPages(async(from,to)=>{
  pages++;
  return ok(await a.from('trades').select(financialColumns.trades).eq('cycle_id',reset).order('closed_at',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false}).order('id').range(from,to),'real paginated financial rows');
 });
 assert.equal(pages,6);assert.deepEqual(paged.map(t=>t.id).sort(),expectedIds);
 assert.deepEqual(tradeStatistics(paged),stats);
 assert.equal((await snap(other)).snapshot.trades.some(t=>expectedIds.includes(t.id)),false);
 console.log('PASS: 1260 real API trades, 6 REST pages, atomic snapshot ID coverage and matching totals; RPC '+elapsed+' ms; serialized snapshot '+Buffer.byteLength(JSON.stringify(large))+' bytes');
 const session=ok(await b.rpc('list_my_login_sessions'),'snapshot B session').find(s=>s.is_current);
 ok(await a.rpc('revoke_my_other_tradego_session',{p_session_id:session.session_id}),'snapshot revoke B');
 assert((await b.rpc('my_tradego_workspace_snapshot',{p_include_details:true})).error,'revoked snapshot accepted');
 assert.deepEqual(await snap(a),large);
 console.log('PASS: atomic SQL workspace snapshot, exact decimals, 1260 additional rows, account isolation, revoked and anonymous denial');
}
