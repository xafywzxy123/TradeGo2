import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';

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
const reportObjects = new Map();
const reportWrites = [];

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
    if (url.pathname.includes('/storage/v1/object/') && url.pathname.includes('/trade-reports/')) {
      const key = url.pathname.split('/trade-reports/')[1];
      if (request.method() === 'POST' || request.method() === 'PUT') {
        assert.equal(request.headers()['x-upsert'],'true');
        const body = request.postDataBuffer();
        const start = body.indexOf('%PDF-');
        const end = body.lastIndexOf('%%EOF');
        assert.ok(start >= 0 && end > start,'expected a PDF upload');
        reportObjects.set(key,body.subarray(start,end+5));
        reportWrites.push(key);
        return send({Key:'trade-reports/'+key});
      }
      if (request.method() === 'GET' && reportObjects.has(key)) {
        return route.fulfill({status:200,contentType:'application/pdf',body:reportObjects.get(key)});
      }
      return route.fulfill({status:404,json:{message:'Report not found'}});
    }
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

  // Export real browser-generated files, not mocked file bytes. Only the cloud API is mocked.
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
  await page.getByRole('button',{name:'导出报告',exact:true}).click();
  const reportForm = page.locator('#report-form');
  const format = reportForm.getByLabel('格式');
  const scope = reportForm.getByLabel('范围');
  const download = async () => {
    const event = page.waitForEvent('download',{timeout:90000});
    await reportForm.getByRole('button',{name:'生成并下载'}).click();
    const file = await event;
    const path = await file.path();
    return {name:file.suggestedFilename(),path,bytes:await readFile(path)};
  };
  const expectedNames = '测试策略甲、测试策略乙';
  const total = rows => rows.reduce((sum,row)=>sum+Number(row.final_net_pnl),0);

  await format.selectOption('json');
  const json = JSON.parse((await download()).bytes.toString('utf8'));
  assert.equal(json.currency,'USD');
  assert.equal(json.timezone,'UTC+02:00');
  assert.equal(json.trades.length,3);
  assert.equal(total(json.trades),30);
  const multi = json.trades.find(t=>t.final_net_pnl===25);
  assert.equal(multi.strategy,expectedNames);
  assert.equal(multi.closed_at,'2026-12-01 12:00');
  assert.equal(json.trades.find(t=>t.final_net_pnl===-5).strategy,'未分类');
  assert.ok(!json.trades.some(t=>t.symbol_code==='ETHUSD'));

  await format.selectOption('csv');
  const csv = (await download()).bytes.toString('utf8');
  assert.ok(csv.startsWith('\uFEFF'));
  assert.equal(csv.trim().split('\r\n').length,4);
  assert.ok(csv.includes('"'+expectedNames+'"'));
  assert.ok(csv.includes('"未分类"'));
  assert.ok(csv.includes("\"'=1+1\""),'CSV formula injection escaping');
  assert.ok(!csv.includes('ETHUSD'));

  await format.selectOption('xlsx');
  const xlsx = await download();
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(xlsx.bytes);
  const sheet = book.getWorksheet('交易记录');
  assert.equal(sheet.rowCount,4);
  const headers = sheet.getRow(1).values;
  const pnlCol = headers.indexOf('最终净盈亏 USD');
  const strategyCol = headers.indexOf('关联策略');
  assert.ok(pnlCol>0 && strategyCol>0);
  const data = [2,3,4].map(n=>({pnl:sheet.getRow(n).getCell(pnlCol).value,
    strategy:sheet.getRow(n).getCell(strategyCol).value}));
  assert.equal(data.reduce((sum,row)=>sum+row.pnl,0),30);
  assert.equal(data.find(row=>row.pnl===25).strategy,expectedNames);
  assert.equal(data.find(row=>row.pnl===-5).strategy,'未分类');

  // Date-scope uses the MT5 UTC+2 calendar; no deleted trades included.
  await scope.selectOption('date');
  await reportForm.locator('[name=start]').fill('2026-12-01');
  await reportForm.locator('[name=end]').fill('2026-12-01');
  await format.selectOption('json');
  const dated = JSON.parse((await download()).bytes.toString('utf8'));
  assert.equal(dated.trades.length,3);
  assert.equal(total(dated.trades),30);

  await scope.selectOption('cycle');
  await format.selectOption('pdf');
  for (const check of await reportForm.locator('[name=stages]').all()) await check.uncheck();
  const firstPdf = await download();
  const pdf = await PDFDocument.load(firstPdf.bytes);
  assert.ok(pdf.getPageCount()>0);
  const pdfText = path => execFileSync('pdftotext',['-enc','UTF-8',path,'-'],{encoding:'utf8'}).replace(/\s+/g,'');
  const firstText = pdfText(firstPdf.path);
  assert.ok(firstText.includes('交易3笔·净盈亏$30.00'),'PDF total should count each trade only once');
  assert.ok(firstText.includes(expectedNames));
  assert.ok(firstText.includes('测试策略乙（已停用）'));
  assert.ok(firstText.includes('未分类'));
  assert.ok(!firstText.includes('ETHUSD'));
  await reportForm.getByText('已更新本周期最新 PDF。',{exact:true}).waitFor();
  assert.equal(reportWrites.length,1);

  // Re-generate with changed mock data; the same private object key must be overwritten.
  modern.final_net_pnl=26;
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#report-form')?.querySelector('[name=format]')?.value==='csv');
  await page.locator('#report-form').getByLabel('格式').selectOption('pdf');
  for (const check of await page.locator('#report-form [name=stages]').all()) await check.uncheck();
  const secondPdf = await download();
  assert.ok(pdfText(secondPdf.path).includes('交易3笔·净盈亏$31.00'));
  await reportForm.getByText('已更新本周期最新 PDF。',{exact:true}).waitFor();
  assert.equal(reportWrites.length,2);
  assert.equal(reportWrites[0],user.id+'/'+cycle.id+'/report.pdf');
  assert.equal(reportWrites[1],reportWrites[0]);
  assert.equal(reportObjects.size,1);
  const latestEvent = page.waitForEvent('download',{timeout:90000});
  await reportForm.getByRole('button',{name:'下载本周期最新 PDF'}).click();
  const latest = await latestEvent;
  assert.ok(pdfText(await latest.path()).includes('交易3笔·净盈亏$31.00'));
  console.log('PASS: actual CSV/XLSX/JSON/PDF downloads, unique trade totals, date scope and mocked PDF overwrite/readback');

} finally {
  await browser.close();
}
