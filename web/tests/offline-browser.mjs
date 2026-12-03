import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';

const user = { id:'00000000-0000-4000-8000-000000000901', email:'offline@example.invalid', aud:'authenticated', app_metadata:{}, user_metadata:{} };
const account = { id:'test-account', name:'主账户', initial_capital:100, version:1 };
const cycle = { id:'test-cycle', account_id:account.id, cycle_number:1, initial_capital:100, status:'active' };
const expiresAt = Math.floor(Date.now() / 1000) + 3600;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = [
  encode({ alg:'HS256', typ:'JWT' }),
  encode({ sub:user.id, exp:expiresAt, aud:'authenticated', role:'authenticated' }),
  Buffer.from('mock-signature').toString('base64url'),
].join('.');
const stratA = '00000000-0000-4000-8000-000000000001';
const stratB = '00000000-0000-4000-8000-000000000002';
const strategies = [{id:stratA,name:'测试策略甲',is_active:true},{id:stratB,name:'测试策略乙',is_active:true}];
const cloud = new Map();
const tags=[{id:'tag-a',name:'冲动交易',category:'执行纪律',is_active:true,version:1},{id:'tag-b',name:'旧标签',category:'执行纪律',is_active:false,version:1}];
const cashRows=[];
let insertRequests = 0;
let optionalMail=true;
const imageFixtures=[];
const uploadedImageObjects=new Map();
let failQueuedImageMetadata=false;
let atomicEnabled=false,atomicReads=0;
let archiveRequests=0;
const forbiddenRequests=[];
const stops = new Map();

const browser = await chromium.launch();
try {
  const context = await browser.newContext({viewport:{width:390,height:844}});
  const page = await context.newPage();
  page.on('requestfailed',r=>console.error('Request failed:',new URL(r.url()).pathname,r.failure()?.errorText));
  page.on('pageerror', error => console.error('Browser error:', error.message));
  const handleCloud = async route => {
    const request = route.request();
    const url = new URL(request.url());
    const send = json => route.fulfill({json});
    // Record forbidden requests independently of route assertions; never silently mock a mutation.
    if((url.pathname.endsWith('/trades')&&request.method()==='DELETE')||/\/rpc\/(?:\w*trade_cleanup\w*|preview_trade_image_cleanup|send_security_mail|claim_security_mail|process_security_mail)$/.test(url.pathname)||url.pathname.includes('/functions/v1/tradego-maintenance')||url.pathname.includes('/trade-reports/')||/\/rpc\/.*report/.test(url.pathname)){
      forbiddenRequests.push(request.method()+' '+url.pathname);
      return route.fulfill({status:403,json:{message:'Forbidden fixture operation'}});
    }
    if (url.pathname.endsWith('/token')) {
      return send({access_token:token,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,expires_at:expiresAt,user});
    }
    if (url.pathname.endsWith('/auth/v1/user')){
      if(request.method()==='PUT'){
        assert.equal(request.postDataJSON().email,'new-test@example.invalid');
        assert.equal(url.searchParams.get('redirect_to'),'http://127.0.0.1:4173/?tg_callback=email_change');
        return send({...user,new_email:'new-test@example.invalid'});
      }
      return send(user);
    }
    if(url.pathname.endsWith('/rpc/my_tradego_workspace_snapshot')){
      if(!atomicEnabled)return route.fulfill({status:404,json:{code:'PGRST202',message:'Could not find the function public.my_tradego_workspace_snapshot(p_include_details) in the schema cache'}});
      assert.equal(request.postDataJSON().p_include_details,false);atomicReads++;
      const text=v=>v==null?null:String(v);
      const trades=[...cloud.values()].map(({trade_strategies,trade_mistake_tags,...row})=>({
        ...row,account_id:account.id,cycle_id:row.cycle_id??cycle.id,
        strategy_ids:(trade_strategies??[]).map(x=>x.strategy_id),
        mistake_tag_ids:(trade_mistake_tags??[]).map(x=>x.tag_id),
        ...Object.fromEntries(['final_net_pnl','initial_risk_amount','r_multiple','open_price','close_price','quantity','initial_stop_price','final_stop_price','initial_risk_pct','planned_rr'].map(k=>[k,text(row[k])]))
      }));
      const snapshot={account:{...account,initial_capital:String(account.initial_capital)},
        cycles:[{...cycle,initial_capital:String(cycle.initial_capital),ending_capital:text(cycle.ending_capital)}],trades,
        cash:cashRows.filter(c=>!c.deleted_at).map(c=>({...c,account_id:account.id,cycle_id:c.cycle_id??cycle.id,deleted_at:null,amount:String(c.amount)})),strategies,tags,
        details:null};
      const result=JSON.parse(JSON.stringify({snapshot,fingerprint:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')}));
      return send(result);
    }
    if(url.pathname.endsWith('/rpc/current_tradego_session_allowed'))return send(true);
    if(url.pathname.endsWith('/rpc/list_my_login_sessions'))return send([{device_label:'Android browser',created_at:'2026-12-01T01:00:00Z',last_refreshed_at:'2026-12-01T02:00:00Z',is_current:true,session_id:'00000000-0000-4000-8000-000000000010'},{device_label:'Tablet browser',created_at:'2026-12-01T01:00:00Z',last_refreshed_at:'2026-12-01T02:00:00Z',is_current:false,session_id:'00000000-0000-4000-8000-000000000011'}]);
    if(url.pathname.endsWith('/rpc/revoke_my_other_tradego_session')){
      assert.equal(request.postDataJSON().p_session_id,'00000000-0000-4000-8000-000000000011');return send(true);
    }
    if (url.pathname.endsWith('/logout')) {
      assert.ok(['local','others'].includes(url.searchParams.get('scope')));
      return route.fulfill({status:204,body:''});
    }
    if(url.pathname.endsWith('/user_settings')){
      if(request.method()==='PATCH')optionalMail=request.postDataJSON().optional_security_email;
      return send({optional_security_email:optionalMail});
    }
    if(url.pathname.endsWith('/trade_images')){

      const tradeId=url.searchParams.get('trade_id')?.slice(3),path=url.searchParams.get('storage_path')?.slice(3);
      if(request.method()==='POST'){
        const row=request.postDataJSON();
        if(failQueuedImageMetadata){failQueuedImageMetadata=false;return route.fulfill({status:503,json:{message:'fixture metadata unavailable'}});}
        assert.ok(!imageFixtures.some(i=>i.storage_path===row.storage_path),'duplicate image metadata');
        imageFixtures.push({...row,version:1,created_at:new Date().toISOString()});return send(null);
      }
      const rows=imageFixtures.filter(row=>(!tradeId||row.trade_id===tradeId)&&(!path||row.storage_path===path));
      return send(rows);
    }
    if(url.pathname.includes('/storage/v1/object/')&&url.pathname.includes('/trade-images/')){
      const key=url.pathname.split('/trade-images/')[1];
      if(request.method()==='POST'||request.method()==='PUT'){
        if(uploadedImageObjects.has(key))return route.fulfill({status:409,json:{message:'already exists'}});
        const body=request.postDataBuffer(),signature=Buffer.from([137,80,78,71,13,10,26,10]);
        const start=body.indexOf(signature),end=body.indexOf(Buffer.from('IEND'),start)+8;
        assert.ok(start>=0&&end>start);uploadedImageObjects.set(key,body.subarray(start,end));return send({Key:'trade-images/'+key});
      }
      if(request.method()==='GET'&&uploadedImageObjects.has(key))return route.fulfill({status:200,contentType:'image/png',body:uploadedImageObjects.get(key)});
      return route.fulfill({status:404,json:{message:'Fixture image not found'}});
    }
    if(url.pathname.endsWith('/rpc/archive_trading_cycle')){archiveRequests++;return route.fulfill({status:409,json:{message:'Archive is forbidden in this read-only fixture'}});}
    if (url.pathname.endsWith('/accounts')) return send([account]);
    if (url.pathname.endsWith('/trading_cycles')) return send([cycle]);
    if (url.pathname.endsWith('/strategies')) return send(strategies);
    if (url.pathname.endsWith('/mistake_tags')) return send(tags);
    if (url.pathname.endsWith('/cash_transactions')) return send(cashRows);
    if (url.pathname.endsWith('/rpc/save_trade_with_strategies')) {
      const {p_trade_id:id,p_payload:payload,p_strategy_ids:ids,p_expected_version:version,p_expected_strategy_ids:expected} = request.postDataJSON();
      if(version!==null){
        const row=cloud.get(id);
        assert.deepEqual(ids,expected,'editing must preserve all historical strategies');
        assert.deepEqual(expected,[stratA,stratB].sort());
        assert.equal(Object.hasOwn(payload,'trade_plan'),false);
        assert.equal(Object.hasOwn(payload,'review_status'),false);
        assert.equal(Object.hasOwn(payload,'followed_plan'),false);
        if(!row||row.version!==version||row.deleted_at)return send(null,409);
        Object.assign(row,payload);
        row.version++;
        return send({id,version:row.version});
      }
      assert.deepEqual(expected,[],'new queued trade must use the guarded RPC');
      assert.equal(version,null);
      assert.equal(Object.hasOwn(payload,'strategy_id'),false);
      assert.ok(Array.isArray(ids));
      assert.ok(!cloud.has(id),'duplicate RPC insert');
      insertRequests++;
      cloud.set(id,{...payload,id,user_id:user.id,created_at:new Date().toISOString(),version:1,
        trade_strategies:ids.map(strategy_id=>({strategy_id}))});
      if (insertRequests === 1) return route.abort('failed');
      return send({id,version:1});
    }
    if(url.pathname.endsWith('/trade_stop_history')){
      const tradeId=url.searchParams.get('trade_id')?.slice(3);
      const key=url.searchParams.get('id')?.slice(3);
      if(request.method()==='GET'){

        return send([...stops.values()].filter(row=>!tradeId||row.trade_id===tradeId));
      }
      if(request.method()==='POST'){
        const payload=request.postDataJSON();
        const row={...payload,id:'history-'+(stops.size+1),version:1,created_at:new Date().toISOString()};
        stops.set(row.id,row);return send(row);
      }
      const row=stops.get(key);
      if(!row)return send(null);
      if(request.method()==='PATCH'){Object.assign(row,request.postDataJSON());row.version++;return send({id:key});}
      if(request.method()==='DELETE'){stops.delete(key);return send({id:key});}
    }
    if (url.pathname.endsWith('/trades')) {
      const key = url.searchParams.get('id')?.slice(3);
      if(request.method()==='PATCH'){
        const row=cloud.get(key),version=Number(url.searchParams.get('version')?.slice(3));
        const payload=request.postDataJSON();
        assert.deepEqual(Object.keys(payload),['deleted_at'],'only soft delete/restore is allowed in this fixture');
        if(!row||row.version!==version)return send(null);
        row.deleted_at=payload.deleted_at;row.version++;
        return send({id:key});
      }
      assert.equal(request.method(),'GET','legacy direct insert is forbidden');
      return send(key ? [...cloud.values()].filter(row => row.id === key) : [...cloud.values()]);
    }
    return send([]);
  };
  await context.route('https://bdzujkqrlfaafpqapwbo.supabase.co/**',handleCloud);
  await page.goto('http://127.0.0.1:4173/');
  await page.getByLabel('邮箱').fill(user.email);
  await page.getByLabel('密码',{exact:true}).fill('test-password');
  await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.getByRole('button',{name:'记一笔'}).waitFor();
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
  const cachedAssets=await page.evaluate(async()=>{
    const keys=(await caches.keys()).filter(key=>key.startsWith('tradego2-shell:'));
    return (await Promise.all(keys.map(async key=>(await (await caches.open(key)).keys()).map(request=>request.url)))).flat();
  });
  assert.ok(cachedAssets.some(url=>/index-.*\.js$/.test(url)),'active app bundle must be cached');
  assert.ok(!cachedAssets.some(url=>/pdf-report-|NotoSansSC/.test(url)),'retired PDF assets must not be cached');
  await page.waitForFunction(id => Boolean(localStorage.getItem('tradego2:offline:' + id + ':workspace')), user.id);
  await context.setOffline(true);
  await page.reload();
  try {
    await page.getByRole('heading',{name:'离线交易录入'}).waitFor();
  } catch (error) {
    console.error('Offline reload:', await page.evaluate(id => ({
      online:navigator.onLine,
      screen:document.body.innerText.slice(0,500),
      serviceWorker:Boolean(navigator.serviceWorker.controller),
      activeSession:Boolean(localStorage.getItem('sb-bdzujkqrlfaafpqapwbo-auth-token')),
      workspaceSaved:Boolean(localStorage.getItem('tradego2:offline:' + id + ':workspace')),
    }),user.id));
    throw error;
  }
  await page.getByRole('button',{name:'记一笔'}).click();
  await page.getByLabel('最终净盈亏（USD）').fill('25');
  const editor=page.locator('#editor');
  assert.equal(await editor.locator('[name=strategy_ids],[name=trade_plan],[name=review_status],[name=followed_plan],[data-new-stage]').count(),0);
  assert.ok(await editor.locator('#new-trade-images + .journal-notes').count());
  await editor.getByLabel('方向').selectOption('short');
  await editor.getByLabel('开仓价').fill('2642.75');
  await editor.getByLabel('平仓价').fill('2637.42');
  await editor.locator('[data-movement]').getByText('+5.33',{exact:true}).waitFor();
  await editor.locator('[data-movement]').getByText('+533',{exact:true}).waitFor();
  await editor.getByLabel('入场原因').fill('阻力位确认');
  await editor.getByLabel('复盘反思').fill('下次等回踩');
  await page.getByRole('button',{name:'保存交易'}).click();
  await page.getByRole('heading',{name:'待同步交易'}).waitFor();
  assert.equal(cloud.size,0);
  await page.reload();
  await page.getByText('XAUUSD · $25.00',{exact:true}).waitFor();
  // Repeat cold navigation without a network. Closing the page exercises a new document
  // rather than only the reload path; the persistent browser context remains the same.
  for(let attempt=0;attempt<2;attempt++){
    await page.reload();
    await page.getByRole('heading',{name:'离线交易录入'}).waitFor();
    await page.getByText('XAUUSD · $25.00',{exact:true}).waitFor();
    assert.equal(cloud.size,0);
  }
  const reopened=await context.newPage();
  try{
    await reopened.goto('http://127.0.0.1:4173/');
    await reopened.getByRole('heading',{name:'离线交易录入'}).waitFor();
    await reopened.getByText('XAUUSD · $25.00',{exact:true}).waitFor();
  }finally{await reopened.close();}
  console.log('PASS: repeated offline reloads and new document with persisted queue');
  const legacyId = await page.evaluate(({userId,strategyId}) => {
    const prefix = 'tradego2:offline:' + userId + ':trade:';
    const key = Object.keys(localStorage).find(k => k.startsWith(prefix));
    const original = JSON.parse(localStorage.getItem(key));
    const id = crypto.randomUUID();
    const legacy = {id,queuedAt:new Date().toISOString(),payload:{...original.payload,final_net_pnl:'10',strategy_id:strategyId}};
    localStorage.setItem(prefix + id,JSON.stringify(legacy));
    return id;
  },{userId:user.id,strategyId:stratA});
  await context.setOffline(false);
  await page.getByRole('cell',{name:'$25.00',exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('#retry-sync') ||
    document.querySelector('#retry-sync').disabled === false);
  if (await page.getByRole('button',{name:'重试同步'}).isVisible()) {
    await page.getByRole('button',{name:'重试同步'}).click();
  }
  await page.getByRole('heading',{name:'待同步交易'}).waitFor({state:'hidden'});
  assert.equal(cloud.size,2);
  assert.equal(insertRequests,2);
  assert.deepEqual(cloud.get(legacyId).trade_strategies.map(s=>s.strategy_id),[stratA]);
  const modern = [...cloud.values()].find(row=>row.id!==legacyId);
  assert.deepEqual(modern.trade_strategies,[]);
  assert.equal(modern.entry_reason,'阻力位确认');
  assert.equal(modern.review_notes,'下次等回踩');
  assert.equal(Object.hasOwn(modern,'trade_plan'),false);
  assert.equal(Object.hasOwn(modern,'review_status'),false);
  assert.equal(Object.hasOwn(modern,'followed_plan'),false);
  // Exercise saved trade's independent history without changing the parent.
  await page.locator('[data-trade="'+modern.id+'"]').click();
  await page.getByText('移动止损历史',{exact:true}).click();
  await page.getByText('暂无移动止损历史',{exact:true}).waitFor();
  await page.locator('[data-stop-price]').fill('2505');
  await page.locator('[data-stop-time]').fill('2026-12-01T12:00');
  await page.locator('[data-stop-note]').fill('保护利润');
  await page.getByRole('button',{name:'新增止损记录'}).click();
  await page.getByText('止损历史已更新。',{exact:true}).waitFor();
  assert.equal(stops.size,1);
  await page.locator('[data-stop-edit]').click();
  await page.locator('[data-stop-price]').fill('2506');
  await page.getByRole('button',{name:'保存止损修改'}).click();
  await page.getByText('未记录 → 2506',{exact:true}).waitFor();
  assert.equal([...stops.values()][0].stop_price,'2506');
  await page.getByRole('button',{name:'关闭',exact:true}).click();
  console.log('PASS: offline PWA reload, persisted trade, reconnect and response-loss deduplication');
  // Simulate a historical row to check that hidden fields and associations survive editing.
  Object.assign(modern,{trade_strategies:[stratA,stratB].map(strategy_id=>({strategy_id})),
    review_status:'reviewed',trade_plan:'测试交易计划',emotion_before:'平静',followed_plan:true,chased:false});
  // Independent storage context represents a second device; both use the same mocked cloud.
  const secondContext=await browser.newContext({viewport:{width:820,height:1180}});
  try{
    await secondContext.route('https://bdzujkqrlfaafpqapwbo.supabase.co/**',handleCloud);
    const second=await secondContext.newPage();
    await second.goto('http://127.0.0.1:4173/');
    await second.getByLabel('邮箱').fill(user.email);
    await second.getByLabel('密码',{exact:true}).fill('test-password');
    await second.getByRole('button',{name:'登录',exact:true}).click();
    await second.getByRole('cell',{name:'$25.00',exact:true}).waitFor();
    assert.equal(await second.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes(':trade:')).length),0);
    assert.equal(cloud.size,2);
    assert.equal(insertRequests,2);
    await second.locator('[data-trade="'+modern.id+'"]').click();
    await second.getByRole('button',{name:'编辑交易',exact:true}).click();
    assert.equal(await second.getByLabel('入场原因').inputValue(),'阻力位确认');
    assert.equal(await second.getByLabel('复盘反思').inputValue(),'下次等回踩');
    await second.getByLabel('复盘反思').fill('第二台设备补充反思');
    await second.getByRole('button',{name:'保存交易',exact:true}).click();
    await second.getByText('第二台设备补充反思',{exact:true}).waitFor();
    assert.equal(modern.trade_plan,'测试交易计划');
    assert.equal(modern.followed_plan,true);
    assert.equal(modern.trade_strategies.length,2);
    await second.getByRole('button',{name:'关闭',exact:true}).click();
    await second.getByRole('button',{name:'退出',exact:true}).click();
    await second.getByRole('heading',{name:'登录',exact:true}).waitFor();
    const beforeSync=await page.locator('main').elementHandle();
    await page.getByRole('button',{name:'刷新',exact:true}).click();
    await page.waitForFunction(el=>!el.isConnected,beforeSync);
    await page.locator('[data-trade="'+modern.id+'"]').click();
    await page.locator('#editor').getByText('第二台设备补充反思',{exact:true}).waitFor();
    await page.getByRole('button',{name:'关闭',exact:true}).click();
    assert.equal(insertRequests,2);
    console.log('PASS: independent browser context receives synchronized trade and local sign-out preserves first context');
  }finally{await secondContext.close();}

  strategies[1].is_active = false;
  for (const row of cloud.values()) {
    row.closed_at = '2026-12-01T10:00:00Z';
    row.opened_at = '2026-12-01T09:00:00Z';
  }
  modern.review_notes = '=1+1';
  const plain = {...modern,id:'unclassified',symbol_code:'BTCUSD',final_net_pnl:-5,
    trade_strategies:[],review_notes:'no strategy'};
  const removed = {...plain,id:'recycled',symbol_code:'ETHUSD',final_net_pnl:999,deleted_at:'2026-12-01T11:00:00Z'};
  cloud.set(plain.id,plain);
  cloud.set(removed.id,removed);
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await page.getByRole('cell',{name:'-$5.00',exact:true}).waitFor();
  await mkdir('ui-screenshots',{recursive:true});
  await page.getByRole('button',{name:'首页',exact:true}).click();
  await page.locator('.capital-hero').waitFor();
  await page.locator('#pnl-chart').waitFor();
  await page.locator('#more-nav').click();
  await page.locator('nav [data-page=funds]').click();
  // Guard at dialog open and again at confirmation, even if the queue changed meanwhile.
  const sealPendingKey='tradego2:offline:'+user.id+':trade:seal-fixture';
  await page.evaluate(key=>localStorage.setItem(key,JSON.stringify({id:'seal-fixture',queuedAt:'2026-12-01T00:00:00Z',payload:{cycle_id:'test-cycle'}})),sealPendingKey);
  await page.locator('#fund-archive').click();
  await page.getByText('本机还有待同步交易，请先处理全部待同步记录，再封存周期。',{exact:true}).waitFor();
  assert.equal(await page.locator('#editor').evaluate(d=>d.open),false);
  assert.equal(archiveRequests,0);
  await page.evaluate(key=>localStorage.removeItem(key),sealPendingKey);
  await page.locator('#fund-archive').click();
  await page.getByLabel('我已确认其他设备没有待同步交易').check();
  await page.evaluate(key=>localStorage.setItem(key,JSON.stringify({id:'seal-fixture',queuedAt:'2026-12-01T00:00:00Z',payload:{cycle_id:'test-cycle'}})),sealPendingKey);
  await page.getByRole('button',{name:'确认封存',exact:true}).click();
  await page.locator('#editor').getByText('本机还有待同步交易，请先处理全部待同步记录，再封存周期。',{exact:true}).waitFor();
  assert.equal(archiveRequests,0);
  await page.evaluate(key=>localStorage.removeItem(key),sealPendingKey);
  await page.getByRole('button',{name:'关闭',exact:true}).click();
  console.log('PASS: cycle seal blocks local pending entries before opening and before submit');
  await page.getByRole('button',{name:'首页',exact:true}).click();
  await page.locator('[data-dash-range="week"]').click();
  assert.equal(await page.locator('[data-dash-range="week"]').getAttribute('aria-pressed'),'true');
  await page.locator('#dashboard-day').selectOption('2026-12-01');
  await page.getByRole('heading',{name:'2026-12-01 当日交易'}).waitFor();
  await page.locator('#dashboard-day').selectOption('');
  await page.locator('[data-dash-range="all"]').click();
  assert.equal(await page.locator('.core-metrics .metric').count(),4);
  await page.screenshot({path:'ui-screenshots/mobile-dashboard.png',fullPage:true});
  await page.getByRole('button',{name:'交易记录',exact:true}).first().click();
  assert.equal(await page.locator('.trade-table .trade-row').count(),3);
  await page.screenshot({path:'ui-screenshots/mobile-trades.png',fullPage:true});
  await page.locator('[data-trade="'+modern.id+'"]').click();
  await page.getByRole('heading',{name:'交易详情',exact:true}).waitFor();
  assert.equal(await page.locator('#editor input[name=final_net_pnl]').count(),0,'detail must be read-only by default');
  await page.screenshot({path:'ui-screenshots/mobile-trade-detail.png'});
  await page.getByRole('button',{name:'编辑交易',exact:true}).click();
  await page.getByRole('heading',{name:'编辑交易',exact:true}).waitFor();
  await page.getByRole('button',{name:'关闭',exact:true}).click();
  await page.getByRole('button',{name:'新增交易 · 记一笔'}).click();
  await page.getByRole('heading',{name:'新增交易',exact:true}).waitFor();
  await page.screenshot({path:'ui-screenshots/mobile-new-trade.png'});
  await page.getByRole('button',{name:'关闭',exact:true}).click();
  await page.locator('[data-trade-symbol="XAUUSD"]').click();
  assert.ok(await page.locator('.trade-table .trade-row').count()>0);
  await page.locator('[data-trade-symbol=""]').click();
  await page.getByRole('button',{name:'分析',exact:true}).click();
  await page.locator('#sequence-quality').waitFor();
  assert.ok((await page.locator('#sequence-quality').textContent()).includes('平仓时间完全相同'),'tied close fixture must not fabricate streaks');
  await page.locator('.analysis-details').waitFor();
  assert.equal(await page.locator('.analysis-kpis .metric').count(),6);
  assert.equal(await page.locator('.analysis-extra .metric').count(),4);
  assert.equal(await page.locator('#sequence-quality .chronology-metrics .metric').count(),6);
  await page.locator('#analysis-symbol').selectOption('BTCUSD');
  assert.equal(await page.locator('.analysis-kpis .metric').first().locator('strong').textContent(),'-$5.00');
  await page.locator('#analysis-direction').selectOption('short');
  await page.locator('#analysis-reset').click();
  await page.locator('[data-analysis-period="week"]').click();
  await page.locator('#analysis-group-select').selectOption('2026-11-30');
  assert.equal(await page.locator('#analysis-group-detail .trade-row').count(),3);
  await page.locator('#analysis-group-select').selectOption('');
  await page.locator('[data-analysis-period="day"]').click();
  await page.locator('#analysis-scope').selectOption('date');
  await page.locator('#analysis-from').fill('2026-12-01');
  await page.locator('#analysis-to').fill('2026-12-01');
  await page.locator('#analysis-reset').click();
  await page.screenshot({path:'ui-screenshots/mobile-analytics.png',fullPage:true});
  await page.getByRole('button',{name:'日历',exact:true}).click();
  await page.locator('[data-day="2026-12-01"]').waitFor();
  assert.equal(await page.locator('[data-day="2026-12-01"] .day-pnl').textContent(),'$30.00');
  assert.equal(await page.locator('[data-day="2026-12-02"] .day-pnl').count(),0);
  await page.locator('[data-day="2026-12-01"]').click();
  assert.equal(await page.locator('#calendar-day-detail .trade-row').count(),3);
  await page.locator('#calendar-day-detail [data-trade="'+modern.id+'"]').click();
  await page.getByRole('heading',{name:'交易详情',exact:true}).waitFor();
  await page.getByRole('button',{name:'关闭',exact:true}).click();
  await page.screenshot({path:'ui-screenshots/mobile-calendar.png',fullPage:true});
  await page.locator('[data-calendar-mode="year"]').click();
  assert.equal(await page.locator('[data-calendar-month]').count(),12);
  await page.screenshot({path:'ui-screenshots/mobile-calendar-year.png',fullPage:true});
  await page.locator('[data-calendar-month="2026-12"]').click();
  await page.getByRole('button',{name:'上个月',exact:true}).click();
  assert.equal(await page.locator('[data-day="2026-11-01"]').count(),1);
  await page.getByRole('button',{name:'下个月',exact:true}).click();
  await page.locator('[data-day="2026-12-01"]').waitFor();
  async function checkFloatingClearance(width){
    const info=await page.evaluate(()=>{
      const fab=document.querySelector('#new-trade'),main=document.querySelector('main'),nav=document.querySelector('.app-nav');
      if(!fab||!main||!nav)return null;
      const a=fab.getBoundingClientRect(),b=main.getBoundingClientRect(),n=nav.getBoundingClientRect();
      const overlap=(x,y)=>x.left<y.right&&x.right>y.left&&x.top<y.bottom&&x.bottom>y.top;
      return {fixed:getComputedStyle(fab).position==='fixed',mainOverlap:overlap(a,b),navOverlap:overlap(a,n),visible:a.left>=0&&a.right<=innerWidth&&a.top>=0&&a.bottom<=innerHeight};
    });
    assert.ok(info?.fixed&&info.visible,'floating add must remain visible at '+width);
    assert.equal(info.navOverlap,false,'floating action overlaps navigation at '+width);
    if(width>=768)assert.equal(info.mainOverlap,false,'floating action overlaps desktop/tablet content at '+width);
  }
  for(const width of [320,390,820,1280]){
    await page.setViewportSize({width,height:844});
    await page.getByRole('button',{name:'首页',exact:true}).click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'dashboard overflow at '+width);
    await checkFloatingClearance(width);
    const core=page.locator('.core-metrics');
    assert.equal(await core.locator('.metric').count(),4);
    assert.equal(await core.locator('.win-ring').count(),1);
    assert.match(await core.locator('.metric-evidence').innerText(),/^\d+ \/ \d+ 笔盈利$/);
    const cols=await core.evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length);
    assert.equal(cols,width<901?2:4,'dashboard metric columns at '+width);
    if(width===820)await page.screenshot({path:'ui-screenshots/tablet-dashboard.png',fullPage:true});
    if(width===1280){
      assert.equal(await page.locator('#pnl-chart').evaluate(e=>Math.round(e.getBoundingClientRect().height)),185);
      assert.equal(await page.locator('#chart').evaluate(e=>Math.round(e.getBoundingClientRect().height)),185);
      await page.screenshot({path:'ui-screenshots/desktop-dashboard.png',fullPage:true});
    }
    if(width===320)await page.screenshot({path:'ui-screenshots/compact-mobile-dashboard.png',fullPage:true});
    await page.getByRole('button',{name:'交易记录',exact:true}).first().click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'trades overflow at '+width);
    await checkFloatingClearance(width);
    if(width<768){
      const amount=page.locator('.trades-list .trade-pnl').first();
      assert.equal(await amount.locator('.trade-currency').isVisible(),true);
      assert.ok(await amount.locator('strong').evaluate(e=>parseFloat(getComputedStyle(e).fontSize)>=13));
      assert.ok(await page.locator('.trades-list .trade-r b').first().isVisible());
      await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
      const clear=await page.locator('.trade-pagination').evaluate(e=>e.getBoundingClientRect().bottom<=document.querySelector('.floating').getBoundingClientRect().top+1);
      assert.ok(clear,'last pagination must clear floating action at '+width);
      await page.evaluate(()=>window.scrollTo(0,0));
    }
    if(width===320)await page.screenshot({path:'ui-screenshots/compact-mobile-trades.png',fullPage:true});
    if(width===820)await page.screenshot({path:'ui-screenshots/tablet-trades.png',fullPage:true});
    if(width===1280){await page.locator('[data-trade="'+modern.id+'"]').click();await page.locator('#side-detail').waitFor();await checkFloatingClearance(width);await page.screenshot({path:'ui-screenshots/desktop-trades.png',fullPage:true});}
    await page.getByRole('button',{name:'分析',exact:true}).click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'analytics overflow at '+width);
    assert.equal(await page.locator('.analysis-kpis .win-ring').count(),1);
    assert.equal(await page.locator('.chronology-metrics').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),width<768?2:3);
    assert.ok(await page.locator('#analysis-behavior').evaluate(e=>Boolean(e.compareDocumentPosition(document.querySelector('#sequence-quality'))&Node.DOCUMENT_POSITION_FOLLOWING)),'keep original behavior section before candidate supplement');
    if(width===820)await page.screenshot({path:'ui-screenshots/tablet-analytics.png',fullPage:true});
    if(width===1280)await page.screenshot({path:'ui-screenshots/desktop-analytics.png',fullPage:true});
    await page.getByRole('button',{name:'日历',exact:true}).click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'calendar overflow at '+width);
    if(width===820)await page.screenshot({path:'ui-screenshots/tablet-calendar.png',fullPage:true});
    if(width===1280)await page.screenshot({path:'ui-screenshots/desktop-calendar.png',fullPage:true});
  }
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('button',{name:'策略与标签',exact:true}).click();
  assert.equal(await page.locator('.strategy-card').count(),2);
  await page.locator('#library-search').fill('测试策略甲');
  await page.locator('#library-search').press('Tab');
  assert.equal(await page.locator('.strategy-card').count(),1);
  await page.locator('#library-search').fill('');
  await page.locator('#library-search').press('Tab');
  await page.screenshot({path:'ui-screenshots/mobile-strategies.png',fullPage:true});
  await page.locator('[data-library-mode="tags"]').click();
  assert.equal(await page.locator('.tag-library-row').count(),2);
  await page.locator('#library-status').selectOption('inactive');
  assert.equal(await page.locator('.tag-library-row').count(),1);
  await page.locator('#library-status').selectOption('all');
  await page.screenshot({path:'ui-screenshots/mobile-tags.png',fullPage:true});
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('button',{name:'资金管理',exact:true}).click();
  assert.equal(await page.locator('.funds-hero .capital-total').textContent(),'$130.00');
  assert.equal(await page.locator('.cycle-history-row').count(),1);
  await page.screenshot({path:'ui-screenshots/mobile-funds.png',fullPage:true});
  for(const width of [320,820,1280]){
    await page.setViewportSize({width,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'funds overflow at '+width);
    if(width===1280)await page.screenshot({path:'ui-screenshots/desktop-funds.png',fullPage:true});
  }
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'更多',exact:true}).click();
  await page.getByRole('button',{name:'设置',exact:true}).click();
  assert.equal(await page.locator('.settings-section').count(),6);
  const fixedSettings=await page.locator('.settings-grid').innerText();
  const buildRow=page.locator('.settings-row').filter({has:page.getByText('构建编号',{exact:true})});
  assert.equal(await buildRow.count(),1);
  const expectedBuild=process.env.GITHUB_ACTIONS==='true'?process.env.GITHUB_SHA.slice(0,12):'本地构建 · 未标记';
  assert.equal(await buildRow.locator('small').textContent(),expectedBuild,'device-visible revision must match tested build');
  for(const label of ['深色 · 固定','简体中文 · 固定','USD · 固定','XAUUSD / BTCUSD / ETHUSD','MT5 UTC+2 · 固定','不限笔数 · 手动封存']) assert.ok(fixedSettings.includes(label),'fixed product setting missing: '+label);
  await page.screenshot({path:'ui-screenshots/mobile-settings.png',fullPage:true});
  await page.locator('#settings-sessions').click();
  await page.getByRole('heading',{name:'Android browser · 当前会话'}).waitFor();
  await page.getByRole('button',{name:'退出此会话',exact:true}).click();
  await page.getByRole('button',{name:'确认退出此会话',exact:true}).click();
  await page.getByText('已撤销此会话的 TradeGo 云端访问。',{exact:true}).waitFor();
  await page.locator('#settings-email').click();
  await page.getByLabel('新邮箱',{exact:true}).fill('new-test@example.invalid');
  await page.getByLabel('确认新邮箱').fill('wrong@example.invalid');
  await page.getByRole('button',{name:'发送验证邮件',exact:true}).click();
  await page.getByText('两次输入的邮箱不一致。').waitFor();
  await page.getByLabel('确认新邮箱').fill('new-test@example.invalid');
  await page.getByRole('button',{name:'发送验证邮件',exact:true}).click();
  await page.getByText('邮箱变更申请已提交，请按邮件提示完成验证。',{exact:true}).waitFor();
  await page.locator('#settings-other-sessions').click();
  await page.getByRole('button',{name:'确认退出其他设备',exact:true}).click();
  await page.getByText('其他会话退出请求成功；现有访问令牌可能在到期前仍有效。',{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>Boolean(localStorage.getItem('sb-bdzujkqrlfaafpqapwbo-auth-token'))));
  console.log('PASS: account session list, email request validation and other-session logout UI');
  await page.locator('#settings-security-mail').click();
  await page.getByLabel('接收可选安全邮件').uncheck();
  await page.getByRole('button',{name:'保存偏好',exact:true}).click();
  await page.getByText('偏好已保存；邮件发送尚未接入。',{exact:true}).waitFor();
  assert.equal(optionalMail,false);
  await page.locator('#settings-security-mail').click();
  assert.equal(await page.getByLabel('接收可选安全邮件').isChecked(),false);
  await page.getByRole('button',{name:'关闭',exact:true}).click();
  console.log('PASS: optional security mail preference UI persists opt-out');
  await page.locator('#settings-clear-cache').click();
  await page.getByRole('button',{name:'确认清理',exact:true}).click();
  await page.getByText('已清理本设备的已同步快照。联网刷新可重新下载。',{exact:true}).waitFor();
  assert.equal(await page.evaluate(id=>localStorage.getItem('tradego2:offline:'+id+':workspace'),user.id),null);
  assert.ok(await page.evaluate(()=>Boolean(localStorage.getItem('sb-bdzujkqrlfaafpqapwbo-auth-token'))));
  await page.locator('#settings-refresh').click();
  await page.waitForFunction(id=>Boolean(localStorage.getItem('tradego2:offline:'+id+':workspace')),user.id);
  console.log('PASS: confirmed local snapshot cleanup, auth preserved and snapshot rebuilt online');
  await page.getByRole('button',{name:'更多',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:/回收站/}).count(),0);
  await page.getByRole('button',{name:'交易记录',exact:true}).first().click();
  assert.equal(await page.locator('[data-trade="'+removed.id+'"]').count(),0);
  const timestamp=removed.deleted_at;
  const deleteFixture={...removed,id:'delete-fixture',deleted_at:null};
  cloud.set(deleteFixture.id,deleteFixture);
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await page.locator('[data-trade="'+deleteFixture.id+'"]').click();
  await page.getByRole('button',{name:'删除交易',exact:true}).click();
  await page.getByRole('heading',{name:'删除交易',exact:true}).waitFor();
  await page.getByRole('button',{name:'关闭',exact:true}).click();
  assert.equal(cloud.get(deleteFixture.id).deleted_at,null);
  await page.locator('[data-trade="'+deleteFixture.id+'"]').click();
  await page.getByRole('button',{name:'删除交易',exact:true}).click();
  await page.getByRole('button',{name:'确认',exact:true}).click();
  await page.locator('[data-trade="'+deleteFixture.id+'"]').waitFor({state:'detached'});
  assert.ok(cloud.get(deleteFixture.id).deleted_at);
  assert.equal(cloud.get(removed.id).deleted_at,timestamp);
  assert.equal(await page.locator('.trade-metrics .metric').first().locator('strong').textContent(),'3');
  console.log('PASS: no recycle entry, confirmation and versioned soft deletion');
  // Every navigation destination at each supported width, including compact More.
  for(const width of [320,390,820,1280]){
    await page.setViewportSize({width,height:844});
    for(const dest of ['overview','trades','analytics','calendar','library','funds','reports','settings']){
      const target=page.locator('nav [data-page="'+dest+'"]');
      if(!(await target.isVisible()))await page.locator('#more-nav').click();
      await target.click();
      assert.equal(await target.getAttribute('aria-current'),'page');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page '+dest+' overflow at '+width);
      if(dest==='settings')assert.equal(await page.locator('.settings-section').count(),6);
      // Only actionable controls; descriptive text about disabled features is allowed.
      const controls=await page.locator('main').getByRole('button').allTextContents();
      for(const label of controls)assert.ok(!/PDF|生成并下载|草稿箱|批量导入|导入交易|自动备份|手动备份|恢复备份|交易时段|亚洲盘|欧洲盘|美国盘|导出\s*(Excel|CSV|JSON)|注销账户|双重验证|回收站/i.test(label),'retired control on '+dest+': '+label);
      if(dest==='library'){
        await page.locator('[data-library-mode="tags"]').click();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'tags overflow at '+width);
        await page.locator('[data-library-mode="strategies"]').click();
      }
    }
  }
  await page.setViewportSize({width:390,height:844});
  await page.locator('#more-nav').click();
  await page.getByRole('button',{name:'数据中心',exact:true}).click();
  console.log('PASS: all eight navigation destinations and both library views at 320/390/820/1280 widths');
  assert.equal(await page.locator('.data-metrics .metric').count(),3);
  await page.screenshot({path:'ui-screenshots/mobile-data-center.png',fullPage:true});
  for(const width of [320,820,1280]){
    await page.setViewportSize({width,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'data center overflow at '+width);
    if(width===1280)await page.screenshot({path:'ui-screenshots/desktop-data-center.png',fullPage:true});
  }
  await page.setViewportSize({width:390,height:844});
  console.log('PASS: responsive restored UI navigation, dashboard, trade filters, analytics, 320/390/820/1280 layouts');
  assert.equal(await page.locator('#report-form, #preview-pdf, #share-pdf, #download-pdf').count(),0);
  atomicEnabled=true;
  const beforeAtomic=await page.locator('main').elementHandle();
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await page.waitForFunction(el=>!el.isConnected,beforeAtomic);
  assert.ok(atomicReads>0,'existing atomic cloud snapshot must still be read');
  // A synthetic screenshot, generated in the browser; no real user data.
  const imageFixtureBytes=Buffer.from(await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=540;c.height=960;
    const ctx=c.getContext('2d');ctx.fillStyle='#17212f';ctx.fillRect(0,0,540,960);
    ctx.fillStyle='#ffffff';ctx.font='32px sans-serif';ctx.fillText('TradeGo test image',24,90);
    ctx.strokeStyle='#22c55e';ctx.lineWidth=8;ctx.beginPath();ctx.moveTo(24,800);ctx.lineTo(240,500);ctx.lineTo(320,650);ctx.lineTo(510,170);ctx.stroke();
    return c.toDataURL('image/png').split(',')[1];
  }),'base64');

  // New trade selection supports multiple batches and removal.
  await page.getByRole('button',{name:'首页',exact:true}).click();
  await page.locator('.floating').click();
  const selection=page.locator('#new-trade-images');
  await selection.waitFor();
  await page.locator('[name=final_net_pnl]').fill('0.01');
  const uploadFixture=i=>({name:'new-image-'+i+'.png',mimeType:'image/png',buffer:imageFixtureBytes});
  await selection.locator('[data-new-files]').setInputFiles(Array.from({length:13},(_,i)=>uploadFixture(i)));
  await selection.locator('[data-new-files]').setInputFiles([uploadFixture(13),uploadFixture(14)]);
  await selection.getByRole('button',{name:'移除',exact:true}).last().click();
  await selection.getByText('14 张 · 2/2',{exact:true}).waitFor();
  await page.screenshot({path:'ui-screenshots/mobile-new-trade-attachments.png',fullPage:true});
  for(const width of [320,390,820,1280]){
    await page.setViewportSize({width,height:844});
    assert.ok(await selection.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'attachment picker overflow at '+width);
    assert.equal(await selection.locator('[data-new-count]').innerText(),'14 张 · 2/2');
    if(width===820)await page.screenshot({path:'ui-screenshots/tablet-new-trade-attachments.png',fullPage:true});
  }
  await page.setViewportSize({width:390,height:844});
  failQueuedImageMetadata=true;
  const insertBefore=insertRequests;
  await page.getByRole('button',{name:'保存交易',exact:true}).click();
  await page.getByRole('heading',{name:'交易详情',exact:true}).waitFor();
  await page.getByRole('button',{name:'关闭',exact:true}).click();
  await page.getByText('含 14 张截图',{exact:false}).waitFor();
  assert.equal(insertRequests,insertBefore+1);
  await page.reload();
  await page.getByRole('button',{name:'首页',exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('.sync-status')?.textContent.includes('待同步'));
  assert.equal(insertRequests,insertBefore+1,'attachment retry must not create a duplicate trade');
  assert.equal(uploadedImageObjects.size,14);
  const newImages=imageFixtures.filter(i=>i.file_name?.startsWith('new-image-'));
  assert.equal(newImages.length,14);assert.equal(new Set(newImages.map(i=>i.storage_path)).size,14);
  assert.ok(newImages.every(i=>i.storage_path.includes('/other/')));
  assert.deepEqual(forbiddenRequests,[],'no report, cleanup or maintenance requests');
  console.log('PASS: new trade 14 attachments, partial response failure, reload recovery and no duplicate trade/image');

} finally {
  await browser.close();
}
