// Isolated browser performance fixture. No request reaches the hosted Supabase.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {performance} from 'node:perf_hooks';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {PDFDocument} from 'pdf-lib';
const origin='http://127.0.0.1:4173',host='https://bdzujkqrlfaafpqapwbo.supabase.co';
const user={id:'00000000-0000-4000-8000-000000000902',email:'stress@example.invalid',aud:'authenticated',app_metadata:{},user_metadata:{}};
const account={id:randomUUID(),name:'主账户',initial_capital:'100.00',version:1};
const cycle={id:randomUUID(),account_id:account.id,cycle_number:1,initial_capital:'100.00',ending_capital:null,status:'active',version:1};
const expiresAt=Math.floor(Date.now()/1000)+3600,encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
const token=[encode({alg:'HS256',typ:'JWT'}),encode({sub:user.id,exp:expiresAt,aud:'authenticated',role:'authenticated'}),'fixture'].join('.');
const values=['0.01','-0.03','0.00','1.27','-0.25'];
const day=i=>new Date(Date.UTC(2023,0,1,12)+i*86400000).toISOString();
const defaults={initial_risk_amount:null,r_multiple:null,open_price:null,close_price:null,quantity:null,initial_stop_price:null,final_stop_price:null,initial_risk_pct:null,planned_rr:null,deleted_at:null,strategy_ids:[],mistake_tag_ids:[]};
const trades=Array.from({length:1260},(_,i)=>({...defaults,id:randomUUID(),user_id:user.id,account_id:account.id,cycle_id:cycle.id,symbol_code:['XAUUSD','BTCUSD','ETHUSD'][i%3],direction:i%2?'long':'short',final_net_pnl:i<1200?values[i%5]:'999.00',closed_at:day(i),opened_at:new Date(Date.parse(day(i))-3600000).toISOString(),created_at:day(i),deleted_at:i>=1200?day(i):null,version:1,review_notes:'STRESS-'+String(i).padStart(4,'0')}));
const originalLive=trades.filter(t=>!t.deleted_at);
const measures={},errors=[],unexpected=[];let writes=0,snapshots=0;
const browser=await chromium.launch();
try{
 const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,acceptDownloads:true});
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url()),req=route.request(),send=json=>route.fulfill({json});
  if(u.origin===origin)return route.continue();
  if(u.origin!==host){unexpected.push(u.origin);return route.abort();}
  const path=u.pathname;
  if(path.endsWith('/token'))return send({access_token:token,refresh_token:'stress-refresh',token_type:'bearer',expires_in:3600,expires_at:expiresAt,user});
  if(path.endsWith('/auth/v1/user'))return send(user);
  if(path.endsWith('/rpc/current_tradego_session_allowed'))return send(true);
  if(path.endsWith('/rpc/my_trade_cleanup_status'))return send({enabled:false,jobs:[]});
  if(path.endsWith('/rpc/my_tradego_workspace_snapshot')){
   snapshots++;
   const include=req.postDataJSON().p_include_details;
   const snapshot={account,cycles:[cycle],trades,cash:[],strategies:[],tags:[],details:include?Object.fromEntries(trades.filter(t=>!t.deleted_at).map(t=>[t.id,{stops:[],images:[]}])):null};
   return send({snapshot,fingerprint:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')});
  }
  if(path.endsWith('/rpc/save_trade_with_strategies')){
   const p=req.postDataJSON();assert.equal(p.p_expected_version,null);assert.deepEqual(p.p_expected_strategy_ids,[]);assert(!trades.some(t=>t.id===p.p_trade_id));
   writes++;
   const row={...defaults,...p.p_payload,id:p.p_trade_id,user_id:user.id,version:1,created_at:new Date().toISOString(),strategy_ids:[],mistake_tag_ids:[]};
   for(const k of ['final_net_pnl','initial_risk_amount','r_multiple','open_price','close_price','quantity','initial_stop_price','final_stop_price','initial_risk_pct','planned_rr'])row[k]=row[k]==null?null:String(row[k]);
   trades.push(row);return send({id:row.id,version:1});
  }
  if(path.endsWith('/trades')&&req.method()==='GET'){
   const id=u.searchParams.get('id')?.slice(3);return send(trades.filter(t=>t.id===id).map(t=>({id:t.id})));
  }
  unexpected.push(req.method()+' '+path);
  return route.fulfill({status:403,json:{message:'Unexpected fixture request'}});
 });
 const page=await context.newPage();page.setDefaultTimeout(30000);
 page.on('pageerror',e=>errors.push(e.message));
 const cdp=await context.newCDPSession(page);await cdp.send('Performance.enable');
 async function measure(name,action){
  const start=performance.now();await action();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const m=await cdp.send('Performance.getMetrics');
  measures[name]={elapsedMs:Math.round(performance.now()-start),jsHeapBytes:Math.round(m.metrics.find(x=>x.name==='JSHeapUsedSize')?.value??0),domNodes:m.metrics.find(x=>x.name==='Nodes')?.value??0};
 }
 await page.goto(origin);
 await page.getByLabel('邮箱').fill(user.email);await page.getByLabel('密码',{exact:true}).fill('fixture-password');
 await measure('loginAndSnapshot',async()=>{await page.getByRole('button',{name:'登录',exact:true}).click();await page.locator('.capital-total').waitFor();});
 assert.equal(await page.locator('.capital-total').textContent(),'$340.00');
 assert.equal(await page.locator('.core-metrics .metric').last().locator('strong').textContent(),'1200');
 assert.equal(await page.locator('.capital-spark polyline').count(),1);
 const svgPoints=(await page.locator('.capital-spark polyline').getAttribute('points')).split(' ');
 assert.ok(svgPoints.length<=258);
 await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
 const storage=await page.evaluate(id=>{const raw=localStorage.getItem('tradego2:offline:'+id+':workspace');const parsed=JSON.parse(raw);return {bytes:new TextEncoder().encode(raw).length,keys:Object.keys(parsed).sort()};},user.id);
 assert.deepEqual(storage.keys,['account','cycles','strategies']);assert.ok(storage.bytes<10000);
 await mkdir('ui-screenshots/stress',{recursive:true});
 for(const width of [390,820,1280]){
  await page.setViewportSize({width,height:844});
  await page.getByRole('button',{name:'首页',exact:true}).click();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:'ui-screenshots/stress/dashboard-'+width+'.png',fullPage:true});
 }
 await page.setViewportSize({width:390,height:844});
 await measure('tradeList',async()=>{await page.getByRole('button',{name:'交易记录',exact:true}).click();await page.locator('#trade-page-size').selectOption('50');});
 assert.equal(await page.locator('.trade-metrics .metric').first().locator('strong').textContent(),'1200');
 assert.equal(await page.locator('.trade-metrics .metric').nth(1).locator('strong').textContent(),'$240.00');
 const visited=[];
 await measure('all24Pages',async()=>{
  for(let i=0;i<24;i++){
   const rows=await page.locator('.trades-list [data-trade]').evaluateAll(nodes=>nodes.map(n=>n.dataset.trade));
   assert.equal(rows.length,50);visited.push(...rows);
   if(i<23)await page.locator('#trade-next').click();
  }
 });
 assert.equal(new Set(visited).size,1200);assert.deepEqual(visited.slice().sort(),originalLive.map(t=>t.id).sort());
 assert.equal(await page.locator('#trade-next').isDisabled(),true);
 await page.locator('.trade-advanced summary').first().click();await page.locator('#trade-search').fill('STRESS-0000');await page.locator('#trade-search').press('Tab');
 assert.equal(await page.locator('.trades-list [data-trade]').count(),1);
 assert.equal(await page.locator('.trades-list [data-trade]').getAttribute('data-trade'),trades[0].id);
 await measure('analytics',async()=>{await page.getByRole('button',{name:'分析',exact:true}).click();await page.locator('.analysis-kpis').waitFor();});
 assert.equal(await page.locator('.analysis-kpis .metric').first().locator('strong').textContent(),'$240.00');
 await page.locator('[data-analysis-period="month"]').click();
 assert.equal(await page.locator('#analysis-group-select option').count(),31);
 await measure('calendar',async()=>{await page.getByRole('button',{name:'日历',exact:true}).click();await page.locator('[data-calendar-mode="year"]').click();});
 assert.equal(await page.locator('[data-calendar-month]').count(),12);
 // Date report deliberately limits render workload to 60 trades while still
 // capturing the entire 1260-row workspace. No cycle report upload.
 await page.getByRole('button',{name:'更多',exact:true}).click();await page.getByRole('button',{name:'数据中心',exact:true}).click();
 const form=page.locator('#report-form');
 await form.locator('[name=scope]').selectOption('date');await form.locator('[name=start]').fill(day(0).slice(0,10));await form.locator('[name=end]').fill(day(59).slice(0,10));
 for(const box of await form.locator('[name=include_images]').all())await box.uncheck();
 let pdf;
 await measure('pdf60Trades',async()=>{
  const event=page.waitForEvent('download',{timeout:120000});await form.getByRole('button',{name:'生成并下载'}).click();pdf=await event;
 });
 const file=await pdf.path(),bytes=await readFile(file),doc=await PDFDocument.load(bytes,{updateMetadata:false});
 const extracted=execFileSync('pdftotext',['-enc','UTF-8',file,'-'],{encoding:'utf8'}).replace(/\s+/g,'');
 assert.ok(extracted.includes('交易60笔·净盈亏$12.00'));assert.ok(extracted.includes('截图完整性：应嵌入0张·已嵌入0张·缺失0张'));
 for(let i=0;i<60;i++)assert.ok(extracted.includes('STRESS-'+String(i).padStart(4,'0')));
 assert.ok(!extracted.includes('STRESS-0060'));assert.ok(!extracted.includes('STRESS-1200'));
 measures.pdf={pages:doc.getPageCount(),bytes:bytes.length};
 await writeFile('ui-screenshots/stress/60-trade-report.pdf',bytes);
 // Re-open offline; confirmed historical records are intentionally not cached.
 await context.setOffline(true);await page.reload();await page.getByRole('heading',{name:'离线交易录入'}).waitFor();
 await page.getByRole('button',{name:'记一笔'}).click();await page.getByLabel('最终净盈亏（USD）').fill('0.01');
 await page.getByRole('button',{name:'保存交易'}).click();await page.getByRole('heading',{name:'待同步交易'}).waitFor();
 assert.equal(writes,0);await page.reload();await page.getByText('XAUUSD · $0.01',{exact:true}).waitFor();
 await context.setOffline(false);await page.reload();await page.locator('.capital-total').waitFor();
 assert.equal(writes,1);assert.equal(await page.locator('.capital-total').textContent(),'$340.01');
 assert.equal(await page.locator('.core-metrics .metric').last().locator('strong').textContent(),'1201');
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 await writeFile('ui-screenshots/stress/measurements.json',JSON.stringify({fixtureTrades:1260,liveTrades:1200,snapshots,storage,measures},null,2));
 console.log('PASS: 1260 mocked browser rows, 1200 live IDs across 24 pages, 60-trade PDF, offline reload and one sync; measurements '+JSON.stringify(measures));
}finally{await browser.close();}
