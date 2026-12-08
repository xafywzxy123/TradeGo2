import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const user={id:'00000000-0000-4000-8000-000000000019',email:'journals@example.invalid',aud:'authenticated',app_metadata:{},user_metadata:{}};
const expiry=Math.floor(Date.now()/1000)+3600;
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const token=[encode({alg:'HS256',typ:'JWT'}),encode({sub:user.id,exp:expiry,aud:'authenticated',role:'authenticated'}),'fixture'].join('.');
const backtest={id:'backtest',journal_mode:'backtest',initial_capital:'100.00',name:'主账户',version:1};
const live={id:'live',journal_mode:'live',initial_capital:'500.00',name:'实盘账户',version:1};
const makeCycle=(account,id,number,status,target)=>({id,account_id:account.id,cycle_number:number,name:'周期 '+number,
  status,initial_capital:account.initial_capital,ending_capital:status==='archived'?'110.00':null,backtest_trade_target:target});
const old=makeCycle(backtest,'old',1,'archived',null);
const current=makeCycle(backtest,'current',2,'active',100);
const liveCycle=makeCycle(live,'live-cycle',1,'active',null);
const makeTrade=(id,cycle,pnl,closed_at)=>({id,account_id:cycle.account_id,cycle_id:cycle.id,final_net_pnl:pnl,
  symbol_code:'XAUUSD',direction:'long',closed_at,deleted_at:null,version:1,
  strategy_ids:[],mistake_tag_ids:[],initial_risk_amount:null,r_multiple:null,open_price:null,close_price:null,
  quantity:null,initial_stop_price:null,final_stop_price:null,initial_risk_pct:null,planned_rr:null});
const backtestRows=[
  makeTrade('archived-order',old,'10.00','2026-11-02T02:00:00Z'),
  ...Array.from({length:99},(_,i)=>makeTrade('backtest-'+i,current,'1.00','2026-11-01T23:00:00Z')),
];
const liveRows=[];
const liveCash=[];
let liveStarted=false;
let archived=false;
const browser=await chromium.launch();
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.on('pageerror',error=>console.error('Browser error:',error.message));
  const routeCloud=async route=>{
    const request=route.request(),url=new URL(request.url());
    const send=json=>route.fulfill({json});
    if(url.pathname.endsWith('/token'))return send({access_token:token,refresh_token:'fixture',token_type:'bearer',expires_in:3600,expires_at:expiry,user});
    if(url.pathname.endsWith('/rpc/current_tradego_session_allowed'))return send(true);
    if(url.pathname.endsWith('/rpc/my_tradego_journal')){
      const mode=request.postDataJSON().p_mode;
      if(mode==='live'&&!liveStarted)return route.fulfill({body:'null',contentType:'application/json'});
      const snapshot={account:mode==='live'?live:backtest,cycles:mode==='live'?[liveCycle]:[current,old],
        trades:mode==='live'?liveRows:backtestRows,cash:mode==='live'?liveCash:[],strategies:[],tags:[],details:null};
      return send({snapshot,fingerprint:'a'.repeat(64)});
    }
    if(url.pathname.endsWith('/rpc/start_my_live_journal')){
      assert.equal(request.postDataJSON().p_initial_capital,'500');
      liveStarted=true;
      return send(live.id);
    }
    if(url.pathname.endsWith('/rpc/archive_trading_cycle')){
      assert.equal(request.postDataJSON().p_cycle_id,current.id);
      assert.equal(backtestRows.filter(t=>t.cycle_id===current.id).length,100);
      current.status='archived';current.ending_capital='200.00';archived=true;return send(current);
    }
    if(url.pathname.endsWith('/trades')){
      const rows=[...backtestRows,...liveRows];
      if(request.method()==='GET')return send(rows.filter(t=>t.id===url.searchParams.get('id')?.slice(3)));
      if(request.method()==='POST'){
        const payload=request.postDataJSON();
        const isLive=payload.account_id===live.id;
        assert.equal(payload.cycle_id,isLive?liveCycle.id:current.id);
        const trade={...makeTrade(payload.id,isLive?liveCycle:current,String(payload.final_net_pnl),payload.closed_at),...payload};
        (isLive?liveRows:backtestRows).push(trade);
        return route.fulfill({status:201,body:''});
      }
    }
    return send([]);
  };
  await page.route('https://bdzujkqrlfaafpqapwbo.supabase.co/**',routeCloud);

  async function login(device) {
    await device.goto('http://127.0.0.1:4173/');
    await device.getByLabel('邮箱').fill(user.email);
    await device.getByLabel('密码',{exact:true}).fill('test-password');
    await device.getByRole('button',{name:'登录',exact:true}).click();
  }

  async function addTrade(pnl,date,opened,duration){
    await page.getByRole('button',{name:'新增交易 · 记一笔'}).click();
    await page.getByLabel('最终净盈亏（USD）').fill(pnl);
    await page.locator('.journal-risk summary').click();
    await page.locator('input[name="initial_risk_amount"]').fill('5');
    const expected=Number(pnl)>0?(Number(pnl)/5).toFixed(2)+':1':'—';
    await page.locator('input[name="final_stop_price"]').fill('10');
    assert.equal(await page.locator('output[name="winning_ratio"]').textContent(),expected);
    await page.getByLabel('平仓时间 · UTC+2').fill(date);
    if(opened)await page.getByLabel('开仓时间 · UTC+2').fill(opened);
    assert.equal(await page.locator('.holding-preview output').textContent(),duration??'—');
    await page.getByRole('button',{name:'保存交易',exact:true}).click();
    await page.getByRole('heading',{name:'交易详情',exact:true}).waitFor();
    assert.equal(await page.locator('#editor dt').getByText('持仓时间',{exact:true}).locator('..').locator('dd').textContent(),duration??'—');
    assert.equal(await page.locator('#editor dt').getByText('实际盈亏比',{exact:true}).locator('..').locator('dd').textContent(),expected);
    await page.getByRole('button',{name:'关闭',exact:true}).click();
  }
  await login(page);
  await page.getByText('99 / 100 笔',{exact:true}).waitFor();
  assert.equal(await page.locator('#backtest-archive').count(),0);
  await addTrade('1','2026-11-02T06:00','2026-11-01T23:30','6 小时 30 分');
  await page.getByText('100 / 100 笔',{exact:true}).waitFor();
  assert.equal(await page.locator('.key-stats li').filter({hasText:'平均持仓时间'}).locator('strong').textContent(),'6 小时 30 分');
  assert.equal(await page.locator('#new-trade').count(),0);
  assert.equal(await page.locator('.key-stats li').filter({hasText:'平均实际盈亏比'}).locator('strong').textContent(),'0.20:1');
  await page.locator('#backtest-archive').click();
  await page.getByLabel('我已确认其他设备没有待同步交易').check();
  await page.getByRole('button',{name:'确认封存',exact:true}).click();
  await page.locator('#new-cycle').waitFor();
  assert.equal(archived,true);

  await page.getByRole('button',{name:'日历',exact:true}).click();
  assert.equal(await page.locator('#cycle').count(),0);
  const date=page.locator('[data-day="2026-11-02"]');
  await date.click();
  assert.equal(await date.locator('small').first().textContent(),'101 笔');
  assert.equal(await page.locator('#calendar-day-detail .trade-cycle-name').getByText('周期 1',{exact:true}).count(),1);
  await page.getByRole('button',{name:'首页',exact:true}).click();
  await page.getByLabel('交易周期',{exact:true}).selectOption(old.id);
  await page.getByRole('button',{name:'日历',exact:true}).click();
  assert.equal(await date.getAttribute('aria-pressed'),'true');

  await page.getByRole('button',{name:'实盘',exact:true}).click();
  await page.getByRole('button',{name:'设置初始资金',exact:true}).click();
  await page.getByLabel('实盘初始资金（USD）').fill('500');
  await page.getByRole('button',{name:'开启实盘记录',exact:true}).click();
  await page.locator('.live-period').waitFor();
  assert.equal(await page.locator('[data-live-range="month"]').getAttribute('aria-pressed'),'true');
  await addTrade('25','2026-11-02T09:00','2026-11-02T07:00','2 小时');
  for(const [id,key] of [['month','2026-11'],['day','2026-11-02'],['year','2026']]){
    await page.locator('[data-live-range="'+id+'"]').click();
    await page.locator('#live-period').selectOption(key);
    assert.equal(await page.locator('.live-metrics .metric').first().locator('strong').textContent(),'1');
    assert.equal(await page.locator('.live-metrics .metric').nth(1).locator('strong').textContent(),'$25.00');
    assert.equal(await page.locator('.live-metrics .metric').filter({hasText:'平均持仓时间'}).locator('strong').textContent(),'2 小时');
    assert.equal(await page.locator('.trade-time').getByText('持仓 2 小时',{exact:true}).count(),1);
    assert.equal(await page.locator('.trade-time').getByText('实际盈亏比 5.00:1',{exact:true}).count(),1);
    assert.equal(await page.locator('.live-metrics .metric').filter({hasText:'平均实际盈亏比'}).locator('strong').textContent(),'5.00:1');
  }
  await addTrade('-10','2026-12-01T09:00','2026-12-01T08:30','30 分');
  await addTrade('4','2026-12-02T09:00');
  liveCash.push({id:'live-deposit',account_id:live.id,cycle_id:liveCycle.id,type:'deposit',amount:'40.00',
    occurred_at:'2026-12-01T12:00:00Z',created_at:'2026-12-01T12:00:00Z',deleted_at:null});
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await page.locator('.live-metrics .metric').last().getByText('$559.00',{exact:true}).waitFor();
  await page.locator('[data-live-range="month"]').click();
  await page.locator('#live-period').selectOption('2026-12');
  assert.equal(await page.locator('.live-metrics .metric').nth(1).locator('strong').textContent(),'-$6.00');
  assert.equal(await page.locator('.live-metrics .metric').filter({hasText:'平均持仓时间'}).locator('strong').textContent(),'30 分');
  assert.equal(await page.locator('.live-metrics .metric').filter({hasText:'平均实际盈亏比'}).locator('strong').textContent(),'0.80:1');
  assert.equal(await page.locator('.trade-time').getByText('实际盈亏比 —',{exact:true}).count(),1);
  await page.getByRole('button',{name:'分析',exact:true}).click();
  assert.equal(await page.locator('.analysis-extra .metric').filter({hasText:'平均实际盈亏比'}).locator('strong').textContent(),'2.90:1');
  assert.equal(await page.locator('.analysis-extra .metric').filter({hasText:'最大实际盈亏比'}).locator('strong').textContent(),'5.00:1');
  assert.equal(await page.locator('.analysis-extra .metric').filter({hasText:'实际盈亏比中位数'}).locator('strong').textContent(),'2.90:1');
  assert.equal(await page.locator('#analysis-behavior .metric').filter({hasText:'平均持仓时间'}).locator('strong').textContent(),'1 小时 15 分');
  await page.getByRole('button',{name:'首页',exact:true}).click();
  const cashChart=page.getByRole('img',{name:'资金变化曲线',exact:true});
  assert.deepEqual(await cashChart.locator('circle title').allTextContents(),['2026-12-01 $555.00','2026-12-02 $559.00']);
  const pnlChart=page.getByRole('img',{name:'累计净盈亏曲线',exact:true});
  assert.deepEqual(await pnlChart.locator('circle title').allTextContents(),['2026-12-01 -$10.00','2026-12-02 -$6.00']);
  const anchorY=(await pnlChart.locator('polyline').getAttribute('points')).split(' ')[0].split(',')[1];
  assert.equal(Number(anchorY),Number(await pnlChart.locator('line[stroke="#61738c"]').getAttribute('y1')),
    'the period P/L chart should start from zero');
  for(const width of [320,390,820,1280]){
    await page.setViewportSize({width,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'live overview overflow at '+width);
  }
  // Reopen the installed app offline and queue a live trade. A second device
  // should see that trade exactly once when the first device reconnects.
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
  await page.context().setOffline(true);
  await page.getByRole('heading',{name:'离线交易录入',exact:true}).waitFor();
  await page.reload();
  await page.getByRole('heading',{name:'离线交易录入',exact:true}).waitFor();
  assert.equal(await page.locator('[data-journal="live"]').getAttribute('aria-pressed'),'true');
  await page.locator('#offline-trade').click();
  await page.getByLabel('最终净盈亏（USD）').fill('6');
  await page.getByLabel('平仓时间 · UTC+2').fill('2026-12-03T09:00');
  await page.getByRole('button',{name:'保存交易',exact:true}).click();
  await page.getByRole('heading',{name:'待同步交易',exact:true}).waitFor();
  await page.reload();
  await page.getByRole('heading',{name:'待同步交易',exact:true}).waitFor();
  const second=await browser.newPage({viewport:{width:820,height:1024}});
  await second.route('https://bdzujkqrlfaafpqapwbo.supabase.co/**',routeCloud);
  await login(second);
  await second.locator('[data-journal="live"]').click();
  await second.locator('.live-metrics .metric').last().getByText('$559.00',{exact:true}).waitFor();
  await page.context().setOffline(false);
  await page.locator('.live-metrics .metric').last().getByText('$565.00',{exact:true}).waitFor();
  await second.getByRole('button',{name:'刷新',exact:true}).click();
  await second.locator('.live-metrics .metric').last().getByText('$565.00',{exact:true}).waitFor();
  assert.equal(liveRows.filter(trade=>trade.final_net_pnl==='6').length,1);
  assert.equal(backtestRows.filter(trade=>trade.final_net_pnl==='6').length,0);
  await second.close();
  console.log('PASS: manual seal at 100, cross-cycle calendar, live setup and isolated daily/monthly/yearly stats');
}finally{await browser.close();}
