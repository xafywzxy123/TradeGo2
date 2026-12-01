import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const user = { id:'test-user', email:'offline@example.invalid', aud:'authenticated', app_metadata:{}, user_metadata:{} };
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
let insertRequests = 0;

const browser = await chromium.launch();
try {
  const context = await browser.newContext({viewport:{width:390,height:844}});
  const page = await context.newPage();
  page.on('pageerror', error => console.error('Browser error:', error.message));
  await context.route('https://bdzujkqrlfaafpqapwbo.supabase.co/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const send = json => route.fulfill({json});
    if (url.pathname.endsWith('/token')) {
      return send({access_token:token,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,expires_at:expiresAt,user});
    }
    if (url.pathname.endsWith('/auth/v1/user')) return send(user);
    if (url.pathname.endsWith('/accounts')) return send([account]);
    if (url.pathname.endsWith('/trading_cycles')) return send([cycle]);
    if (url.pathname.endsWith('/strategies')) return send(strategies);
    if (url.pathname.endsWith('/rpc/save_trade_with_strategies')) {
      const {p_trade_id:id,p_payload:payload,p_strategy_ids:ids,p_expected_version:version} = request.postDataJSON();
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
    if (url.pathname.endsWith('/trades')) {
      assert.equal(request.method(),'GET','legacy direct insert is forbidden');
      const key = url.searchParams.get('id')?.slice(3);
      return send(key ? [...cloud.values()].filter(row => row.id === key) : [...cloud.values()]);
    }
    return send([]);
  });
  await page.goto('http://127.0.0.1:4173/');
  await page.getByLabel('邮箱').fill(user.email);
  await page.getByLabel('密码',{exact:true}).fill('test-password');
  await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.getByRole('button',{name:'记一笔'}).waitFor();
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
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
  await page.getByLabel('测试策略甲').check();
  await page.getByLabel('测试策略乙').check();
  await page.getByRole('button',{name:'保存交易'}).click();
  await page.getByRole('heading',{name:'待同步交易'}).waitFor();
  assert.equal(cloud.size,0);
  await page.reload();
  await page.getByText('XAUUSD · $25.00',{exact:true}).waitFor();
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
  assert.deepEqual(modern.trade_strategies.map(s=>s.strategy_id).sort(),[stratA,stratB]);
  console.log('PASS: offline PWA reload, persisted trade, reconnect and response-loss deduplication');
} finally {
  await browser.close();
}
