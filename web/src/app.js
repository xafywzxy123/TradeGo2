import './style.css';
import {calendarMonth,calendarYear,calendarTone} from './calendar-view.js';
import {filterAnalytics,analysisSeries,behaviorStats} from './analytics-view.js';
import {chronologyStats,chronologyReason,percentText,streakText} from './chronology.js';
import { dashboardDays, dashboardWindow } from './dashboard.js';
import {sparkSamples} from './chart-samples.js';
import { stopTimeline, stopPayload } from './stop-history.js';
import { disciplineFields, reviewTextFields, reviewPayload, reviewStatusLabel, reviewBreakdown } from './review.js';
import { offlineStore, syncQueuedTrades, assertCycleSealReady } from './offline.js';
import { bindPwaControls, pwaControls, checkAppUpdate } from './install.js';
import { downloadFile, exportRows, readCycleReport, reportTrades, saveCycleReport, cycleReportRevision, assertReportRevision, samePdfBytes, previewPdf, sharePdf, readReportDetails, verifyReportSnapshot, checkCycleReportSource, captureCycleReportVersion } from './reports.js';
import {makeReportSource,sourceStatusText} from './report-source.js';
import {reportAnalysis} from './report-analysis.js';
import {SnapshotChangedError} from './snapshot.js';
import { calendarDays, groupTrades, shiftMonth, strategyBreakdown, strategyIdsOf, symbolBreakdown, tradeDay, tradeStatistics } from './analytics.js';
import { imageStage, readImages, signImages, stages, uploadQueuedImage, validateImage } from './images.js';
import {attachmentStore,persistAttachedTrade,persistImageAddition,reconcileAttachedTrades,syncAttachedTrade,withAttachmentRemoval,withAttachmentLock} from './attachment-queue.js';
import {newImageFields,bindNewImages} from './new-image-picker.js';
import {submitCleanup,cleanupStatusText} from './cleanup-status.js';
import { client, readStopHistory, writeStopHistory, deleteStopHistory, readTradeTags, readWorkspace, recoveryLanding, redirectTo, emailChangeLanding, emailChangeRedirectTo, setTradeTag, unwrap, writeCash, writeMistakeTag, writeStrategy, writeTrade, writeTradeWithStrategies, writeQueuedTrade } from './data.js';
import { cashDelta, cashCents, usdCents, sumCents, fromCents, compareTrades, FinancialDataError, curves, money, serverInput, serverTime, summarize } from './metrics.js';

const root = document.querySelector('#app');
const dialog = document.querySelector('#editor');
const symbols = ['XAUUSD', 'BTCUSD', 'ETHUSD'];
const sourceRevision=__TRADEGO_SOURCE_REVISION__;
const buildLabel=/^[0-9a-f]{40}$/.test(sourceRevision)?sourceRevision.slice(0,12):'本地构建 · 未标记';
const strategyActive = s => s.is_active !== false && !s.deleted_at;
const strategyDirection = { long: '做多', short: '做空', both: '双向' };
const cashTypes = { deposit: '存入', withdrawal: '取出', adjustment: '调整' };
const state = { user: null, workspace: null, cycle: null, page: 'overview', authMode: emailChangeLanding ? 'emailChange' : recoveryLanding ? 'recoveryPending' : 'login', period: 'day', allAnalytics: false, analyticsSymbol: '', analyticsStrategy: '', month: null, day: null, more: false, tradeSymbol: '', tradeDirection: '', tradeResult: '', tradeSearch: '', dashboardRange:'all', dashboardDay:null, tradeSelected:null, tradePage:1, tradePageSize:10, tradeFrom:'', tradeTo:'', analysisScope:'cycle', analysisFrom:'', analysisTo:'', analysisDirection:'', analysisStrategies:[], analysisGroup:'', analysisEquityCycle:null, calendarMode:'month', libraryMode:'strategies', libraryStatus:'all', librarySearch:'', cashFilter:'', recycleScope:'all', recycleSymbol:'', recycleSearch:'', recycleSelected:[] };
let recoveryUserId = null;
const recovering = () => state.authMode.startsWith('recovery') || state.authMode==='emailChange';
let loadVersion = 0;
let chartObserver;
let pendingSync;
let newImages=null;
let syncErrors = new Map();
let offlineMode = false;
let syncedAt=null;
const pageScroll=new Map();
const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const dateText = value => value ? serverInput(value).replace('T', ' ') : '—';
const title = cycle => cycle.name || '周期 ' + cycle.cycle_number;
const brand = '<div class="brand"><span class="mark" aria-hidden="true">↗</span> TradeGo <span class="version">2.0</span></div>';

function notice(target, value, error = false) {
  const area = target.querySelector(':scope > [role="status"]') ?? target.querySelector('[role="status"]');
  area.textContent = value;
  area.classList.toggle('error', error);
}

async function submit(form, action) {
  const button = form.querySelector('[type="submit"]');
  if(form.dataset.saving==='true')return;
  form.dataset.saving='true';
  button.disabled = true;
  notice(form, '');
  try {
    await action(new FormData(form));
  } catch (error) {
    notice(form, error.message || '操作失败，请重试。', true);
  } finally {
    button.disabled = false;
    delete form.dataset.saving;
  }
}

function renderAuth() {
  const mode = state.authMode;
  const captions = { login: '登录', signup: '注册', reset: '发送重置邮件', recovery: '更新密码' };
  const recoveryMessages = {
    emailChange: ['邮箱验证链接已返回','此页面不代表邮箱已经修改成功。请完成旧邮箱及新邮箱收到的验证要求，再返回登录并使用已确认的邮箱登录。'],
    recoveryPending: ['正在验证重置链接','正在验证邮箱链接，请勿关闭页面。'],
    recoveryError: ['重置链接无效','链接可能已过期、已使用或无法验证，请重新申请重置邮件。'],
    recoveryDone: ['密码已更新','请返回登录页面，使用新密码登录。'],
  };
  if (recoveryMessages[mode]) {
    const [heading, message] = recoveryMessages[mode];
    root.innerHTML = `<main class="auth"><section class="auth-card">${brand}<h1>${heading}</h1>
      <p role="status">${message}</p><div class="auth-actions">${mode === 'recoveryError' ? '<button data-auth="reset">重新发送重置邮件</button>' : ''}
      <button data-auth="login">返回登录</button></div></section></main>`;
    bindAuthNavigation(mode);
    return;
  }
  root.innerHTML = `<main class="auth"><section class="auth-card">${brand}
    <h1>${captions[mode]}</h1>
    <form id="auth-form">
      ${mode === 'recovery' ? '' : '<label>邮箱<input name="email" type="email" autocomplete="email" required></label>'}
      ${mode === 'reset' ? '' : `<label>${mode === 'recovery' ? '新密码' : '密码'}<input name="password" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" ${mode === 'login' ? '' : 'minlength="6"'} required></label>`}
      ${mode === 'recovery' ? '<label>确认新密码<input name="confirm_password" type="password" autocomplete="new-password" minlength="6" required></label>' : ''}
      <button class="primary" type="submit">${captions[mode]}</button>
      <p role="status"></p>
    </form>
    <div class="auth-actions">${mode === 'login'
      ? '<button data-auth="signup">创建账号</button><button data-auth="reset">忘记密码</button>'
      : '<button data-auth="login">返回登录</button>'}</div>
    <div class="auth-actions">${pwaControls}</div>
  </section></main>`;
  bindPwaControls(installInstructions);
  root.querySelector('#auth-form').onsubmit = event => {
    event.preventDefault();
    submit(event.currentTarget, async form => {
      const credentials = { email: form.get('email')?.trim(), password: form.get('password') };
      const target = event.target;
      if (mode === 'login') unwrap(await client.auth.signInWithPassword(credentials));
      if (mode === 'signup') {
        const result = unwrap(await client.auth.signUp({ ...credentials, options: { emailRedirectTo: redirectTo } }));
        if (!result.session) notice(target, '请查看邮箱中的验证邮件。');
      }
      if (mode === 'reset') {
        unwrap(await client.auth.resetPasswordForEmail(credentials.email, { redirectTo }));
        notice(target, '如果该邮箱可用，你将收到重置链接。');
      }
      if (mode === 'recovery') {
        if (!recoveryUserId || state.user?.id !== recoveryUserId) throw new Error('重置会话已失效，请重新申请邮件。');
        if (credentials.password !== form.get('confirm_password')) throw new Error('两次输入的新密码不一致。');
        const result = unwrap(await client.auth.updateUser({ password: credentials.password }));
        if (result.user?.id !== recoveryUserId) throw new Error('无法确认密码更新结果，请重新登录。');
        recoveryUserId = null;
        state.authMode = 'recoveryDone';
        renderAuth();
      }
    });
  };
  bindAuthNavigation(mode);
}

function bindAuthNavigation(mode) {
  root.querySelectorAll('[data-auth]').forEach(button => {
    button.onclick = async () => {
      if (state.authMode !== mode) return;
      button.disabled = true;
      try {
        if (recovering()) {
          // End the temporary recovery session before showing the login/reset form.
          if (state.user) unwrap(await client.auth.signOut({scope:'local'}));
          recoveryUserId = null;
          history.replaceState(null, '', location.pathname);
        }
        state.authMode = button.dataset.auth;
        renderAuth();
      } catch {
        notice(root, '退出恢复会话失败，请联网后重试。', true);
        button.disabled = false;
      }
    };
  });
}

function storeFor(userId) {
  return offlineStore(localStorage, userId);
}

function syncFor(userId) {
  if (pendingSync?.userId === userId) return pendingSync.promise;
  const task = { userId };
  const store=storeFor(userId),binary=attachmentStore(userId);
  const guard=()=>{if(state.user?.id!==userId)throw Error('请重新登录原账号后同步。');};
  task.promise = withAttachmentLock(userId,async()=>{
    await reconcileAttachedTrades(store,binary);guard();
    const verifyTrade=async(id,entry)=>{
      const trade=unwrap(await client.from('trades').select('id,cycle_id,deleted_at').eq('id',id).eq('user_id',userId).maybeSingle());
      if(!trade||trade.deleted_at||trade.cycle_id!==entry.payload.cycle_id)throw Error('关联交易不存在、已删除或周期已变化，截图任务保留。');
      const cycle=unwrap(await client.from('trading_cycles').select('id,status').eq('id',trade.cycle_id).maybeSingle());
      if(cycle?.status!=='active')throw Error('关联周期已封存，截图任务保留。');
    };
    return syncQueuedTrades(withAttachmentRemoval(store,binary),entry=>syncAttachedTrade({entry,binary,guard,verifyTrade,writeTrade:e=>writeQueuedTrade(userId,e),writeImage:(id,item)=>uploadQueuedImage(userId,id,item)}));
  }).finally(() => {
    if (pendingSync === task) pendingSync = null;
  });
  pendingSync = task;
  return task.promise;
}

async function refresh() {
  const version = ++loadVersion;
  const userId = state.user?.id;
  if (!userId || recovering()) return;
  const store = storeFor(userId);
  // Recover a committed binary bundle even if the browser closed before its marker was saved.
  await withAttachmentLock(userId,()=>reconcileAttachedTrades(store,attachmentStore(userId)));
  if(version!==loadVersion||state.user?.id!==userId)return;
  if (navigator.onLine) {
    // Only explicit server denial logs this session out. Network/older API failure
    // does not delete offline queues; RLS is the security boundary.
    const gate=await client.rpc('current_tradego_session_allowed');
    if(version!==loadVersion||state.user?.id!==userId)return;
    if(!gate.error&&gate.data===false){
      await client.auth.signOut({scope:'local'});
      store.clearSnapshot();
      return;
    }
    const failures = await syncFor(userId);
    if (version !== loadVersion || state.user?.id !== userId) return;
    syncErrors = failures;
  }
  let workspace;
  let localOnly = false;
  try {
    if (!navigator.onLine) throw new Error('当前离线。');
    workspace = await readWorkspace();
    workspace.cleanupJobs=[];workspace.cleanupEnabled=false;workspace.cleanupStatusKnown=false;
    try{
      const cleanup=await client.rpc('my_trade_cleanup_status');
      if(!cleanup.error&&Array.isArray(cleanup.data?.jobs)){
        workspace.cleanupJobs=cleanup.data.jobs;
        workspace.cleanupEnabled=cleanup.data.enabled===true;workspace.cleanupStatusKnown=true;
      }
    }catch{/* Older API/network: read-only preview remains, never enable deletion. */}
  } catch (error) {
    if (version !== loadVersion || state.user?.id !== userId) return;
    if(error instanceof FinancialDataError||error instanceof SnapshotChangedError)throw error;
    const snapshot = store.snapshot();
    if (!snapshot) throw error;
    workspace = { ...snapshot, trades: [], cash: [], tags: [] };
    localOnly = true;
  }
  if (version !== loadVersion || state.user?.id !== userId) return;
  offlineMode = localOnly;
  state.workspace = workspace;
  if (!localOnly) {
    syncedAt=new Date();
    try { store.saveSnapshot(workspace); } catch { /* Online use remains available if local storage is full. */ }
  }
  if (!workspace.cycles.some(c => c.id === state.cycle)) {
    state.cycle = (workspace.cycles.find(c => c.status === 'active') ?? workspace.cycles[0])?.id ?? null;
  }
  render();
}

function renderPending(entries) {
  if (!entries.length) return '';
  return `<section class="card pending-card"><div class="section-head"><h2>${entries.some(e=>e.attachmentOnly)?'待同步交易与截图':'待同步交易'}</h2>
    <button id="retry-sync" ${navigator.onLine ? '' : 'disabled'}>重试同步</button></div>
    <p class="muted pending-explanation">保存在本机 · 云端统计仅以已确认记录为准；截图任务未完成不代表交易尚未保存。</p><ul class="catalog">${entries.map(entry => `<li><div><strong>${html(entry.payload.symbol_code)} · ${entry.attachmentOnly?'补充截图':money(entry.payload.final_net_pnl)}</strong>
      <p class="muted">${entry.attachmentIds?.length?'含 '+entry.attachmentIds.length+' 张截图 · ':''}${html(syncErrors.get(entry.id) || dateText(entry.queuedAt) + ' · 待同步')}</p></div></li>`).join('')}</ul></section>`;
}

function renderOffline(workspace, entries) {
  chartObserver?.disconnect();
  const cycle = workspace.cycles.find(item => item.status === 'active');
  root.innerHTML = `<header class="top"><div class="top-inner">${brand}</div></header>
    <main class="shell"><div></div><div><div class="heading"><h1>离线交易录入</h1></div>
    <p role="status">无法读取云端数据。待同步交易保存在这台设备。</p>
    ${cycle ? `<section class="card"><p>${html(title(cycle))}</p><button class="primary" id="offline-trade">＋ 记一笔</button></section>`
      : '<section class="card"><p>请联网新建交易周期后再进行离线录入。</p></section>'}
    ${renderPending(entries)}${navigator.onLine && !entries.length ? '<button id="retry-sync">重新连接</button>' : ''}</div></main>`;
  const add = root.querySelector('#offline-trade');
  if (add) add.onclick = () => { state.cycle = cycle.id; tradeEditor(); };
  root.querySelector('#retry-sync')?.addEventListener('click', () => refresh().catch(workspaceError));
}

function workspaceError(error) {
  if(error instanceof FinancialDataError||error instanceof SnapshotChangedError){state.workspace=null;if(dialog.open)dialog.close();}
  if (state.workspace) {
    notice(root, navigator.onLine ? (error.message || '同步失败，请重试。') : '当前离线，暂时无法同步交易。', true);
    return;
  }
  root.innerHTML = `<main class="auth"><section class="auth-card">${brand}<h1>无法加载交易记录</h1>
    <p class="error">${html(navigator.onLine ? error.message : '当前离线，联网后可重新加载交易记录。')}</p><button class="primary">重试</button></section></main>`;
  root.querySelector('button').onclick = () => refresh().catch(workspaceError);
}

const pnlTone = n => Number(n)>0?'positive':Number(n)<0?'negative':'neutral';
const resultName = n => Number(n)>0?'盈利':Number(n)<0?'亏损':'保本';
const symbolMark = code => ({XAUUSD:'Au',BTCUSD:'₿',ETHUSD:'◆'})[code]??'•';
const pfText = n => n==null?'—':n===Infinity?'∞':n.toFixed(2);
const rateText = n => n==null?'—':(100*n).toFixed(1)+'%';
// Actual win count and rate drive the ring; never decorate with fabricated trends.
function winEvidence(stats,count){
  return {caption:stats.wins+' / '+count+' 笔盈利',progress:stats.winRate};
}
function metricCards(rows,extra='') {
  return '<div class="metrics '+extra+'">'+rows.map(([label,value,tone='',icon='',evidence=null])=>{
    const rate=evidence?.progress;
    const valid=typeof rate==='number'&&Number.isFinite(rate)&&rate>=0&&rate<=1;
    const detail=evidence?'<div class="metric-evidence"><small>'+html(evidence.caption)+'</small>'+(valid?'<i class="win-ring" aria-hidden="true" style="--win-fill:'+(rate*100)+'%"></i>':'')+'</div>':'';
    return `<section class="card metric ${tone}"><span>${icon?'<i class="metric-icon" aria-hidden="true">'+icon+'</i>':''}${label}</span><strong>${value}</strong>${detail}</section>`;
  }).join('')+'</div>';
}
function renderDistribution(trades) {
  const counts=symbols.map(code=>trades.filter(t=>t.symbol_code===code).length);
  const total=counts.reduce((a,b)=>a+b,0);
  const colors=['#f4b83f','#3786ff','#a47afa'];
  let offset=0;
  const segments=counts.map((count,i)=>{const start=offset;offset+=total?count/total*100:0;return colors[i]+' '+start+'% '+offset+'%';});
  return `<section class="card distribution"><div class="section-head"><h2>交易品种分布</h2></div>
    <div class="distribution-body"><div class="donut" role="img" aria-label="交易品种分布，共 ${total} 笔" style="--donut:${total?'conic-gradient('+segments.join(',')+')':'#263244'}"><div><strong>${total}</strong><small>总交易</small></div></div>
    <div class="distribution-legend">${symbols.map((code,i)=>`<div><span style="--symbol-color:${colors[i]}">${code}</span><b>${total?(100*counts[i]/total).toFixed(1):'0.0'}%</b></div>`).join('')}</div></div></section>`;
}
function renderTable(trades, recycled, emptyText = '这个周期还没有交易', full=false) {
  if (!trades.length) return `<div class="empty">${recycled ? '回收站为空' : emptyText}</div>`;
  return `<div class="table-wrap trade-table"><table role="table"><thead><tr><th>品种</th><th>方向</th><th>开仓 / 平仓 · UTC+2</th>${full?'<th class="desktop-price">开仓价</th><th class="desktop-price">平仓价</th><th class="desktop-price">仓位</th>':''}
    <th>净盈亏 (USD)</th><th>R 值</th><th>结果</th><th>操作</th></tr></thead><tbody>${trades.map(t => `<tr role="row" class="trade-row ${full&&state.tradeSelected===t.id?'selected-trade':''}">
    <td role="cell" class="trade-symbol"><span class="symbol-icon symbol-${html(t.symbol_code)}" aria-hidden="true">${symbolMark(t.symbol_code)}</span><strong>${html(t.symbol_code)}</strong>${t.review_status ? `<small class="review-label muted">${reviewStatusLabel(t.review_status)}</small>` : ''}</td>
    <td role="cell" class="trade-direction"><span class="pill ${t.direction==='long'?'positive':'negative'}">${t.direction === 'long' ? '做多' : '做空'}</span></td>
    <td role="cell" class="trade-time"><small>${dateText(t.opened_at)}</small><small>→ ${dateText(t.closed_at)}</small>${full&&(t.review_notes||t.entry_reason)?`<small class="trade-note">${html(t.review_notes||t.entry_reason)}</small>`:''}</td>
    ${full?`<td class="desktop-price">${html(t.open_price??'—')}</td><td class="desktop-price">${html(t.close_price??'—')}</td><td class="desktop-price">${html(t.quantity??'—')} ${html(t.quantity_unit??'')}</td>`:''}<td role="cell" class="trade-pnl ${pnlTone(t.final_net_pnl)}"><strong>${money(t.final_net_pnl)}</strong><small class="trade-currency" aria-hidden="true">USD</small></td>
    <td role="cell" class="trade-r"><small>R</small> <b>${t.r_multiple == null ? '—' : Number(t.r_multiple).toFixed(2)}</b></td>
    <td role="cell" class="trade-result"><span class="pill ${pnlTone(t.final_net_pnl)}">${resultName(t.final_net_pnl)}</span></td>
    <td role="cell" class="trade-action"><button class="row-action" data-trade="${html(t.id)}">${recycled ? '恢复' : '查看'} <span aria-hidden="true">›</span></button></td></tr>`).join('')}</tbody></table></div>`;
}
function renderTradeFilters() {
 return `<div class="card trade-filters"><div class="symbol-filters" aria-label="品种筛选">${['',...symbols].map(code=>`<button type="button" data-trade-symbol="${code}" aria-pressed="${state.tradeSymbol===code}">${code||'全部'}</button>`).join('')}</div>
 <details class="trade-advanced" ${state.tradeDirection||state.tradeResult||state.tradeSearch||state.tradeFrom||state.tradeTo?'open':''}><summary>方向、结果及更多筛选</summary><div class="filters"><label>方向<select id="trade-direction"><option value="">全部</option><option value="long" ${state.tradeDirection==='long'?'selected':''}>做多</option><option value="short" ${state.tradeDirection==='short'?'selected':''}>做空</option></select></label>
 <label>结果<select id="trade-result"><option value="">全部</option>${['盈利','亏损','保本'].map(x=>`<option ${state.tradeResult===x?'selected':''}>${x}</option>`).join('')}</select></label><label>搜索交易<input id="trade-search" type="search" placeholder="品种、复盘备注" value="${html(state.tradeSearch)}"></label></div><details class="trade-date-filter" ${state.tradeFrom||state.tradeTo?'open':''}><summary>日期筛选 · UTC+2</summary><div class="fields"><label>开始日期<input type="date" id="trade-from" value="${html(state.tradeFrom)}"></label><label>结束日期<input type="date" id="trade-to" value="${html(state.tradeTo)}"></label></div></details><button id="trade-reset" class="text-link">重置筛选</button></details></div>`;
}

function render() {
  chartObserver?.disconnect();
  const entries = storeFor(state.user.id).list();
  if (offlineMode) { renderOffline(state.workspace, entries); return; }
  const { account, cycles, trades, cash, strategies, tags } = state.workspace;
  const cycle = cycles.find(c => c.id === state.cycle);
  const active = cycles.find(c => c.status === 'active');
  const live = trades.filter(t => t.cycle_id === cycle?.id && !t.deleted_at);
  const recycled = state.page === 'recycle';
  const flows = cash.filter(c => c.cycle_id === cycle?.id);
  // Compute expensive projections only for the visible page; no change to the source rows.
  const points = ['overview','funds'].includes(state.page)?curves(cycle?.initial_capital ?? account.initial_capital, live, flows):null;
  const metric = state.page==='overview'?tradeStatistics(live):null;
  const dashRows=state.page==='overview'?dashboardWindow(dashboardDays(cycle?.initial_capital??account.initial_capital,live,flows),state.dashboardRange):[];
  const tabs = { overview: '首页', trades: '交易记录', analytics: '分析', calendar: '日历', library: '策略与标签', funds: '资金管理', reports: '数据中心', recycle: '回收站', settings: '设置' };
  const navIcons={overview:'⌂',trades:'▤',analytics:'▥',calendar:'▦',library:'◇',funds:'◎',reports:'▧',recycle:'⌫',settings:'⚙'};
  const corePages=['overview','trades','analytics','calendar'];
  const navButton=([id,label])=>`<button class="${corePages.includes(id)?'nav-core':'nav-extra'}" data-page="${id}" ${state.page===id?'aria-current="page"':''}><span class="nav-icon" aria-hidden="true">${navIcons[id]}</span><span>${label}</span></button>`;
  const recycleRows=trades.filter(t=>t.deleted_at&&(state.recycleScope==='all'||t.cycle_id===state.recycleScope)&&(!state.recycleSymbol||t.symbol_code===state.recycleSymbol)&&[t.symbol_code,t.review_notes,t.entry_reason,t.exit_reason].some(v=>String(v??'').toLowerCase().includes(state.recycleSearch.trim().toLowerCase()))).sort((a,b)=>Date.parse(b.deleted_at)-Date.parse(a.deleted_at));
  const cleanupJobs=state.workspace.cleanupJobs??[];
  const cleanupLocked=t=>cleanupJobs.some(j=>j.trade_id===t.id&&j.state!=='completed');
  const canRestore=t=>state.workspace.cleanupStatusKnown===true&&!cleanupLocked(t)&&cycles.some(c=>c.id===t.cycle_id&&c.status==='active');
  state.recycleSelected=state.recycleSelected.filter(id=>recycleRows.some(t=>t.id===id&&canRestore(t)));
  const filtered=state.page==='trades'?[...live].sort((a,b)=>compareTrades(b,a)).filter(t=>(!state.tradeFrom||(tradeDay(t)&&tradeDay(t)>=state.tradeFrom))&&(!state.tradeTo||(tradeDay(t)&&tradeDay(t)<=state.tradeTo))&&(!state.tradeSymbol||t.symbol_code===state.tradeSymbol)&&(!state.tradeDirection||t.direction===state.tradeDirection)&&(!state.tradeResult||resultName(t.final_net_pnl)===state.tradeResult)&&(!state.tradeSearch||[t.symbol_code,t.review_notes,t.entry_reason,t.exit_reason].some(v=>String(v??'').toLowerCase().includes(state.tradeSearch.toLowerCase())))):[];
  const filteredStats=state.page==='trades'?tradeStatistics(filtered):null;
  const pageCount=Math.max(1,Math.ceil(filtered.length/state.tradePageSize));if(state.page==='trades')state.tradePage=Math.min(pageCount,state.tradePage);
  const pageTrades=filtered.slice((state.tradePage-1)*state.tradePageSize,state.tradePage*state.tradePageSize);
  const selectedTrade=pageTrades.find(t=>t.id===state.tradeSelected)??pageTrades[0];
  const analysisTrades=state.page==='analytics'?filterAnalytics(trades,{cycle:cycle?.id,scope:state.analysisScope,from:state.analysisFrom,to:state.analysisTo,symbol:state.analyticsSymbol,direction:state.analysisDirection,strategies:state.analysisStrategies}):[];
  const equityCycles=state.analysisScope==='cycle'?(cycle?[cycle]:[]):cycles;
  const equityCycle=equityCycles.find(c=>c.id===state.analysisEquityCycle)??equityCycles[0];
  const equityRows=state.page==='analytics'&&equityCycle?dashboardDays(equityCycle.initial_capital,trades.filter(t=>t.cycle_id===equityCycle.id&&!t.deleted_at),cash.filter(c=>c.cycle_id===equityCycle.id)).filter(r=>state.analysisScope!=='date'||((!state.analysisFrom||r.day>=state.analysisFrom)&&(!state.analysisTo||r.day<=state.analysisTo))):[];
  const today=serverInput(new Date().toISOString()).slice(0,10);
  const currentMonth = today.slice(0, 7);
  const latestTrade = [...live].filter(t=>t.closed_at).sort((a,b)=>Date.parse(b.closed_at)-Date.parse(a.closed_at))[0];
  const month = state.month ?? (latestTrade ? tradeDay(latestTrade).slice(0, 7) : currentMonth);
  root.innerHTML = `<header class="top"><div class="top-inner">${brand}<div class="top-actions">
    ${state.page==='settings'?'':pwaControls}<span class="sync-status ${entries.length?'sync-pending':''}" aria-live="polite">${entries.length?'待同步 '+entries.length+(entries.some(e=>e.attachmentOnly)?' 项':' 笔'):syncedAt?'已同步 · '+serverInput(syncedAt.toISOString()).slice(5).replace('T',' '):'云端已连接'}</span><button id="refresh">刷新</button><button id="signout">退出</button></div></div></header>
    <div class="shell"><nav class="app-nav ${state.more?'more-open':''}" aria-label="页面">${Object.entries(tabs).filter(([id])=>corePages.includes(id)).map(navButton).join('')}<div class="nav-extra-menu">${Object.entries(tabs).filter(([id])=>!corePages.includes(id)).map(navButton).join('')}</div><button class="nav-more" id="more-nav" aria-expanded="${state.more}" ${!corePages.includes(state.page)?'data-active="true"':''}><span class="nav-icon" aria-hidden="true">•••</span><span>更多</span></button></nav>
    <main class="page-${state.page}"><div class="heading"><div><p class="muted">${html(account.name)} · USD</p><h1>${tabs[state.page]}</h1></div>
    <div class="cycle-actions">
      ${cycles.length ? `<select id="cycle" aria-label="交易周期">${cycles.map(c =>
        `<option value="${html(c.id)}" ${c.id === cycle?.id ? 'selected' : ''}>${html(title(c))}${c.started_at?' · '+dateText(c.started_at).slice(0,10):''}${c.archived_at?' ~ '+dateText(c.archived_at).slice(0,10):''} · ${c.status === 'active' ? '进行中' : '已封存'}</option>`).join('')}</select>` : ''}
      ${!active && ['overview','trades','calendar','analytics'].includes(state.page) ? '<button id="new-cycle" class="primary">新建周期</button>' : ''}
      ${cycle?.status === 'active' && ['overview','trades','calendar','analytics'].includes(state.page) ? '<button id="archive">封存</button>' : ''}
    </div></div><p role="status"></p>
    ${renderPending(entries)}
    ${state.page==='overview'?renderDashboard(cycle,account,live,flows,points,metric,dashRows):''}
    ${state.page==='trades'?renderTradeFilters()+metricCards([['总交易笔数',filtered.length,'','▥'],['总净盈亏',money(filteredStats.net),pnlTone(filteredStats.net),'↗'],['胜率',rateText(filteredStats.winRate),'','◉',winEvidence(filteredStats,filtered.length)],['PF',pfText(filteredStats.profitFactor),'','∑']],'trade-metrics'):''}
    ${state.page === 'funds' ? renderFunds(cycle, account, flows, points, cycles, live) :
    state.page === 'library' ? renderLibrary(strategies, tags, trades.filter(t=>!t.deleted_at)) :
    state.page === 'analytics' ? renderAnalytics(analysisTrades, strategies, tags, equityCycles, equityCycle, equityRows, trades.filter(t=>t.cycle_id===equityCycle?.id&&!t.deleted_at&&!t.closed_at),state.analysisScope==='cycle'&&!state.analyticsSymbol&&!state.analyticsDirection&&!state.analysisStrategies.length?cycle:null) :
    state.page === 'calendar' ? renderCalendar(live, month, state.day, today) :
    state.page === 'reports' ? renderDataCenter(cycle,trades,cycles,entries) :
    state.page==='settings'?renderSettings(account,entries):
    state.page==='recycle'?renderRecycle(recycleRows,cycles,trades.filter(t=>t.deleted_at).length,canRestore,cleanupJobs):
    state.page==='trades'?renderTradePage(pageTrades,selectedTrade,filtered.length,pageCount):''}
    </main></div>${cycle?.status === 'active' && !recycled && ['overview', 'trades'].includes(state.page) ? '<button class="primary floating" id="new-trade" aria-label="新增交易 · 记一笔">＋ 新增交易</button>' : ''}`;
  const bind = (selector, action) => {
    const node = root.querySelector(selector);
    if (node) node.onclick = action;
  };
  root.querySelectorAll('[data-page]').forEach(button => button.onclick = () => {
    pageScroll.set(state.page,window.scrollY);
    state.page = button.dataset.page;
    state.more=false;
    render();
    window.scrollTo(0,pageScroll.get(state.page)??0);
  });
  root.querySelectorAll('[data-trade]').forEach(button => button.onclick = () => {
    const trade=trades.find(t=>t.id===button.dataset.trade);if(!trade)return;
    if(recycled&&(!state.workspace.cleanupStatusKnown||cleanupLocked(trade))){notice(root.querySelector('main'),'该交易正在永久删除流程中，不可恢复或编辑。请查看删除任务。');return;}
    if(recycled)tradeEditor(trade,true);
    else if(state.page==='trades'&&matchMedia('(min-width:1150px)').matches){state.tradeSelected=trade.id;render();}
    else tradeDetail(trade);
  });
  bind('#more-nav',()=>{state.more=!state.more;render();});
  root.querySelectorAll('[data-dash-range]').forEach(b=>b.onclick=()=>{
    state.dashboardRange=b.dataset.dashRange;state.dashboardDay=null;const y=scrollY;render();window.scrollTo(0,y);root.querySelector('[data-dash-range="'+state.dashboardRange+'"]')?.focus({preventScroll:true});
  });
  const daySelect=root.querySelector('#dashboard-day');
  if(daySelect)daySelect.onchange=()=>{state.dashboardDay=daySelect.value||null;const y=scrollY;render();window.scrollTo(0,y);root.querySelector('#dashboard-day')?.focus({preventScroll:true});};
  root.querySelectorAll('[data-trade-symbol]').forEach(b=>b.onclick=()=>{state.tradeSymbol=b.dataset.tradeSymbol;state.tradePage=1;state.tradeSelected=null;render();});
  bind('#trade-reset',()=>{state.tradeSymbol=state.tradeDirection=state.tradeResult=state.tradeSearch=state.tradeFrom=state.tradeTo='';state.tradePage=1;state.tradeSelected=null;render();});
  bind('#trade-prev',()=>{state.tradePage--;state.tradeSelected=null;render();});bind('#trade-next',()=>{state.tradePage++;state.tradeSelected=null;render();});
  const pageSize=root.querySelector('#trade-page-size');if(pageSize)pageSize.onchange=()=>{state.tradePageSize=Number(pageSize.value);state.tradePage=1;state.tradeSelected=null;render();};
  bind('#side-detail',()=>{if(selectedTrade)tradeDetail(selectedTrade);});
  for(const [selector,key] of [['#trade-direction','tradeDirection'],['#trade-result','tradeResult'],['#trade-search','tradeSearch'],['#trade-from','tradeFrom'],['#trade-to','tradeTo']]){
    const input=root.querySelector(selector);if(input)input.onchange=()=>{state[key]=input.value;state.tradePage=1;state.tradeSelected=null;render();};
  }
  const select = root.querySelector('#cycle');
  if (select) select.onchange = () => {
    state.cycle = select.value;
    state.month = state.day = state.dashboardDay = null;state.tradePage=1;state.tradeSelected=null;state.analysisGroup='';state.analysisEquityCycle=null;
    render();
  };
  for(const [selector,key] of [['#analysis-scope','analysisScope'],['#analysis-period','period'],['#analysis-symbol','analyticsSymbol'],['#analysis-direction','analysisDirection'],['#analysis-from','analysisFrom'],['#analysis-to','analysisTo'],['#analysis-equity-cycle','analysisEquityCycle']]){
    const input=root.querySelector(selector);if(input)input.onchange=()=>{state[key]=input.value;state.analysisGroup='';const y=scrollY;render();window.scrollTo(0,y);};
  }
  root.querySelectorAll('[data-analysis-strategy]').forEach(input=>input.onchange=()=>{
    state.analysisStrategies=[...root.querySelectorAll('[data-analysis-strategy]:checked')].map(x=>x.value);state.analysisGroup='';const y=scrollY;render();window.scrollTo(0,y);root.querySelector('#analysis-strategies').open=true;
  });
  bind('#analysis-reset',()=>{state.analysisScope='cycle';state.analyticsSymbol=state.analysisDirection=state.analysisFrom=state.analysisTo=state.analysisGroup='';state.analysisStrategies=[];state.analysisEquityCycle=null;render();});
  root.querySelectorAll('[data-analysis-period]').forEach(button=>button.onclick=()=>{state.period=button.dataset.analysisPeriod;state.analysisGroup='';const y=scrollY;render();window.scrollTo(0,y);});
  root.querySelectorAll('[data-analysis-group]').forEach(button=>button.onclick=()=>{state.analysisGroup=button.dataset.analysisGroup;render();root.querySelector('#analysis-group-detail')?.scrollIntoView({block:'nearest'});});
  const groupSelect=root.querySelector('#analysis-group-select');if(groupSelect)groupSelect.onchange=()=>{state.analysisGroup=groupSelect.value;render();root.querySelector('#analysis-group-select')?.focus();};
  root.querySelectorAll('[data-analysis-jump]').forEach(button=>button.onclick=()=>document.getElementById(button.dataset.analysisJump)?.scrollIntoView({block:'start'}));
  function changeMonth(value,day=null) {
    state.month=value;state.day=day;const y=scrollY;render();window.scrollTo(0,y);
  }
  bind('#month-prev',()=>changeMonth(shiftMonth(month,state.calendarMode==='year'?-12:-1)));
  bind('#month-next',()=>changeMonth(shiftMonth(month,state.calendarMode==='year'?12:1)));
  bind('#month-current',()=>{state.calendarMode='month';changeMonth(currentMonth,today);});
  root.querySelectorAll('[data-calendar-mode]').forEach(button=>button.onclick=()=>{
    state.calendarMode=button.dataset.calendarMode;state.month=month;state.day=null;render();
  });
  root.querySelectorAll('[data-calendar-month]').forEach(button=>button.onclick=()=>{
    state.calendarMode='month';changeMonth(button.dataset.calendarMonth);
    root.querySelector('.calendar-main')?.scrollIntoView({block:'start'});
  });
  root.querySelectorAll('[data-day]').forEach(button=>button.onclick=()=>{
    state.day=button.dataset.day;state.month=month;render();
    root.querySelector('[data-day="'+state.day+'"]')?.focus({preventScroll:true});
    root.querySelector('#calendar-day-detail')?.scrollIntoView({block:'nearest'});
  });
  bind('#signout', async () => {
    const userId = state.user.id;
    const { error } = await client.auth.signOut({scope:'local'});
    if (!error) storeFor(userId).clearSnapshot();
    if (error) workspaceError(error);
  });
  bind('#refresh', () => refresh().catch(workspaceError));
  bind('#settings-refresh',()=>refresh().catch(workspaceError));
  bind('#settings-signout',()=>root.querySelector('#signout')?.click());
  bind('#settings-clear-cache',()=>{
    const userId=state.user.id;
    openEditor('清理已同步缓存','<p>仅移除当前账户在本设备的可重新下载的账户、周期和策略快照；不删除云端记录、待同步交易、截图、登录信息或应用离线文件。</p><p>清理后请联网刷新同步再离线使用。存在待同步交易时禁止清理。</p>','确认清理',async()=>{
      if(state.user?.id!==userId)throw new Error('账户已切换，请重新操作。');
      if(!navigator.onLine||offlineMode)throw new Error('请联网后再清理。');
      await withAttachmentLock(userId,()=>reconcileAttachedTrades(storeFor(userId),attachmentStore(userId)));
      return storeFor(userId).clearSyncedSnapshot();
    },undefined,undefined,undefined,removed=>{render();notice(root.querySelector('main'),removed?'已清理本设备的已同步快照。联网刷新可重新下载。':'没有可清理的已同步快照。');},false);
  });
  bind('#settings-email',()=>{
    const owner=state.user.id;
    openEditor('修改登录邮箱','<p>新邮箱必须完成验证。安全邮箱变更启用时，旧邮箱和新邮箱均需确认。原交易记录仍属于同一账户；申请成功不等于变更成功。</p><label>新邮箱<input name="new_email" type="email" autocomplete="email" maxlength="254" required></label><label>确认新邮箱<input name="confirm_email" type="email" autocomplete="off" maxlength="254" required></label>','发送验证邮件',async form=>{
      if(state.user?.id!==owner||offlineMode||!navigator.onLine)throw new Error('请保持当前账户联网后重试。');
      const email=String(form.get('new_email')??'').trim().toLowerCase();
      if(email!==String(form.get('confirm_email')??'').trim().toLowerCase())throw new Error('两次输入的邮箱不一致。');
      if(email===String(state.user.email??'').toLowerCase())throw new Error('新邮箱不能与当前邮箱相同。');
      const result=unwrap(await client.auth.updateUser({email},{emailRedirectTo:emailChangeRedirectTo}));
      if(result.user?.id!==owner)throw new Error('无法确认邮箱申请归属，请重新登录。');
    },undefined,undefined,undefined,()=>notice(root.querySelector('main'),'邮箱变更申请已提交，请按邮件提示完成验证。'),false);
  });
  bind('#settings-other-sessions',()=>{
    const owner=state.user.id;
    openEditor('退出其他设备','<p>将撤销本账户其他登录会话的刷新令牌，保留当前会话。其他设备现有访问令牌可能在到期前仍可使用。不会删除云端数据或其他设备本地待同步记录；请先确保其他设备已同步。</p>','确认退出其他设备',async()=>{
      if(state.user?.id!==owner||offlineMode||!navigator.onLine)throw new Error('请保持当前账户联网后重试。');
      unwrap(await client.auth.signOut({scope:'others'}));
    },undefined,undefined,undefined,()=>notice(root.querySelector('main'),'其他会话退出请求成功；现有访问令牌可能在到期前仍有效。'),false);
  });
  bind('#settings-sessions',async()=>{
    const owner=state.user.id;
    openEditor('登录会话','<p role="status">正在读取本账户会话…</p>',null,null);
    // No raw Auth table or access/refresh tokens are exposed.
    try{
      const rows=unwrap(await client.rpc('list_my_login_sessions'));
      if(state.user?.id!==owner||!dialog.open||dialog.querySelector('#dialog-title')?.textContent!=='登录会话')return;
      const body='<p class="muted">按浏览器登录会话列出，并非物理设备清单。最近活动为服务器刷新记录；退出后旧访问令牌可能在有效期内继续使用。</p>'+ (rows.length?rows.map(row=>'<section class="editor-section"><h3>'+html(row.device_label||'未知浏览器')+(row.is_current?' · 当前会话':'')+'</h3><p>登录：'+dateText(row.created_at)+' · UTC+2</p><p>最近刷新：'+dateText(row.last_refreshed_at)+' · UTC+2</p>'+(!row.is_current&&row.session_id?'<button type="button" data-revoke-session="'+html(row.session_id)+'">退出此会话</button>':'')+'</section>').join(''):'<p>未查询到会话。</p>');
      openEditor('登录会话',body,null,null);
      dialog.querySelectorAll('[data-revoke-session]').forEach(button=>button.onclick=()=>{
        const sessionId=button.dataset.revokeSession;
        openEditor('退出指定会话','<p>将阻止此会话继续访问 TradeGo 云端业务数据；该设备下次联网检查时会退出。已下载文件及之前签发的临时链接无法远程擦除。其他会话不受影响。请先确保目标设备已同步。</p>','确认退出此会话',async()=>{
          if(state.user?.id!==owner||!navigator.onLine||offlineMode)throw Error('请保持当前账户联网。');
          const revoked=unwrap(await client.rpc('revoke_my_other_tradego_session',{p_session_id:sessionId}));
          if(revoked!==true)throw Error('未确认撤销结果。');
        },undefined,undefined,undefined,()=>notice(root.querySelector('main'),'已撤销此会话的 TradeGo 云端访问。'),false);
      });
    }catch(e){
      if(state.user?.id===owner&&dialog.open&&dialog.querySelector('#dialog-title')?.textContent==='登录会话')openEditor('登录会话','<p>会话列表暂不可用，请联网重试。当前版本未安装安全接口时无法读取。</p>',null,null);
    }
  });
  bind('#settings-security-mail',async()=>{
    const owner=state.user.id;
    try{
      const row=unwrap(await client.from('user_settings').select('optional_security_email').eq('user_id',owner).single());
      if(state.user?.id!==owner)return;
      openEditor('可选安全邮件偏好','<p>仅保存 TradeGo 可选安全提醒偏好，邮件发送服务尚未接入。登录验证、邮箱验证、密码重置等必要认证邮件不受此偏好控制。</p><label class="check"><input type="checkbox" name="enabled" '+(row.optional_security_email?'checked':'')+'>接收可选安全邮件</label>','保存偏好',async form=>{
        if(state.user?.id!==owner||offlineMode||!navigator.onLine)throw Error('请保持当前账户联网。');
        const saved=unwrap(await client.from('user_settings').update({optional_security_email:form.has('enabled')}).eq('user_id',owner).select('optional_security_email').single());
        if(saved.optional_security_email!==form.has('enabled'))throw Error('未确认保存结果。');
      },undefined,undefined,undefined,()=>notice(root.querySelector('main'),'偏好已保存；邮件发送尚未接入。'),false);
    }catch(e){notice(root.querySelector('main'),'偏好接口尚未安装或暂不可用。',true);}
  });
  bind('#settings-password',()=>{
    openEditor('重置密码',`<p>将向当前账户邮箱 ${html(state.user.email)} 发送密码重置链接。请在邮件中完成验证。</p>`,'发送重置邮件',async()=>{
      unwrap(await client.auth.resetPasswordForEmail(state.user.email,{redirectTo}));
    },undefined,undefined,undefined,()=>notice(root.querySelector('main'),'重置邮件请求已提交，请检查邮箱。'));
  });
  bind('#settings-update',async()=>{
    try{const waiting=await checkAppUpdate();notice(root.querySelector('main'),waiting?'发现更新，请点击「更新应用」。':'已请求检查更新，暂未发现待激活版本。');}
    catch(error){notice(root.querySelector('main'),error.message||'检查更新失败。',true);}
  });
  for(const [id,key] of [['recycle-scope','recycleScope'],['recycle-symbol','recycleSymbol'],['recycle-search','recycleSearch']]){
    const input=root.querySelector('#'+id);if(input)input.onchange=()=>{state[key]=input.value;state.recycleSelected=[];render();};
  }
  root.querySelectorAll('[data-recycle-check]').forEach(box=>box.onchange=()=>{
    const selected=new Set(state.recycleSelected);if(box.checked)selected.add(box.value);else selected.delete(box.value);
    state.recycleSelected=[...selected];render();
  });
  bind('#recycle-all',()=>{state.recycleSelected=recycleRows.filter(canRestore).map(t=>t.id);render();});
  bind('#recycle-clear',()=>{state.recycleSelected=[];render();});
  bind('#cleanup-refresh',()=>refresh().catch(workspaceError));
  root.querySelectorAll('[data-delete-preview]').forEach(button=>button.onclick=async()=>{
    const trade=recycleRows.find(t=>t.id===button.dataset.deletePreview);
    const owner=state.user?.id;
    if(!trade||!canRestore(trade)||offlineMode||!navigator.onLine){notice(root.querySelector('main'),'请联网后检查可删除的交易。',true);return;}
    openEditor('永久删除检查','<p>正在检查所有权、版本与关联文件…</p>',null,null);
    const sameDialog=()=>state.user?.id===owner&&dialog.open&&dialog.querySelector('#dialog-title')?.textContent==='永久删除检查';
    try{
      const plan=unwrap(await client.rpc('preview_trade_image_cleanup',{p_trade_id:trade.id,p_expected_version:trade.version}));
      if(!sameDialog())return;
      if(plan.trade_id!==trade.id||plan.version!==trade.version||plan.execute_enabled!==false)throw Error('检查结果不一致。');
      const summary='<p class="negative">永久删除不可恢复。将影响交易、关联策略与错误标签、止损历史及交易截图，并使该周期旧报告失效。</p><p>关联截图：'+html(plan.linked_count)+'；文件：'+html(plan.object_count)+'；孤立文件：'+html(plan.orphan_count)+'；缺失：'+html(plan.missing_count)+'；阻止项：'+html(plan.blocked_count)+'。</p>';
      const eligible=state.workspace.cleanupEnabled===true&&plan.blocked_count===0&&storeFor(owner).list().length===0;
      if(!eligible){
        openEditor('永久删除检查',summary+'<p>当前仅开放只读检查，永久删除尚未开放。没有启动清理任务，也没有删除任何数据。</p>',null,null);
        return;
      }
      openEditor('永久删除检查',summary+'<p>确认其他设备没有待同步交易。提交后将锁定此交易，不能取消或恢复；后台完成后可重新生成该周期 PDF。已下载文件不会被远程擦除。</p><label>输入「永久删除」确认<input name="confirm_delete" autocomplete="off" required></label><label class="check"><input name="devices_synced" type="checkbox" required>我已确认其他设备的待同步交易已处理</label>','确认永久删除',async form=>{
        if(form.get('confirm_delete')!=='永久删除'||!form.has('devices_synced'))throw Error('请完整输入永久删除并确认同步状态。');
        await withAttachmentLock(owner,()=>reconcileAttachedTrades(storeFor(owner),attachmentStore(owner)));
        if(state.user?.id!==owner||offlineMode||!navigator.onLine||storeFor(owner).list().length)throw Error('请联网并完成待同步交易后再操作。');
        const result=await submitCleanup({trade,lock:()=>client.rpc('lock_my_trade_cleanup',{p_trade_id:trade.id,p_expected_version:trade.version,p_confirm:'PERMANENT_DELETE'}).then(unwrap),status:()=>client.rpc('my_trade_cleanup_status').then(unwrap)});
        return result;
      },undefined,undefined,undefined,result=>{
        if(state.user?.id!==owner)return;
        notice(root.querySelector('main'),result.state==='completed'?'数据库删除已完成；服务器仍会复查残留文件。':'删除任务已受理，尚未完成。请刷新删除任务查看结果。');
      });
    }catch(e){if(sameDialog())openEditor('永久删除检查','<p>检查暂不可用、记录版本已变化或周期已封存。请刷新后重试。没有删除数据。</p>',null,null);}
  });
  bind('#recycle-restore',()=>{
    const rows=recycleRows.filter(t=>state.recycleSelected.includes(t.id)&&canRestore(t));
    if(!rows.length)return;
    openEditor('批量恢复交易','<p>恢复 '+rows.length+' 笔交易，并重新纳入所属周期统计。仅恢复当前仍允许修改的交易。逐笔执行，可能部分成功。</p>','确认恢复',async()=>{
      let success=0;const errors=[];
      const status=unwrap(await client.rpc('my_trade_cleanup_status'));
      if(!Array.isArray(status?.jobs))throw Error('无法确认删除任务状态，未恢复任何交易。');
      for(const trade of rows){try{if(status.jobs.some(j=>j.trade_id===trade.id))throw Error('永久删除任务已受理，不能恢复。');await writeTrade({deleted_at:null},trade);success++;}catch(e){errors.push(e.message||'恢复失败');}}
      return {success,errors};
    },undefined,undefined,undefined,result=>{
      state.recycleSelected=[];render();
      notice(root.querySelector('main'),'已恢复 '+result.success+' 笔'+(result.errors.length?'；失败 '+result.errors.length+' 笔：'+result.errors[0]:''),result.errors.length>0);
    });
  });
  bind('#retry-sync', () => refresh().catch(workspaceError));
  bind('#new-trade', () => tradeEditor());
  bind('#new-cycle', () => cycleEditor(cycles[0], account));
  bind('#fund-new-cycle',()=>cycleEditor(cycles[0],account));
  bind('#fund-archive',()=>archiveSelected());
  bind('#new-cash', () => cashEditor(cycle));
  bind('#account-capital', () => accountCapitalEditor(account));
  root.querySelectorAll('[data-library-mode]').forEach(button=>button.onclick=()=>{state.libraryMode=button.dataset.libraryMode;state.librarySearch='';state.libraryStatus='all';render();});
  const librarySearch=root.querySelector('#library-search');
  if(librarySearch)librarySearch.onchange=()=>{state.librarySearch=librarySearch.value;render();};
  const libraryStatus=root.querySelector('#library-status');
  if(libraryStatus)libraryStatus.onchange=()=>{state.libraryStatus=libraryStatus.value;render();};
  const cashFilter=root.querySelector('#cash-filter');
  if(cashFilter)cashFilter.onchange=()=>{state.cashFilter=cashFilter.value;render();};
  root.querySelectorAll('[data-history-cycle]').forEach(button=>button.onclick=()=>{
    state.cycle=button.dataset.historyCycle;state.month=state.day=state.dashboardDay=null;state.tradePage=1;state.tradeSelected=null;state.analysisGroup='';state.analysisEquityCycle=null;render();window.scrollTo(0,0);
  });
  bind('#new-strategy', () => strategyEditor());
  bind('#new-tag', () => tagEditor());
  root.querySelectorAll('[data-strategy]').forEach(button => button.onclick = () =>
    strategyEditor(strategies.find(s => s.id === button.dataset.strategy)));
  root.querySelectorAll('[data-tag]').forEach(button => button.onclick = () =>
    tagEditor(tags.find(tag => tag.id === button.dataset.tag)));
  root.querySelectorAll('[data-cash]').forEach(button => button.onclick = () => {
    cashEditor(cycle, flows.find(flow => flow.id === button.dataset.cash));
  });
  const archiveSelected=()=>{
    const owner=state.user?.id;
    const guard=()=>{
      if(!owner||state.user?.id!==owner||offlineMode)throw Error('请联网并重新确认当前登录账户。');
      assertCycleSealReady(storeFor(owner).list(),navigator.onLine);
    };
    try{guard();}catch(error){notice(root.querySelector('main'),error.message,true);return;}
    openEditor('封存周期', `<p>封存「${html(title(cycle))}」后，将结算并锁定本期交易和资金流水。</p><p class="muted">其他设备的离线交易不能由本机自动检测。请先确认所有设备已完成同步。</p><label class="check"><input name="devices_synced" type="checkbox" required>我已确认其他设备没有待同步交易</label>`,
      '确认封存', async form => {
        await withAttachmentLock(owner,()=>reconcileAttachedTrades(storeFor(owner),attachmentStore(owner)));
        guard();
        if(!form.has('devices_synced'))throw Error('请确认其他设备已完成同步。');
        return unwrap(await client.rpc('archive_trading_cycle', { p_cycle_id: cycle.id }));
      });
  };
  bind('#archive',archiveSelected);
  bindReports(cycle);
  bindPwaControls(installInstructions);
  const charts=[['#chart','equity','#f4b83f'],['#pnl-chart','pnl','#22c55e']];
  const visible=charts.map(([selector,key,color])=>({canvas:root.querySelector(selector),key,color})).filter(x=>x.canvas);
  if(visible.length){
    const paint=()=>visible.forEach(({canvas,key,color})=>drawDashboardChart(canvas,dashRows,key,color,state.dashboardDay));
    paint();chartObserver=new ResizeObserver(paint);visible.forEach(x=>{
      chartObserver.observe(x.canvas);
      x.canvas.onclick=e=>{
        const bounds=x.canvas.getBoundingClientRect();
        const ratio=Math.max(0,Math.min(1,(e.clientX-bounds.left-65)/Math.max(1,bounds.width-79)));
        const i=Math.max(0,Math.round(ratio*dashRows.length)-1);
        state.dashboardDay=dashRows[i]?.day??null;const y=scrollY;render();window.scrollTo(0,y);
      };
    });
  }
}



function renderDashboard(cycle,account,live,flows,points,metric,rows){
 const initial=cycle?.initial_capital??account.initial_capital;
 const equity=cycle?.ending_capital??points.at(-1).equity;
 const rate=initial>0?100*metric.net/initial:null;
 const selected=rows.find(r=>r.day===state.dashboardDay);
 const latest=[...live].sort((a,b)=>compareTrades(b,a)).slice(0,5);
 const undated=live.filter(t=>!t.closed_at);
 const chronological=chronologyStats(live,{initial:cycle?.initial_capital??null,completeCycle:Boolean(cycle)});
 const optionalMoney=value=>value==null?'—':money(value);
 const rangeButtons=Object.entries({week:'1周',month:'1月',quarter:'3月',all:'全部'}).map(([id,label])=>`<button type="button" data-dash-range="${id}" aria-pressed="${state.dashboardRange===id}">${label}</button>`).join('');
 return `<section class="card capital-hero"><div class="section-head"><h2>账户资金 · USD</h2><span class="muted">${cycle?.status==='archived'?'已封存':'所选周期'}</span></div>
 <div class="capital-main"><div><span class="muted">当前权益</span><strong class="capital-total">${money(equity)}</strong></div><div class="capital-spark">${!undated.length&&points.length>1?sparkline(points.map(p=>p.equity)):'<span class="muted">'+(undated.length?'存在未填平仓时间的交易':'暂无走势')+'</span>'}</div></div>
 <div class="capital-meta"><div><span>周期初始资金</span><strong>${money(initial)}</strong></div><div><span>累计净盈亏</span><strong class="${pnlTone(metric.net)}">${money(metric.net)} ${rate==null?'':`<small title="交易净盈亏 ÷ 周期初始资金；不含资金流水">${rate>0?'+':''}${rate.toFixed(2)}%</small>`}</strong></div></div></section>
 ${metricCards([['胜率',rateText(metric.winRate),'','◉',winEvidence(metric,live.length)],['PF',pfText(metric.profitFactor),'','∑'],['最大回撤',live.length?money(metric.drawdown):'—',metric.drawdown>0?'negative':'','↘'],['交易笔数',live.length,'','▥']],'core-metrics')}
 ${chronological.reason&&live.length?'<p class="muted chart-note">最大回撤金额为记录顺序估算：'+html(chronologyReason(chronological.reason))+'，并非已确认的真实平仓顺序。</p>':''}
 <div class="dashboard-trend-layout"><div class="dashboard-trends">
 <section class="card chart trend-panel"><div class="section-head"><h2>累计净盈亏曲线</h2><div class="range-tabs" aria-label="曲线日期范围">${rangeButtons}</div></div>
 <p class="chart-note muted">USD · 按交易日期（UTC+2）· 以周期最新记录日为范围终点</p>
 ${rows.some(r=>r.trades.length)?'<canvas id="pnl-chart" role="img" aria-label="累计净盈亏曲线，点击日期查看交易"></canvas>':'<div class="empty">此范围暂无交易记录</div>'}</section>
 <section class="card chart trend-panel"><div class="section-head"><h2>资金变化曲线</h2><span class="muted">含资金流水</span></div><p class="chart-note muted">与上方日期范围一致 · USD</p>
 ${rows.length?'<canvas id="chart" role="img" aria-label="资金曲线图，点击日期查看交易"></canvas>':'<div class="empty">暂无交易或资金流水</div>'}
 ${rows.length?`<label class="chart-day-label">查看当日交易<select id="dashboard-day"><option value="">选择日期</option>${rows.map(r=>`<option value="${r.day}" ${selected?.day===r.day?'selected':''}>${r.day} · ${r.trades.length}笔</option>`).join('')}</select></label>`:''}
 ${undated.length?'<p class="muted chart-note">'+undated.length+' 笔未填平仓时间，净盈亏 '+money(tradeStatistics(undated).net)+'。计入总统计与当前权益，不计入日期曲线；曲线期末可能与当前权益不同。</p>':''}</section>
 ${selected?`<section class="card"><div class="section-head"><h2>${selected.day} 当日交易</h2><span class="muted">${selected.trades.length} 笔</span></div>${renderTable(selected.trades,false,'当天没有交易（仅资金流水）')}</section>`:''}
 </div><aside class="dashboard-side">${renderDistribution(live)}${renderSymbolBreakdown(live)}</aside></div>
 <div class="dashboard-bottom"><section class="card recent-trades"><div class="section-head"><h2>最近交易</h2><button class="text-link" data-page="trades">查看全部 →</button></div>${renderTable(latest,false)}</section>
 <section class="card key-stats"><div class="section-head"><h2>关键统计</h2></div><ul class="catalog"><li><span>平均每笔盈亏</span><strong class="${pnlTone(metric.expectancy)}">${optionalMoney(metric.expectancy)}</strong></li><li><span>平均盈利交易</span><strong class="positive">${optionalMoney(metric.averageWin)}</strong></li><li><span>平均亏损交易</span><strong class="negative">${metric.averageLoss==null?'—':money(-metric.averageLoss)}</strong></li><li><span>平均 R</span><strong>${metric.meanR?.toFixed(2)??'—'}</strong></li><li><span>盈亏比</span><strong>${metric.payoffRatio==null?'—':metric.payoffRatio.toFixed(2)+':1'}</strong></li><li><span>有效 R 样本</span><strong>${chronological.rCount} / ${live.length}</strong></li><li><span>最大回撤比例（候选口径）</span><strong>${percentText(chronological.maxDrawdownRate)}</strong></li></ul><p class="muted chart-note">${chronological.percentReason?html(chronologyReason(chronological.percentReason))+'，不计算比例。':'初始资金＋累计净盈亏，不含资金流水；按逐笔历史峰值计算。'}</p></section></div>`;
}
function sparkline(values){
 const {samples,min,max}=sparkSamples(values),span=max-min||1;
 const points=samples.map(({value,index})=>[4+112*index/Math.max(1,values.length-1),44-38*(value-min)/span].join(',')).join(' ');
 return `<svg viewBox="0 0 120 48" role="img" aria-label="实际资金走势"><polyline points="${points}" fill="none" stroke="${values.at(-1)>=values[0]?'#22c55e':'#ef4444'}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function drawDashboardChart(canvas,rows,key,color,chosen){
 if(!rows.length)return;
 const ctx=canvas.getContext('2d'),dpr=window.devicePixelRatio||1,w=canvas.clientWidth,h=canvas.clientHeight;
 if(w<80||h<60)return;
 canvas.width=w*dpr;canvas.height=h*dpr;ctx.scale(dpr,dpr);
 const left=65,right=w-14,top=16,bottom=h-30;
 const start=rows[0][key==='pnl'?'beforePnl':'beforeEquity'];
 const values=[start,...rows.map(r=>r[key])];
 const low=Math.min(...values,...(key==='pnl'?[0]:[])),high=Math.max(...values,...(key==='pnl'?[0]:[]));
 const pad=(high-low||Math.max(Math.abs(high)*.1,1))*.12,min=low-pad,max=high+pad;
 const x=i=>left+(right-left)*(i+1)/rows.length;
 const y=v=>bottom-(v-min)/(max-min)*(bottom-top);
 ctx.font='11px system-ui';ctx.textAlign='right';
 for(let i=0;i<5;i++){const v=max-(max-min)*i/4;ctx.strokeStyle='#2b3545';ctx.beginPath();ctx.moveTo(left,y(v));ctx.lineTo(right,y(v));ctx.stroke();ctx.fillStyle='#a8b4c8';ctx.fillText(money(v),left-6,y(v)+4,left-8);}
 if(key==='pnl'&&min<=0&&max>=0){ctx.strokeStyle='#64748b';ctx.beginPath();ctx.moveTo(left,y(0));ctx.lineTo(right,y(0));ctx.stroke();}
 ctx.strokeStyle=key==='pnl'?(rows[0][key]<0?'#ef4444':'#22c55e'):color;ctx.lineWidth=2.5;ctx.beginPath();ctx.moveTo(left,y(start));ctx.lineTo(x(0),y(rows[0][key]));ctx.stroke();ctx.textAlign='left';ctx.fillStyle='#a8b4c8';ctx.fillText('起点',left,h-9);
 for(let i=1;i<rows.length;i++){ctx.strokeStyle=key==='pnl'?(rows[i][key]<0?'#ef4444':'#22c55e'):color;ctx.lineWidth=2.5;ctx.beginPath();ctx.moveTo(x(i-1),y(rows[i-1][key]));ctx.lineTo(x(i),y(rows[i][key]));ctx.stroke();}
 const step=Math.max(1,Math.ceil(rows.length/Math.max(2,Math.floor((right-left)/64))));
 rows.forEach((row,i)=>{
   if(i%step===0||i===rows.length-1){ctx.textAlign=i===0?'left':i===rows.length-1?'right':'center';ctx.fillStyle='#a8b4c8';ctx.fillText(row.day.slice(5),x(i),h-9);}
   if(rows.length<=30||row.day===chosen){ctx.fillStyle=key==='pnl'?(row[key]<0?'#ef4444':row[key]===0?'#9ca3af':color):color;ctx.beginPath();ctx.arc(x(i),y(row[key]),row.day===chosen?5:3,0,Math.PI*2);ctx.fill();}
   if(row.day===chosen){ctx.strokeStyle='#b8c8e4';ctx.beginPath();ctx.moveTo(x(i),top);ctx.lineTo(x(i),bottom);ctx.stroke();}
 });
}

function trendSvg(rows,key,{bars=false,label='趋势图'}={}){
 if(!rows.length)return '<div class="empty">暂无可绘制的数据</div>';
 const width=600,height=200,left=82,right=584,top=18,bottom=162;
 const series=rows.map(r=>r[key]);const before=rows[0][key==='cumulative'?'before':key==='equity'?'beforeEquity':'beforeDrawdown']??series[0];
 const values=[before,...series,...(bars?rows.map(r=>r.net):[]),...(key==='equity'?[]:[0])];
 const low=Math.min(...values),high=Math.max(...values),span=high-low||Math.max(1,Math.abs(high)*.1),min=low-span*.1,max=high+span*.1;
 const x=i=>left+(right-left)*(i+1)/rows.length,y=v=>bottom-(v-min)/(max-min)*(bottom-top);
 const color=key==='drawdown'?'#ef4444':'#f4b83f',step=Math.max(1,Math.ceil(rows.length/5));
 const line=[[left,y(before)],...series.map((v,i)=>[x(i),y(v)])].map(p=>p.join(',')).join(' ');
 return '<svg class="analysis-svg" viewBox="0 0 '+width+' '+height+'" role="img" aria-label="'+html(label)+'">'+
 [0,1,2,3,4].map(i=>{const v=max-(max-min)*i/4;return '<line x1="'+left+'" y1="'+y(v)+'" x2="'+right+'" y2="'+y(v)+'" stroke="#2b3545"/><text x="'+(left-6)+'" y="'+(y(v)+4)+'" text-anchor="end">'+html(money(v))+'</text>';}).join('')+
 (min<=0&&max>=0?'<line x1="'+left+'" y1="'+y(0)+'" x2="'+right+'" y2="'+y(0)+'" stroke="#61738c"/>':'')+
 (bars?rows.map((r,i)=>{const bw=Math.min(20,(right-left)/rows.length*.45);return '<rect x="'+(x(i)-bw/2)+'" y="'+Math.min(y(0),y(r.net))+'" width="'+bw+'" height="'+Math.max(1,Math.abs(y(r.net)-y(0)))+'" rx="2" fill="'+(r.net<0?'#ef4444':r.net>0?'#3786ff':'#9ca3af')+'"/>';}).join(''):'')+
 '<polyline points="'+line+'" fill="none" stroke="'+color+'" stroke-width="2.5" stroke-linejoin="round"/>'+
 rows.map((r,i)=>'<circle cx="'+x(i)+'" cy="'+y(r[key])+'" r="'+(rows.length>20?2:3.5)+'" fill="'+color+'"><title>'+html((r.key??r.day)+' '+money(r[key]))+'</title></circle>'+((i%step===0||i===rows.length-1)?'<text x="'+x(i)+'" y="184" text-anchor="'+(i===rows.length-1?'end':'middle')+'">'+html(r.key??r.day)+'</text>':'')).join('')+'</svg>';
}
function renderAnalytics(trades,strategies,tags,equityCycles,equityCycle,equityRows,equityUndated=[],completeCycle=null){
 const summary=tradeStatistics(trades),groups=analysisSeries(trades,state.period),missing=trades.filter(t=>!t.closed_at).length;
 const opt=value=>value==null?'—':money(value),signed=value=>value==null?'—':money(value);
 const rows=groups.find(g=>g.key===state.analysisGroup);
 const b=behaviorStats(trades);
 const chronological=chronologyStats(trades,{initial:completeCycle?.initial_capital??null,completeCycle:Boolean(completeCycle)});
 const streakCard='<section id="sequence-quality" class="card"><h2>交易顺序专项统计（候选口径）</h2><p class="muted chart-note">'+(chronological.reason?html(chronologyReason(chronological.reason))+'，暂不计算依赖真实顺序的新指标。原最大回撤金额仍为记录顺序估算。':'按有效平仓时间逐笔计算；保本中断连续盈亏。筛选后的序列只代表所选样本。')+'</p>'+metricCards([['实际顺序最大回撤',opt(chronological.maxDrawdown),'negative'],['最大回撤比例',percentText(chronological.maxDrawdownRate),'negative'],['最长连续盈利',chronological.longestWin==null?'—':chronological.longestWin+' 笔'],['最长连续亏损',chronological.longestLoss==null?'—':chronological.longestLoss+' 笔'],['当前连续盈亏',streakText(chronological)],['有效 R 样本',chronological.rCount+' / '+chronological.count]],'chronology-metrics')+'<p class="muted chart-note">'+(chronological.percentReason?html(chronologyReason(chronological.percentReason))+'，不计算比例。':'周期初始资金＋累计净盈亏，不含存取款；金额与比例最大值分别寻找。')+'</p></section>';
 const strategyRows=strategyBreakdown(trades,strategies),strategyMax=strategyRows.reduce((max,g)=>Math.max(max,Math.abs(g.net)),0);
 const rank='<section class="card strategy-rank"><h2>策略表现</h2><p class="muted chart-note">同笔交易可关联多个策略，各项不可相加。</p>'+(strategyRows.length?strategyRows.map(g=>'<div class="strategy-rank-row"><span>'+html(g.name)+'</span><div class="bar-track"><span style="width:'+(strategyMax?100*Math.abs(g.net)/strategyMax:0)+'%;background:'+(g.net<0?'#ef4444':'#22c55e')+'"></span></div><strong class="'+pnlTone(g.net)+'">'+money(g.net)+'</strong></div>').join(''):'<div class="empty">暂无策略统计</div>')+'</section>';
 const strategyFilters=[{id:'none',name:'未选择策略'},...strategies];
 const filters='<section class="card analysis-filters"><div class="filters"><label>统计范围<select id="analysis-scope">'+Object.entries({cycle:'当前周期',all:'全部周期',date:'自定义日期'}).map(([id,label])=>'<option value="'+id+'" '+(state.analysisScope===id?'selected':'')+'>'+label+'</option>').join('')+'</select></label><label>品种<select id="analysis-symbol"><option value="">全部品种</option>'+symbols.map(code=>'<option '+(code===state.analyticsSymbol?'selected':'')+'>'+code+'</option>').join('')+'</select></label><label>方向<select id="analysis-direction"><option value="">全部方向</option><option value="long" '+(state.analysisDirection==='long'?'selected':'')+'>做多</option><option value="short" '+(state.analysisDirection==='short'?'selected':'')+'>做空</option></select></label></div>'+
 (state.analysisScope==='date'?'<div class="fields analysis-dates"><label>开始日期 · UTC+2<input type="date" id="analysis-from" value="'+html(state.analysisFrom)+'"></label><label>结束日期 · UTC+2<input type="date" id="analysis-to" value="'+html(state.analysisTo)+'"></label></div><p class="muted chart-note">'+(state.analysisFrom&&state.analysisTo&&state.analysisFrom>state.analysisTo?'开始日期晚于结束日期，请调整。':'按平仓日期筛选；未填写日期表示不限制该端。')+'</p>':'')+
 '<details id="analysis-strategies"><summary>策略筛选 · '+(state.analysisStrategies.length?'已选 '+state.analysisStrategies.length+' 项':'全部策略')+'</summary><div class="tag-options">'+strategyFilters.map(s=>'<label class="check"><input type="checkbox" data-analysis-strategy value="'+html(s.id)+'" '+(state.analysisStrategies.includes(s.id)?'checked':'')+'>'+html(s.name)+(s.is_active===false?'（已停用）':'')+'</label>').join('')+'</div></details><button id="analysis-reset" class="text-link">重置筛选</button></section>';
 const cardMetrics=metricCards([['净盈亏 (USD)',money(summary.net),pnlTone(summary.net),'↗'],['胜率',rateText(summary.winRate),'','◉',winEvidence(summary,trades.length)],['PF',pfText(summary.profitFactor),'','∑'],['最大回撤 (USD)',trades.length?money(summary.drawdown):'—',summary.drawdown>0?'negative':'','↘'],['平均每笔盈亏',opt(summary.expectancy),pnlTone(summary.expectancy),'◎'],['平均 R 值',summary.meanR?.toFixed(2)??'—','','◇']],'analysis-kpis');
 const extra=metricCards([['总交易',trades.length],['平均盈利',opt(summary.averageWin),'positive'],['平均亏损',summary.averageLoss==null?'—':money(-summary.averageLoss),'negative'],['盈亏比',summary.payoffRatio==null?'—':summary.payoffRatio.toFixed(2)+':1']],'analysis-extra');
 const nav='<div class="analysis-jumps" aria-label="分析区域">'+[['analysis-overview','概览'],['analysis-symbols','品种分析'],['analysis-strategies-section','策略分析'],['analysis-behavior','交易行为']].map(([id,label])=>'<button data-analysis-jump="'+id+'">'+label+'</button>').join('')+'</div>';
 const period='<div class="range-tabs analysis-period-tabs">'+Object.entries({day:'按日',week:'按周',month:'按月',year:'按年'}).map(([id,label])=>'<button type="button" data-analysis-period="'+id+'" aria-pressed="'+(state.period===id)+'">'+label+'</button>').join('')+'</div>';
 const groupSelector=groups.length?'<label class="chart-day-label">查看对应交易<select id="analysis-group-select"><option value="">选择分组</option>'+groups.map(g=>'<option value="'+html(g.key)+'" '+(state.analysisGroup===g.key?'selected':'')+'>'+html(g.key)+' · '+g.count+'笔</option>').join('')+'</select></label><div class="analysis-group-buttons">'+groups.map(g=>'<button data-analysis-group="'+html(g.key)+'" aria-pressed="'+(state.analysisGroup===g.key)+'">'+html(g.key)+'<strong class="'+pnlTone(g.net)+'">'+money(g.net)+'</strong></button>').join('')+'</div>':'';
 const equityPicker=equityCycles.length?'<label class="chart-day-label">资金曲线周期<select id="analysis-equity-cycle">'+equityCycles.map(c=>'<option value="'+html(c.id)+'" '+(c.id===equityCycle?.id?'selected':'')+'>'+html(title(c))+'</option>').join('')+'</select></label>':'';
 const hold=b.duration==null?'—':b.duration>=86400000?(b.duration/86400000).toFixed(2)+' 天':(b.duration/3600000).toFixed(2)+' 小时';
 const directionRows=['long','short'].map(dir=>{const set=trades.filter(t=>t.direction===dir),s=tradeStatistics(set);return '<li><span>'+(dir==='long'?'做多':'做空')+' · '+set.length+' 笔 · 胜率 '+rateText(s.winRate)+'</span><strong class="'+pnlTone(s.net)+'">'+money(s.net)+'</strong></li>';}).join('');
 return filters+nav+'<div id="analysis-overview">'+cardMetrics+extra+'<section class="card analysis-trend"><div class="section-head"><h2>净盈亏走势</h2>'+period+'</div><p class="muted chart-note">'+summary.wins+' 盈 · '+summary.losses+' 亏 · '+summary.breakeven+' 保本 · 最近最多 30 组（周一为周起点）'+(missing?' · '+missing+' 笔无平仓时间仅计入汇总':'')+'</p><div class="analysis-legend"><span class="legend-blue">盈利组</span><span class="legend-red">亏损组</span><span class="legend-gray">保本组</span><span class="legend-gold">累计净盈亏</span></div>'+trendSvg(groups,'cumulative',{bars:true,label:'分组净盈亏与累计净盈亏'})+groupSelector+'</section>'+
 (rows?'<section id="analysis-group-detail" class="card"><h2>'+html(rows.key)+' 对应交易 · '+rows.count+' 笔</h2>'+renderTable(rows.trades,false)+'</section>':'')+
 '<div class="analysis-curve-grid"><section class="card"><h2>资金变化曲线</h2><p class="muted chart-note">按真实日期绘制周期资金：有平仓时间的交易及资金流水；不按品种／方向／策略过滤，不拼接不同周期本金。</p>'+(equityUndated.length?'<p class="muted chart-note">'+equityUndated.length+' 笔无平仓时间（净盈亏 '+money(tradeStatistics(equityUndated).net)+'）未纳入日期曲线，仍计入实际权益。</p>':'')+equityPicker+trendSvg(equityRows.slice(-90),'equity',{label:'实际资金变化曲线'})+'</section><section class="card"><h2>回撤曲线</h2><p class="muted chart-note">筛选交易累计净盈亏至历史峰值的回撤，各组期末值；不含存取款，缺平仓时间只计入原记录顺序估算；新顺序指标在时间不完整或同一时刻无法排序时不计算。</p>'+trendSvg(groups,'drawdown',{label:'分组期末回撤曲线'})+'</section></div></div>'+
 '<div class="analysis-details"><div id="analysis-symbols">'+renderDistribution(trades)+renderSymbolBreakdown(trades)+'</div><div id="analysis-strategies-section">'+rank+renderStrategyBreakdown(trades,strategies)+'</div></div>'+
 '<section id="analysis-behavior" class="card"><h2>交易行为分析</h2>'+metricCards([['平均持仓时间',hold,'','◷'],['最佳交易',signed(b.best),pnlTone(b.best),'★'],['最差交易',signed(b.worst),pnlTone(b.worst),'!']],'behavior-kpis')+'<p class="muted chart-note">持仓时间仅统计有效开平仓时间：'+b.durationCount+' 笔。</p><h3>多空表现</h3><ul class="catalog">'+directionRows+'</ul></section>'+streakCard+renderReviewBreakdown(trades,tags);
}

function renderReviewBreakdown(trades,tags) {
  const r=reviewBreakdown(trades,tags);
  const counts=rows=>rows.length ? rows.map(x=>html(x.label)+' '+x.count+' 笔').join(' · ') : '暂无记录';
  return `<section class="card"><div class="section-head"><h2>交易复盘分析</h2></div>
    <p class="muted">复盘状态：${counts(r.statuses)}</p>
    <p>开仓前情绪：${counts(r.before)}</p><p>平仓后情绪：${counts(r.after)}</p>
    <p class="muted">未记录不计入是或否。</p>
    <ul class="catalog">${r.discipline.map(d=>`<li><span>${html(d.label)}</span><span>是 ${d.yes} · 否 ${d.no} · 未记录 ${d.unknown}</span></li>`).join('')}</ul>
    <h3>错误标签排行</h3><p class="muted">一笔交易可关联多个标签，各标签笔数不可相加。</p>
    <p>${counts(r.tags)}</p></section>`;
}

function renderSymbolBreakdown(trades) {
  const groups = symbolBreakdown(trades);
  return `<section class="card"><div class="section-head"><h2>品种独立统计</h2></div>
    <p class="muted">跟随当前统计筛选，每笔交易仅计入一个品种。</p>
    ${groups.length ? `<ul class="catalog">${groups.map(g => `<li><div><strong>${html(g.symbol)}</strong>
      <p class="muted">${g.count} 笔 · 胜率 ${g.winRate == null ? '—' : (100*g.winRate).toFixed(1)+'%'} · PF ${g.profitFactor === Infinity ? '∞' : g.profitFactor?.toFixed(2) ?? '—'}</p>
      <p class="muted">盈亏比 ${g.payoffRatio == null ? '—' : g.payoffRatio.toFixed(2)+':1'} · 平均 R ${g.meanR?.toFixed(2) ?? '—'} · 最大回撤 ${money(g.drawdown)}</p>
      </div><strong class="${g.net > 0 ? 'positive' : g.net < 0 ? 'negative' : ''}">${money(g.net)}</strong></li>`).join('')}</ul>` : '<div class="empty">暂无品种统计</div>'}</section>`;
}

function renderStrategyBreakdown(trades, strategies) {
  const groups = strategyBreakdown(trades, strategies);
  const ratio = value => value === Infinity ? '∞' : value == null ? '—' : value.toFixed(2);
  return `<section class="card"><div class="section-head"><h2>策略独立统计</h2></div>
    <p class="muted">跟随周期及品种筛选；多策略交易计入各关联策略，整体总计只计一次，各组数据不可相加。</p>
    ${groups.length ? `<ul class="catalog">${groups.map(g => `<li><div>
      <strong>${html(g.name)}${g.inactive ? '（已停用）' : ''}</strong>
      <p class="muted">${g.count} 笔 · 胜率 ${g.winRate == null ? '—' : (100*g.winRate).toFixed(2)+'%'}</p>
      <p class="muted">PF ${ratio(g.profitFactor)} · 盈亏比 ${g.payoffRatio == null ? '—' : g.payoffRatio.toFixed(2)+':1'} · 平均 R ${ratio(g.meanR)} · 最大回撤 ${money(g.drawdown)}</p>
      <p class="muted">均盈 ${g.averageWin == null ? '—' : money(g.averageWin)} · 均亏 ${g.averageLoss == null ? '—' : money(g.averageLoss)} · 期望 ${g.expectancy == null ? '—' : money(g.expectancy)}</p>
      </div><strong class="${g.net > 0 ? 'positive' : g.net < 0 ? 'negative' : ''}">${money(g.net)}</strong></li>`).join('')}</ul>` : '<div class="empty">暂无策略统计</div>'}</section>`;
}

function calendarMetrics(rows,stats,profitDays,lossDays,flatDays,label){
 return metricCards([
  [label+'净盈亏',money(stats.net),pnlTone(stats.net),'↗'],
  ['交易笔数',rows.length,'','▥'],
  ['胜率',rateText(stats.winRate),'','◉'],
  ['PF',pfText(stats.profitFactor),'','∑']
 ],'calendar-metrics')+'<div class="calendar-day-counts"><span class="positive">盈利日 <b>'+profitDays+'</b></span><span class="negative">亏损日 <b>'+lossDays+'</b></span><span class="neutral">保本日 <b>'+flatDays+'</b></span></div>';
}
function compactCalendarMoney(value){
 // Exact cents remain in title, aria label and daily details. Compact only large amounts.
 const n=Number(value);
 return Math.abs(n)<1000?money(n):new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2,style:'currency',currency:'USD'}).format(n);
}
function renderCalendar(trades,month,chosen,today){
 const data=calendarMonth(trades,month);
 const annual=state.calendarMode==='year';
 const year=month.slice(0,4);
 const yearData=annual?calendarYear(trades,year):[];
 const missing=trades.filter(t=>!tradeDay(t)).length;
 const selected=chosen?data.rows.filter(t=>tradeDay(t)===chosen):[];
 const controls='<div class="calendar-mode range-tabs" aria-label="日历视图">'+[['month','月视图'],['year','年度视图']].map(([id,label])=>'<button data-calendar-mode="'+id+'" aria-pressed="'+(state.calendarMode===id)+'">'+label+'</button>').join('')+'</div>'+
 '<div class="calendar-navigation"><button id="month-prev" aria-label="'+(annual?'上一年':'上个月')+'">‹</button><h2>'+ (annual?year+' 年':year+' 年 '+Number(month.slice(5))+' 月')+'</h2><button id="month-next" aria-label="'+(annual?'下一年':'下个月')+'">›</button><button id="month-current">回到今天</button></div>';
 const legend='<div class="calendar-legend" aria-label="热力图图例"><span><i class="gain-day heat-3"></i>盈利</span><span><i class="loss-day heat-3"></i>亏损</span><span><i class="flat-day"></i>保本</span><span><i class="no-trade"></i>无交易</span></div>';
 const weekdays=['一','二','三','四','五','六','日'].map(d=>'<span class="weekday">'+d+'</span>').join('');
 const monthGrid='<div class="calendar-grid">'+weekdays+'<span class="calendar-padding"></span>'.repeat(data.padding)+data.days.map(day=>{
   const g=data.groups.get(day);const label=day+(g?' · '+money(g.net)+' · '+g.count+' 笔 · 胜率 '+rateText(g.winRate):' · 无交易');
   return '<button class="calendar-day '+calendarTone(g,data.maximum)+(day===today?' calendar-today':'')+'" data-day="'+day+'" aria-pressed="'+(chosen===day)+'" aria-label="'+html(label)+'" title="'+html(label)+'"><span class="day-number">'+Number(day.slice(-2))+'</span>'+
    (g?'<strong class="day-pnl">'+compactCalendarMoney(g.net)+'</strong><small>'+g.count+' 笔</small><small>'+rateText(g.winRate)+'</small>':'')+'</button>';
 }).join('')+'</div>';
 const yearRows=yearData.flatMap(d=>d.rows),yearStats=annual?tradeStatistics(yearRows):null;
 const yearGrid='<div class="calendar-year-grid">'+yearData.map(m=>'<button class="calendar-month-card" data-calendar-month="'+m.month+'" aria-label="'+m.month+' · '+money(m.stats.net)+' · '+m.count+' 笔"><span class="month-card-title">'+Number(m.month.slice(5))+' 月 <b class="'+pnlTone(m.stats.net)+'">'+(m.count?compactCalendarMoney(m.stats.net):'—')+'</b></span><span class="mini-calendar">'+('<i class="mini-padding"></i>'.repeat(m.padding))+m.days.map(day=>'<i class="'+calendarTone(m.groups.get(day),m.maximum)+'" aria-hidden="true"></i>').join('')+'</span><small>'+(m.count?m.count+' 笔 · 胜率 '+rateText(m.stats.winRate):'无交易')+'</small></button>').join('')+'</div>';
 const summary=annual?calendarMetrics(yearRows,yearStats,yearData.reduce((n,m)=>n+m.profitDays,0),yearData.reduce((n,m)=>n+m.lossDays,0),yearData.reduce((n,m)=>n+m.flatDays,0),'本年'):calendarMetrics(data.rows,data.stats,data.profitDays,data.lossDays,data.flatDays,'本月');
 const detail=chosen&&!annual?'<section class="card calendar-detail" id="calendar-day-detail"><div class="section-head"><h2>'+html(chosen)+' 当日交易</h2><span class="muted">'+selected.length+' 笔</span></div>'+
 (selected.length?metricCards([['当天净盈亏',money(tradeStatistics(selected).net),pnlTone(tradeStatistics(selected).net)],['胜率',rateText(tradeStatistics(selected).winRate)],['PF',pfText(tradeStatistics(selected).profitFactor)]],'daily-metrics'):'')+
 renderTable(selected,false,'当天没有交易')+'</section>':'';
 return '<div class="calendar-layout"><section class="card calendar-main">'+controls+'<p class="muted chart-note">当前所选交易周期 · MT5 UTC+2 · 按平仓日归属</p>'+summary+legend+(annual?yearGrid:monthGrid)+
 '<p class="muted chart-note">'+(annual?'点击月份进入月历。':'点击日期查看完整交易；色深按本月最大绝对净盈亏归一。')+(missing?' · '+missing+' 笔无平仓时间，仅计入其他汇总。':'')+'</p></section>'+detail+'</div>';
}

function settingsRow(label,value,action=''){
 return '<div class="settings-row"><div><strong>'+html(label)+'</strong><small>'+html(value)+'</small></div>'+action+'</div>';
}
function renderSettings(account,entries){
 const link=(page,label)=>'<button data-page="'+page+'">'+label+' ›</button>';
 const sync=entries.length?'待同步 '+entries.length+(entries.some(e=>e.attachmentOnly)?' 项':' 笔'):syncedAt?'最近同步 '+serverInput(syncedAt.toISOString()).replace('T',' ')+' · UTC+2':'尚未完成同步';
 return '<div class="settings-grid"><section class="card settings-section"><h2>账户设置</h2>'+settingsRow('登录邮箱',state.user.email??'—','<button id="settings-email">修改邮箱</button>')+settingsRow('交易账户',account.name)+settingsRow('账户默认初始资金',money(account.initial_capital)+' · USD',link('funds','资金管理'))+'</section>'+
 '<section class="card settings-section"><h2>显示设置</h2>'+settingsRow('主题','深色 · 固定')+settingsRow('语言','简体中文 · 固定')+settingsRow('结算货币','USD · 固定')+'</section>'+
 '<section class="card settings-section"><h2>交易设置</h2>'+settingsRow('交易品种','XAUUSD / BTCUSD / ETHUSD')+settingsRow('交易时间','MT5 UTC+2 · 固定')+settingsRow('交易周期','不限笔数 · 手动封存',link('funds','管理周期'))+'</section>'+
 '<section class="card settings-section"><h2>数据管理</h2>'+settingsRow('云端同步',sync,'<button id="settings-refresh">刷新同步</button>')+settingsRow('本地已同步快照','手动清理；不删除待同步交易或应用文件','<button id="settings-clear-cache" '+(entries.length?'disabled':'')+'>清理缓存</button>')+settingsRow('交易回收站','已删除交易可在未封存周期恢复',link('recycle','查看'))+settingsRow('PDF 交易报告','仅保留 PDF',link('reports','数据中心'))+'</section>'+
 '<section class="card settings-section"><h2>安全设置</h2>'+settingsRow('可选安全邮件','偏好存储；邮件发送尚未接入','<button id="settings-security-mail">管理偏好</button>')+settingsRow('密码管理','通过验证邮件重置','<button id="settings-password">重置密码</button>')+settingsRow('登录会话','仅显示本账户的登录会话','<button id="settings-sessions">查看会话</button>')+settingsRow('其他设备','撤销其他会话刷新令牌，保留本设备','<button id="settings-other-sessions">退出其他设备</button>')+settingsRow('当前设备','退出仅结束本设备会话，不影响其他设备','<button id="settings-signout">退出登录</button>')+'</section>'+
 '<section class="card settings-section"><h2>应用信息</h2>'+settingsRow('应用版本','TradeGo 2.0')+settingsRow('构建编号',buildLabel)+settingsRow('应用更新','保留待同步交易，不需要清除浏览器数据','<button id="settings-update">检查更新</button>')+settingsRow('安装方式','浏览器菜单添加至主屏幕；支持时可直接安装')+'<div class="settings-install">'+pwaControls+'</div></section></div>';
}
function renderRecycle(rows,cycles,total,canRestore,cleanupJobs=[]){
 const selected=new Set(state.recycleSelected),available=rows.filter(canRestore);
 const filters='<section class="card recycle-filters"><div class="section-head"><h2>已删除交易</h2><span class="muted">共 '+total+' 笔</span></div><p class="muted chart-note">删除不计入统计；恢复后重新纳入所属周期。已封存周期仅可查看。</p><div class="filters"><label>周期<select id="recycle-scope"><option value="all">全部周期</option>'+cycles.map(c=>'<option value="'+html(c.id)+'" '+(state.recycleScope===c.id?'selected':'')+'>'+html(title(c))+'</option>').join('')+'</select></label><label>品种<select id="recycle-symbol"><option value="">全部品种</option>'+symbols.map(s=>'<option '+(state.recycleSymbol===s?'selected':'')+'>'+s+'</option>').join('')+'</select></label><label>搜索<input id="recycle-search" type="search" value="'+html(state.recycleSearch)+'" placeholder="品种或备注"></label></div>'+
 '<div class="recycle-actions"><button id="recycle-all" '+(!available.length?'disabled':'')+'>选择可恢复项</button><button id="recycle-clear" '+(!selected.size?'disabled':'')+'>取消选择</button><button id="recycle-restore" class="primary" '+(!selected.size?'disabled':'')+'>恢复所选 ('+selected.size+')</button></div></section>';
 const statusKnown=state.workspace.cleanupStatusKnown===true;
 const jobs='<section class="card"><div class="section-head"><h2>永久删除任务</h2><button id="cleanup-refresh">刷新任务状态</button></div><p class="muted chart-note">'+(!statusKnown?'无法确认服务器删除状态，已暂停恢复及永久删除操作，请刷新。':state.workspace.cleanupEnabled?'提交后不可撤销；以服务器状态为准。':'永久删除执行入口未开启。')+'</p>'+(cleanupJobs.length?'<ul class="catalog">'+cleanupJobs.map(j=>'<li><div><strong>'+html(cleanupStatusText(j))+'</strong><p class="muted">交易 '+html(String(j.trade_id).slice(0,8))+' · 尝试 '+html(j.attempts)+' 次 · '+dateText(j.created_at)+'</p></div></li>').join('')+'</ul>':'<p class="muted">暂无已查询的删除任务；状态不可用不代表没有任务。</p>')+'</section>';
 const items=rows.map(t=>{const active=canRestore(t),cycle=cycles.find(c=>c.id===t.cycle_id),locked=cleanupJobs.find(j=>j.trade_id===t.id&&j.state!=='completed');
 return '<article class="card recycle-item"><div class="section-head"><label class="check recycle-check"><input type="checkbox" data-recycle-check value="'+html(t.id)+'" '+(selected.has(t.id)?'checked':'')+' '+(!active?'disabled':'')+'><span class="symbol-icon symbol-'+html(t.symbol_code)+'">'+symbolMark(t.symbol_code)+'</span><strong>'+html(t.symbol_code)+'</strong></label><strong class="'+pnlTone(t.final_net_pnl)+'">'+money(t.final_net_pnl)+'</strong></div><div class="recycle-meta"><span>'+html(cycle?title(cycle):'未知周期')+' · '+(locked?cleanupStatusText(locked):(active?'可恢复':!statusKnown?'状态未确认 · 只读':'已封存 · 只读'))+'</span><span>'+(t.direction==='long'?'做多':'做空')+'</span></div><p class="muted">平仓 '+dateText(t.closed_at)+'<br>删除 '+dateText(t.deleted_at)+' · UTC+2</p>'+(t.review_notes?'<p class="library-description">'+html(t.review_notes)+'</p>':'')+(locked?'':'<button data-trade="'+html(t.id)+'" class="row-action">'+(active?'查看及恢复':'查看')+'</button>')+(active?'<button type="button" data-delete-preview="'+html(t.id)+'" class="row-action danger">永久删除检查</button>':'')+'</article>';}).join('');
 return jobs+filters+(rows.length?'<div class="recycle-grid">'+items+'</div>':'<section class="card empty">没有符合条件的已删除交易</section>');
}
function renderDataCenter(cycle,trades,cycles,entries){
 const live=trades.filter(t=>!t.deleted_at);
 return '<section class="card data-hero"><div class="section-head"><h2>云端数据概览</h2><span class="library-status active-status">私有账户</span></div>'+metricCards([['正式交易',live.length],['交易周期',cycles.length],['待同步',entries.length,entries.length?'negative':'']],'data-metrics')+'<p class="muted chart-note">Supabase 云同步 · PDF 文件私有存储。不同周期的报告独立保存；本周期重新生成覆盖最新版。</p><div class="data-links"><button data-page="recycle">交易回收站 ›</button><button data-page="settings">同步与账户设置 ›</button></div></section>'+renderReports(cycle);
}
function renderReports(cycle) {
  return `<section class="card report-card"><div class="section-head"><h2>PDF 交易报告</h2><span class="library-status">PDF · USD</span></div>
    <p class="muted chart-note">完整统计、真实盈亏曲线、交易明细及复盘，支持选择截图。</p><form id="report-form"><div class="report-layout"><div class="report-options"><div class="fields">
      <label>范围<select name="scope">
        ${cycle ? '<option value="cycle">当前周期</option>' : ''}
        <option value="all">全部周期</option><option value="date">自定义日期</option></select></label>
      <p class="muted">时间：MT5 UTC+2</p>
    </div><div id="report-dates" class="fields" hidden>
      <label>开始日期 · UTC+2<input name="start" type="date" disabled required></label>
      <label>结束日期 · UTC+2<input name="end" type="date" disabled required></label>
    </div>
    <fieldset id="report-images"><legend>PDF 包含的截图</legend><div class="tag-options">
      ${Object.entries(stages).map(([id,label]) => `<label class="check"><input type="checkbox" name="stages"
        value="${id}" ${['entry','exit'].includes(id) ? 'checked' : ''}>${label}</label>`).join('')}
    </div></fieldset></div><aside class="report-controls"><h3>生成报告</h3><p class="muted chart-note">当前周期保存云端最新版本；全部周期和日期范围仅下载。</p>
    <p role="status"></p><div class="cycle-actions report-buttons">
      <button type="submit" class="primary">生成并下载</button>
      ${cycle ? '<button type="button" id="latest-report">下载本周期最新 PDF</button><button type="button" id="load-report">载入云端最新 PDF</button>' : ''}</div></aside></div>
      <section id="pdf-ready" hidden><p id="pdf-ready-label" class="muted"></p><div class="cycle-actions">
        <button type="button" id="preview-pdf">预览 PDF</button><button type="button" id="share-pdf">分享 PDF</button><button type="button" id="download-pdf">下载 PDF</button>
      </div><p class="muted">分享的是 PDF 文件；不公开云端报告链接。不支持系统分享的设备会下载文件。</p></section>
    </form></section>`;
}

function bindReports(cycle) {
  const form = root.querySelector('#report-form');
  if (!form) return;
  const scopeField = form.elements.namedItem('scope');
  const userId = state.user.id;
  let current = null;
  const panel = form.querySelector('#pdf-ready');
  const stillHere = () => form.isConnected && state.user?.id === userId;
  const showFile = (file, filename, source) => {
    if(!stillHere())return;
    current={file,filename};
    panel.hidden=false;
    panel.querySelector('#pdf-ready-label').textContent=source+' · '+filename+' · '+(file.size/1024).toFixed(1)+' KB';
  };
  const clearFile = () => {current=null;panel.hidden=true;};
  form.querySelector('#preview-pdf').onclick=()=>{if(current&&stillHere())previewPdf(current.file);};
  form.querySelector('#download-pdf').onclick=()=>{if(current&&stillHere())downloadFile(current.file,current.filename);};
  form.querySelector('#share-pdf').onclick=async()=>{
    if(!current||!stillHere())return;
    try{
      const result=await sharePdf(current.file,current.filename);
      if(stillHere())notice(form,result==='downloaded'?'此设备不支持文件分享，已下载 PDF。':result==='cancelled'?'已取消分享。':'已交给系统分享。');
    }catch(e){if(stillHere())notice(form,'分享失败，请使用下载 PDF。',true);}
  };
  form.addEventListener('change',clearFile);
  scopeField.onchange = () => {
    const dates = form.querySelector('#report-dates');
    dates.hidden = scopeField.value !== 'date';
    dates.querySelectorAll('input').forEach(input => { input.disabled = dates.hidden; });
  };
  form.onsubmit = event => {
    event.preventDefault();
    submit(form, async values => {
      clearFile();
      const scope = values.get('scope');
      const start = values.get('start');
      const end = values.get('end');
      if (scope === 'date' && (!start || !end || start > end)) throw new Error('结束日期不能早于开始日期。');
      // Bind the deletion epoch before reading the fresh cloud dataset, never an
      // old offline workspace snapshot. The RPC is intentionally mandatory.
      await withAttachmentLock(userId,()=>reconcileAttachedTrades(storeFor(userId),attachmentStore(userId)));
      if(storeFor(userId).list().some(e=>e.attachmentIds?.length))throw Error('本机还有待同步截图，请先完成同步再生成 PDF。');
      const revision=scope==='cycle'?await cycleReportRevision(cycle.id):null;
      let baseline=null,baselineKnown=false;
      if(revision){try{baseline=await captureCycleReportVersion(userId,cycle.id,revision);baselineKnown=true;}catch{/* local report remains available, no blind overwrite */}}
      const workspace=await readWorkspace({includeDetails:true});
      if(!stillHere())return;
      const freshCycle=scope==='cycle'?workspace.cycles.find(c=>c.id===cycle.id):null;
      if(scope==='cycle'&&!freshCycle)throw Error('周期已变化，请刷新。');
      const trades = reportTrades(workspace, scope, cycle?.id, start, end);
      if (!trades.length) throw new Error('该范围没有可导出的交易。');
      const rows = exportRows(trades, workspace);
      const selectedStages=values.getAll('stages');
      const details=await readReportDetails(trades,selectedStages,workspace);
      if(!stillHere())return;
      await verifyReportSnapshot(workspace,trades,selectedStages,details);
      if(!stillHere())return;
      const source=await makeReportSource(workspace,details,{kind:scope,cycleId:cycle?.id,revision,start,end,stages:selectedStages});
      if(!stillHere())return;
      const filename = 'TradeGo-' + (scope === 'cycle' ? 'cycle-' + cycle.cycle_number : scope === 'date' ? start + '_' + end : 'all');
      notice(form, '正在生成 PDF…');
      const label = scope === 'cycle' ? title(freshCycle) : scope === 'date' ? start + ' 至 ' + end : '全部周期';
      let makePdf;
      try { ({makePdf} = await import('./pdf-report.js')); }
      catch {
        checkAppUpdate().catch(()=>{});
        throw new Error('PDF 模块加载失败，可能是应用版本更新或网络异常。请联网，关闭并重新打开 TradeGo；如显示「更新应用」，先更新再生成。无需清除浏览器数据。');
      }
      const analysis=reportAnalysis(trades,{cycle:freshCycle,cash:workspace.cash});
      const { file, skipped } = await makePdf({ label, trades, rows, analysis, strategies: workspace.strategies, tags: workspace.tags, selectedStages, details, source,
        progress: (current,total) => notice(form, '正在处理交易截图 ' + current + '/' + total + '…'),
      });
      if(!stillHere())return;
      await verifyReportSnapshot(workspace,trades,selectedStages,details);
      if(!stillHere())return;
      if(revision)await assertReportRevision(cycle.id,revision);
      let saved = false;
      let uploaded = false;
      if (scope === 'cycle' && !skipped && !baselineKnown)notice(form,'无法核验已有云端报告，未覆盖；已下载本地副本。',true);
      if (scope === 'cycle' && !skipped && baselineKnown) {
        try {
          await saveCycleReport(userId,cycle.id,file,revision,baseline,async()=>{if(!stillHere())throw Error('报告页面已离开。');await verifyReportSnapshot(workspace,trades,selectedStages,details);},source.fingerprint);
          uploaded = true;
          const stored = await readCycleReport(userId,cycle.id,revision);
          saved = await samePdfBytes(file,stored);
          if(!saved)throw new Error('云端文件与本地文件不同');
        } catch (error) {
          if(stillHere())notice(form, uploaded?'PDF 已上传，但云端回读校验未通过。请重新载入最新报告。':error?.name==='ReportConflictError'?error.message+' 已下载本地副本。':error?.message?.includes('50 MiB')?error.message:'PDF 已生成，但云端保存未确认。已下载本地副本。', true);
        }
      }
      if(!stillHere())return;
      if(revision)await assertReportRevision(cycle.id,revision);
      // If a concurrent edit raced the cloud write, do not present it as a verified
      // current report. Storage upsert is not atomic with the data read checks.
      if(uploaded){
        try{await verifyReportSnapshot(workspace,trades,selectedStages,details);}
        catch{if(stillHere())notice(form,'上传期间数据变化或校验失败，云端报告可能已过时，请重新生成。',true);return;}
      }
      if(!stillHere())return;
      showFile(file,filename+'.pdf',skipped?'不完整报告 · 缺失 '+skipped+' 张截图':'本次生成');
      downloadFile(file, filename + '.pdf');
      if (saved) notice(form, '已更新本周期最新 PDF。');
      else if (skipped) notice(form, 'PDF 已下载（不完整报告）。' + skipped + ' 张截图无法读取' +
        (scope === 'cycle' ? '，云端报告未覆盖。' : '。'), true);
      else if (scope !== 'cycle') notice(form, 'PDF 已下载。');
    });
  };
  const load = form.querySelector('#load-report');
  if(load)load.onclick=async()=>{
    load.disabled=true;
    try{
      const file=await readCycleReport(userId,cycle.id);
      const status=await checkCycleReportSource(file,cycle.id);
      if(stillHere()){showFile(file,'TradeGo-cycle-'+cycle.cycle_number+'.pdf','云端最近生成报告 · '+sourceStatusText(status));notice(form,status==='matched'?'已载入本周期最新 PDF。':sourceStatusText(status),status!=='matched');}
    }catch{if(stillHere())notice(form,'无法载入云端报告，请先生成报告。',true);}
    finally{load.disabled=false;}
  };
  const latest = form.querySelector('#latest-report');
  if (latest) latest.onclick = async () => {
    latest.disabled = true;
    try {
      const file=await readCycleReport(userId,cycle.id);
      if(!stillHere())return;
      const status=await checkCycleReportSource(file,cycle.id);
      if(!stillHere())return;
      showFile(file,'TradeGo-cycle-'+cycle.cycle_number+'.pdf','云端最近生成报告 · '+sourceStatusText(status));
      downloadFile(file, 'TradeGo-cycle-' + cycle.cycle_number + '.pdf');
      notice(form,status==='matched'?'已下载本周期最新 PDF。':'已下载历史报告。'+sourceStatusText(status),status!=='matched');
    } catch (error) {
      notice(form, '无法下载本周期 PDF。请先生成报告，或刷新后重试。', true);
    } finally {
      latest.disabled = false;
    }
  };
}

function renderLibrary(strategies,tags,trades){
 const isStrategies=state.libraryMode==='strategies';
 const all=isStrategies?strategies:tags;
 const enabled=item=>isStrategies?strategyActive(item):item.is_active;
 const count=all.filter(enabled).length;
 const filtered=all.filter(item=>(state.libraryStatus==='all'||(state.libraryStatus==='active')===Boolean(enabled(item)))&&[item.name,item.description,item.category].some(v=>String(v??'').toLowerCase().includes(state.librarySearch.trim().toLowerCase())));
 const controls='<div class="library-switch range-tabs"><button data-library-mode="strategies" aria-pressed="'+isStrategies+'">策略管理</button><button data-library-mode="tags" aria-pressed="'+!isStrategies+'">错误标签</button></div>'+
 '<section class="card library-header"><div class="section-head"><div><h2>'+(isStrategies?'交易策略':'错误标签')+'</h2><p class="muted">全部 '+all.length+' · 启用 '+count+' · 停用 '+(all.length-count)+'</p></div><button class="primary" id="'+(isStrategies?'new-strategy':'new-tag')+'">'+(isStrategies?'＋ 新增策略':'＋ 新增标签')+'</button></div><div class="filters library-filters"><label>搜索<input type="search" id="library-search" value="'+html(state.librarySearch)+'" placeholder="名称或说明"></label><label>状态<select id="library-status">'+[['all','全部'],['active','已启用'],['inactive','已停用']].map(([id,label])=>'<option value="'+id+'" '+(state.libraryStatus===id?'selected':'')+'>'+label+'</option>').join('')+'</select></label></div><p class="muted chart-note">'+(isStrategies?'可为一笔交易选择零个、一个或多个策略；停用后历史关联仍保留。':'系统预设 20 个错误标签，新用户自动初始化；支持自定义、改名、停用与重新启用，不支持永久删除。')+'</p></section>';
 const status=item=>'<span class="library-status '+(enabled(item)?'active-status':'inactive-status')+'">'+(enabled(item)?'已启用':'已停用')+'</span>';
 const stats=rows=>{const m=tradeStatistics(rows);return '<div class="library-stats"><div><small>关联交易</small><b>'+rows.length+' 笔</b></div><div><small>净盈亏</small><b class="'+pnlTone(m.net)+'">'+money(m.net)+'</b></div><div><small>胜率</small><b>'+rateText(m.winRate)+'</b></div></div>';};
 const strategyCards=[...filtered].sort((a,b)=>Number(strategyActive(b))-Number(strategyActive(a))||a.name.localeCompare(b.name,'zh-CN')).map(s=>{
  const rows=trades.filter(t=>strategyIdsOf(t).includes(s.id));
  const rules=[['入场规则',s.entry_rules],['出场规则',s.exit_rules],['风险管理',s.risk_rules]].filter(([,v])=>v);
  return '<article class="card library-item strategy-card"><div class="section-head"><h3>'+html(s.name)+'</h3>'+status(s)+'</div><div class="library-chips">'+(s.symbol_codes?.length?s.symbol_codes.map(code=>'<span>'+html(code)+'</span>').join(''):'<span>不限品种</span>')+'<span>'+html(strategyDirection[s.direction]??'未指定方向')+'</span></div>'+
  (s.description?'<p class="library-description">'+html(s.description)+'</p>':'')+stats(rows)+(rules.length?'<details><summary>查看策略规则</summary>'+rules.map(([label,value])=>'<h4>'+label+'</h4><p class="library-description">'+html(value)+'</p>').join('')+'</details>':'')+'<button class="row-action" data-strategy="'+html(s.id)+'">编辑策略</button></article>';
 }).join('');
 const categoryMap=new Map();
 if(!isStrategies)for(const tag of filtered){const key=tag.category||'未分类';if(!categoryMap.has(key))categoryMap.set(key,[]);categoryMap.get(key).push(tag);}
 const tagCards=[...categoryMap.entries()].map(([category,items])=>'<section class="card tag-category"><div class="section-head"><h3>'+html(category)+'</h3><span class="muted">'+items.length+' 个</span></div><ul class="catalog">'+[...items].sort((a,b)=>Number(b.is_active)-Number(a.is_active)).map(tag=>{
  const rows=trades.filter(t=>(t.mistake_tag_ids??[]).includes(tag.id));
  const m=tradeStatistics(rows);const frequency=trades.length?rateText(rows.length/trades.length):'—';
  return '<li class="tag-library-row"><div><strong>'+html(tag.name)+'</strong> '+status(tag)+'<p class="muted">关联 '+rows.length+' 笔 · 频率 '+frequency+' · 净盈亏 <span class="'+pnlTone(m.net)+'">'+money(m.net)+'</span></p></div><button data-tag="'+html(tag.id)+'">编辑</button></li>';
 }).join('')+'</ul></section>').join('');
 return controls+'<p class="muted chart-note">全部周期 · 多关联统计不可相加</p>'+(filtered.length?'<div class="library-grid">'+(isStrategies?strategyCards:tagCards)+'</div>':'<section class="card empty">没有符合条件的'+(isStrategies?'策略':'错误标签')+'</section>');
}

function strategyEditor(strategy) {
  const checkedSymbols = new Set(strategy?.symbol_codes ?? []);
  const ruleInput = (key, label) => `<label>${label}<textarea name="${key}" maxlength="5000" rows="4">${html(strategy?.[key])}</textarea></label>`;
  openEditor(strategy ? '编辑策略' : '新增策略', `
    <label>策略名称<input name="name" value="${html(strategy?.name)}" maxlength="50" required></label>
    <label>策略说明（选填）<textarea name="description" maxlength="1000" rows="3">${html(strategy?.description)}</textarea></label>
    <fieldset><legend>适用品种（选填，可多选）</legend>
      ${symbols.map(code => `<label class="check"><input type="checkbox" name="symbol_codes" value="${code}" ${checkedSymbols.has(code) ? 'checked' : ''}>${code}</label>`).join('')}</fieldset>
    <label>交易方向（选填）<select name="direction"><option value="">未指定</option>
      ${Object.entries(strategyDirection).map(([key, label]) => `<option value="${key}" ${strategy?.direction === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
    <details ${strategy?.entry_rules||strategy?.exit_rules||strategy?.risk_rules?'open':''}><summary>策略规则（选填）</summary>${ruleInput('entry_rules', '入场规则（选填）')}
    ${ruleInput('exit_rules', '出场规则（选填）')}
    ${ruleInput('risk_rules', '风险管理规则（选填）')}</details>
    <label class="check"><input name="active" type="checkbox" ${!strategy || strategyActive(strategy) ? 'checked' : ''}>启用策略</label>
    <p class="muted">停用后不可新增关联，已有交易及历史统计仍保留。</p>`,
    '保存策略', async data => {
      const name = data.get('name').trim();
      if (!name) throw new Error('请输入策略名称。');
      const selected = data.getAll('symbol_codes');
      const enabled = data.has('active');
      const payload = { name, description: data.get('description').trim() || null,
        symbol_codes: selected.length ? selected : null, direction: data.get('direction') || null,
        entry_rules: data.get('entry_rules').trim() || null, exit_rules: data.get('exit_rules').trim() || null,
        risk_rules: data.get('risk_rules').trim() || null, is_active: enabled };
      if (strategy?.deleted_at && enabled) payload.deleted_at = null;
      await writeStrategy(payload, strategy);
    });
}

function tagEditor(tag) {
  openEditor(tag ? '编辑错误标签' : '新增错误标签', `
    <label>标签名称<input name="name" value="${html(tag?.name)}" maxlength="50" required></label>
    <label>分类<input name="category" value="${html(tag?.category ?? '自定义')}" maxlength="30" required></label>
    <label class="check"><input name="active" type="checkbox" ${tag?.is_active === false ? '' : 'checked'}>启用标签</label><p class="muted">改名保留原 ID 和历史关联；停用后不可新增关联，已有历史统计仍保留。不支持永久删除。</p>`,
    '保存标签', async data => {
      const name = data.get('name').trim();
      const category = data.get('category').trim();
      if (!name || !category) throw new Error('请输入标签名称和分类。');
      await writeMistakeTag({ name, category, is_active: data.has('active') }, tag);
    });
}

function bindTradeTags(details, trade, active) {
  const list = details.querySelector('.tag-links');
  details.ontoggle = async () => {
    if (!details.open || list.dataset.loaded || list.dataset.loading) return;
    list.dataset.loading = 'true';
    notice(details, '正在加载…');
    try {
      const links = await readTradeTags(trade.id);
      const selected = new Set(links.map(link => link.tag_id));
      const tags = state.workspace?.tags.filter(tag => selected.has(tag.id) || (active && tag.is_active)) ?? [];
      if (!details.isConnected) return;
      list.innerHTML = tags.length ? `<div class="tag-options">${tags.map(tag => `<label class="check">
        <input type="checkbox" data-id="${html(tag.id)}" ${selected.has(tag.id) ? 'checked' : ''} ${active ? '' : 'disabled'}>
        <span>${html(tag.name)}${tag.is_active ? '' : '（已停用）'}</span></label>`).join('')}</div>`
        : '<p class="muted">没有可显示的标签</p>';
      list.dataset.loaded = 'true';
      notice(details, active && tags.length ? '勾选后立即保存。' : '');
      list.querySelectorAll('input').forEach(input => {
        input.onchange = async () => {
          const checked = input.checked;
          const tag = tags.find(item => item.id === input.dataset.id);
          input.disabled = true;
          try {
            await setTradeTag(trade.id, tag.id, checked);
            const updated = new Set(trade.mistake_tag_ids ?? []);
            if (checked) updated.add(tag.id); else updated.delete(tag.id);
            trade.mistake_tag_ids = [...updated];
            if (!tag.is_active && !checked) input.closest('label').remove();
            notice(details, '标签已更新。');
          } catch (error) {
            input.checked = !checked;
            notice(details, error.message || '标签更新失败。', true);
          } finally {
            input.disabled = false;
          }
        };
      });
    } catch (error) {
      notice(details, error.message || '无法加载标签。关闭再展开可重试。', true);
    } finally {
      delete list.dataset.loading;
    }
  };
}

function bindTradeImages(details, trade, active, userId) {
  const container = details.querySelector('.images');
  container.innerHTML = `
    ${active ? `<div class="fields"><label>截图分类<select name="image_stage">${Object.entries(stages)
      .map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label>
      <label>选择截图<input name="image_files" type="file" accept="image/jpeg,image/png,image/webp" multiple></label></div>
      <button type="button" data-upload>上传截图</button>` : ''}
    <label>筛选分类<select data-filter><option value="">全部</option>${Object.entries(stages)
      .map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label>
    <div class="image-grid"></div><div class="image-controls">
      <button type="button" data-prev>上一页</button><span data-count></span>
      <button type="button" data-next>下一页</button><button type="button" data-refresh>刷新预览</button></div>`;
  const grid = container.querySelector('.image-grid');
  const filter = container.querySelector('[data-filter]');
  const previous = container.querySelector('[data-prev]');
  const next = container.querySelector('[data-next]');
  const fileInput = container.querySelector('[name=image_files]');
  const upload = container.querySelector('[data-upload]');
  const pageSize = 12;
  let images;
  let page = 0;
  let renderVersion = 0;

  async function renderPage() {
    const version = ++renderVersion;
    const visible = images.filter(image => !filter.value || imageStage(image) === filter.value);
    const pages = Math.max(1, Math.ceil(visible.length / pageSize));
    page = Math.min(page, pages - 1);
    const current = visible.slice(page * pageSize, (page + 1) * pageSize);
    previous.disabled = page === 0;
    next.disabled = page >= pages - 1;
    container.querySelector('[data-count]').textContent = visible.length + ' 张 · ' + (page + 1) + '/' + pages;
    grid.textContent = current.length ? '正在加载预览…' : '没有截图';
    const urls = await signImages(current);
    if (version !== renderVersion || !details.isConnected) return;
    grid.innerHTML = current.length ? current.map(image => {
      const label = image.file_name || '交易截图';
      const url = urls.get(image.storage_path);
      return `<figure>${url ? `<a href="${html(url)}" target="_blank" rel="noopener noreferrer">
        <img src="${html(url)}" alt="${html(label)}" loading="lazy"></a>` : '<div class="muted">预览不可用</div>'}
        <figcaption><span>${stages[imageStage(image)]}</span>${html(label)}</figcaption></figure>`;
    }).join('') : '没有截图';
  }

  async function loadImages() {
    images = await readImages(trade.id);
    await renderPage();
  }

  const report = error => notice(details, error.message || '无法读取截图。', true);
  details.ontoggle = () => {
    if (details.open) loadImages().catch(report);
  };
  previous.onclick = () => { page--; renderPage().catch(report); };
  next.onclick = () => { page++; renderPage().catch(report); };
  filter.onchange = () => { page = 0; if (images) renderPage().catch(report); };
  container.querySelector('[data-refresh]').onclick = () => loadImages().catch(report);
  previous.disabled = next.disabled = true;
  if (!upload) return;

  upload.onclick = async () => {
    const files=[...fileInput.files];
    if(!files.length){notice(details,'请先选择截图。',true);return;}
    if(state.user?.id!==userId){notice(details,'请重新登录原账户。',true);return;}
    upload.disabled=fileInput.disabled=true;
    const stage=container.querySelector('[name=image_stage]').value;
    const id=crypto.randomUUID();
    let committed=false;
    try{
      files.forEach(validateImage);
      const items=files.map(file=>({id:crypto.randomUUID(),stage,file}));
      await withAttachmentLock(userId,()=>persistImageAddition(storeFor(userId),attachmentStore(userId),trade,items,id));
      committed=true;
      fileInput.value='';
      notice(details,'已保存截图任务，正在同步…');
      if(navigator.onLine)await refresh();
      const remains=storeFor(userId).list().some(e=>e.id===id);
      if(details.isConnected){
        notice(details,remains||!navigator.onLine?'截图已保存在本机，等待同步。可在首页重试。':'已上传并确认 '+files.length+' 张截图。',remains||!navigator.onLine);
        if(navigator.onLine)await loadImages().catch(report);
      }
    }catch(error){
      if(details.isConnected)notice(details,committed?'截图任务已保留，请刷新后重试。':(error.message||'本机未保存截图任务，请重试。'),true);
    }finally{upload.disabled=fileInput.disabled=false;}
  };
}

function renderFunds(cycle,account,flows,points,cycles,live){
 const sum=type=>fromCents(sumCents(flows.filter(f=>f.type===type).map(f=>usdCents(f.amount))));
 const deposit=sum('deposit'),withdrawal=sum('withdrawal'),adjustment=sum('adjustment');
 const net=fromCents(sumCents(flows.map(cashCents)));
 const active=cycle?.status==='active',anyActive=cycles.some(c=>c.status==='active');
 const equity=cycle?.ending_capital??points.at(-1).equity;
 const metric=tradeStatistics(live),rows=cycle?dashboardDays(cycle.initial_capital,live,flows):[];
 const latest=[...flows].filter(f=>!state.cashFilter||f.type===state.cashFilter).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at));
 const capital='<section class="card capital-hero funds-hero"><div class="section-head"><h2>周期资金 · USD</h2><span class="muted">'+(cycle?(active?'进行中':'已封存 · 只读'):'未创建周期')+'</span></div><span class="muted">当前权益</span><strong class="capital-total">'+(cycle?money(equity):'—')+'</strong><div class="capital-meta"><div><span>周期初始资金</span><strong>'+(cycle?money(cycle.initial_capital):'—')+'</strong></div><div><span>累计交易净盈亏</span><strong class="'+pnlTone(metric.net)+'">'+(cycle?money(metric.net):'—')+'</strong></div></div></section>';
 const cards=metricCards([['累计入金',cycle?money(deposit):'—','positive','↙'],['累计出金',cycle?money(withdrawal):'—','','↗'],['累计调整',cycle?money(adjustment):'—',pnlTone(adjustment),'±'],['净资金流水',cycle?money(net):'—',pnlTone(net),'∑']],'funds-metrics');
 const chart='<section class="card funds-chart"><div class="section-head"><h2>资金变化曲线</h2><span class="muted">USD</span></div><p class="muted chart-note">按真实日期绘制已知平仓交易及资金流水，不跨周期拼接；未填平仓时间的交易只计入当前权益。</p>'+(live.some(t=>!t.closed_at)?'<p class="muted chart-note">未填平仓时间 '+live.filter(t=>!t.closed_at).length+' 笔，净盈亏 '+money(tradeStatistics(live.filter(t=>!t.closed_at)).net)+'，未分配至日期曲线。</p>':'')+trendSvg(rows,'equity',{label:'周期资金变化曲线'})+'</section>';
 const table=latest.length?'<div class="table-wrap funds-table"><table><thead><tr><th>时间 · UTC+2</th><th>类型</th><th>变动</th><th>备注</th>'+(active?'<th>操作</th>':'')+'</tr></thead><tbody>'+latest.map(f=>'<tr><td class="cash-time">'+dateText(f.occurred_at)+'</td><td class="cash-type"><span class="library-status">'+html(cashTypes[f.type])+'</span></td><td class="cash-value '+pnlTone(cashDelta(f))+'">'+money(cashDelta(f))+'</td><td class="flow-note">'+html(f.note||'—')+'</td>'+(active?'<td class="cash-action"><button class="row-action" data-cash="'+html(f.id)+'">编辑</button></td>':'')+'</tr>').join('')+'</tbody></table></div>':'<div class="empty">没有符合条件的资金流水</div>';
 const ledger='<section class="card"><div class="section-head"><h2>资金流水</h2>'+(active?'<button class="primary" id="new-cash">＋ 新增流水</button>':'')+'</div><div class="fund-ledger-filter"><label>流水类型<select id="cash-filter"><option value="">全部类型</option>'+Object.entries(cashTypes).map(([id,label])=>'<option value="'+id+'" '+(state.cashFilter===id?'selected':'')+'>'+label+'</option>').join('')+'</select></label><span class="muted">'+latest.length+' 笔</span></div>'+table+'</section>';
 const history='<section class="card"><div class="section-head"><h2>交易周期</h2>'+(!anyActive?'<button class="primary" id="fund-new-cycle">新建周期</button>':active?'<button id="fund-archive">封存当前周期</button>':'')+'</div><p class="muted chart-note">不限笔数，仅手动封存。封存后只读；下一周期可承接非负期末资金或手动设置初始资金。</p>'+(!cycles.length?'<div class="empty">暂无周期</div>':'<div class="cycle-history">'+cycles.map(c=>'<button class="cycle-history-row" data-history-cycle="'+html(c.id)+'" aria-pressed="'+(c.id===cycle?.id)+'"><span><strong>'+html(title(c))+'</strong><small>'+html(c.started_at?dateText(c.started_at).slice(0,10):'')+(c.archived_at?' ~ '+html(dateText(c.archived_at).slice(0,10)):'')+'</small><small>期初 '+money(c.initial_capital)+(c.ending_capital!=null?' · 期末 '+money(c.ending_capital):'')+'</small></span><span class="library-status '+(c.status==='active'?'active-status':'inactive-status')+'">'+(c.status==='active'?'进行中':'已封存')+'</span><span aria-hidden="true">›</span></button>').join('')+'</div>')+'</section>';
 const defaults='<section class="card fund-default"><div class="section-head"><div><h2>账户默认初始资金</h2><strong>'+money(account.initial_capital)+'</strong></div><button id="account-capital">设置初始资金</button></div><p class="muted chart-note">仅作为新周期手动初始资金默认值，不修改已存在周期的本金。</p></section>';
 return capital+cards+'<div class="funds-layout"><div>'+chart+ledger+'</div><aside>'+history+defaults+'</aside></div>';
}

function accountCapitalEditor(account) {
  openEditor('设置账户默认初始资金', `<p>用于新周期的手动初始资金默认值。</p>
    <label>初始资金（USD）<input name="capital" type="number" step="0.01" min="0" value="${html(account.initial_capital)}" required></label>`,
    '保存', async data => {
      if(usdCents(data.get('capital'))<0)throw Error('初始资金不得为负。');
      const updated = unwrap(await client.from('accounts').update({ initial_capital: data.get('capital') })
        .eq('id', account.id).eq('version', account.version).select('id').maybeSingle());
      if (!updated) throw new Error('账户已在其他设备更新。请刷新后重试。');
    });
}

function cashEditor(cycle, flow) {
  openEditor(flow ? '编辑资金流水' : '新增资金流水', `
    <label>类型<select name="type">${Object.entries(cashTypes).map(([id, label]) =>
      `<option value="${id}" ${flow?.type === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
    <label>金额（USD）<input name="amount" type="number" step="0.01" value="${html(flow?.amount)}" required></label>
    <label>时间 · UTC+2<input type="datetime-local" name="at" value="${serverInput(flow?.occurred_at ?? new Date().toISOString())}" required></label>
    <label>备注<textarea name="note" rows="2" maxlength="500">${html(flow?.note)}</textarea></label>`,
    '保存流水', async data => {
      const type = data.get('type');
      const amount = data.get('amount');
      if (!usdCents(amount) || (type !== 'adjustment' && usdCents(amount) < 0)) {
        throw new Error(type === 'adjustment' ? '调整金额必须为非零值。' : '存入和取出金额必须大于零。');
      }
      const at = data.get('at');
      await writeCash({
        account_id: cycle.account_id,
        cycle_id: cycle.id,
        type, amount,
        occurred_at: at === serverInput(flow?.occurred_at) ? flow.occurred_at : serverTime(at),
        note: data.get('note').trim() || null,
      }, flow);
    }, flow ? () => writeCash({ deleted_at: new Date().toISOString() }, flow) : undefined, '删除流水', '这笔资金流水将从权益和结算中移除。');
}

function drawChart(canvas, points, series = [['equity','#f4b83f'],['trading','#22c55e']]) {
  const context = canvas.getContext('2d');
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  context.scale(ratio, ratio);
  const values = points.flatMap(p => series.map(([key])=>p[key]));
  const min = values.reduce((a, b) => Math.min(a, b));
  const max = values.reduce((a, b) => Math.max(a, b));
  const span = max - min || 1;
  const left = 74;
  const right = width - 10;
  const top = 16;
  const bottom = height - 18;
  context.font = '11px system-ui';
  for (let i = 0; i < 5; i++) {
    const y = top + (bottom - top) * i / 4;
    context.strokeStyle = '#263244';
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
    context.fillStyle = '#9cabc0';
    context.fillText(money(max - (max - min) * i / 4), 0, y + 4, left - 8);
  }
  for (const [key, color] of series) {
    context.strokeStyle = color;
    context.lineWidth = 2;
    context.beginPath();
    points.forEach((p, i) => {
      const x = left + (right - left) * i / (points.length - 1);
      const y = max === min ? (top + bottom) / 2 : bottom - (bottom - top) * (p[key] - min) / span;
      if (i === 0) context.moveTo(x, y); else context.lineTo(x, y);
    });
    context.stroke();
  }
}

function installInstructions() {
  openEditor('安装 TradeGo', '<p>在 Safari 点分享，再点「添加到主屏幕」。</p>');
}

function openEditor(heading, body, actionLabel, action, secondary, secondaryLabel = '移入回收站', secondaryDescription = '这笔交易将从统计中移除，可以在回收站恢复。', afterSave, refreshAfterSave=true) {
  newImages?.dispose();newImages=null;
  dialog.classList.remove('trade-sheet','detail-sheet');
  dialog.innerHTML = `<form><div class="section-head"><h2 id="dialog-title">${heading}</h2>
    <button type="button" id="close-dialog" aria-label="关闭">×</button></div>
    ${body}<p role="status"></p><div class="dialog-actions">
    ${secondary ? '<button type="button" class="danger" id="secondary">' + secondaryLabel + '</button>' : ''}
    ${action ? `<button type="submit" class="primary">${actionLabel}</button>` : ''}</div></form>`;
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  const form = dialog.querySelector('form');
  const close = dialog.querySelector('#close-dialog');
  close.onclick = () => {if(form.dataset.saving!=='true')dialog.close();};
  if (action) form.onsubmit = event => {
    event.preventDefault();
    submit(form, async data => {
      const saved=await action(data);
      dialog.close();
      if(refreshAfterSave)await refresh().catch(workspaceError);
      if(afterSave)afterSave(saved);
    });
  };
  if (secondary) dialog.querySelector('#secondary').onclick = () => {
    openEditor(secondaryLabel, '<p>' + secondaryDescription + '</p>', '确认', secondary);
  };
  if (!dialog.open) dialog.showModal();
}

function cycleEditor(previous, account) {
  const carry = previous?.status === 'archived' && previous.ending_capital != null && Number(previous.ending_capital) >= 0;
  openEditor('新建周期', `<p class="muted">新周期不限交易笔数，仅手动封存。${previous?.status==='archived'&&Number(previous.ending_capital)<0?'上期为负数，必须手动设置非负初始资金。':''}</p><label>周期名称<input name="name" maxlength="80" placeholder="选填"></label>
    <label>初始资金来源<select name="mode"><option value="reset">手动设置</option>
      ${carry ? `<option value="carry">承接上期 ${money(previous.ending_capital)}</option>` : ''}</select></label>
    <label id="capital-label">初始资金（USD）<input name="capital" type="number" min="0" step="0.01" value="${html(account.initial_capital)}" required></label>`,
    '创建周期', async data => {
      const mode = data.get('mode');
      if(mode==='reset'&&usdCents(data.get('capital'))<0)throw Error('初始资金不得为负。');
      const cycle = unwrap(await client.rpc('create_trading_cycle', {
        p_account_id: account.id, p_capital_mode: mode,
        p_initial_capital: mode === 'reset' ? data.get('capital') : null,
        p_name: data.get('name') || null,
      }));
      state.cycle = cycle.id;
    });
  dialog.querySelector('[name=mode]').onchange = event => {
    const carryMode = event.target.value === 'carry';
    dialog.querySelector('#capital-label').hidden = carryMode;
    dialog.querySelector('[name=capital]').disabled = carryMode;
  };
}

function bindStopHistory(details,trade,active) {
  const list=details.querySelector('.stop-list');
  const editor=details.querySelector('.stop-editor');
  let rows=[], original=null, busy=false;
  const price=details.querySelector('[data-stop-price]'), time=details.querySelector('[data-stop-time]'), note=details.querySelector('[data-stop-note]');
  const reset=()=>{
    original=null;
    if(editor){price.value='';time.value=serverInput(new Date().toISOString());note.value='';editor.querySelector('[data-stop-save]').textContent='新增止损记录';}
  };
  const load=async()=>{
    rows=await readStopHistory(trade.id);
    if(!details.isConnected)return;
    list.innerHTML=rows.length?`<ol class="catalog">${stopTimeline(rows,trade.initial_stop_price).map(row=>`<li><div><strong>${html(row.previous??'未记录')} → ${html(row.stop_price)}</strong><p class="muted">${html(dateText(row.moved_at))} · UTC+2</p>${row.note?`<p>${html(row.note)}</p>`:''}</div>${active?`<div><button type="button" data-stop-edit="${html(row.id)}">编辑</button><button type="button" data-stop-delete="${html(row.id)}">删除</button></div>`:''}</li>`).join('')}</ol>`:'<p class="muted">暂无移动止损历史</p>';
    list.querySelectorAll('[data-stop-edit]').forEach(b=>b.onclick=()=>{
      if(busy)return;
      original=rows.find(r=>r.id===b.dataset.stopEdit);
      price.value=original.stop_price;time.value=serverInput(original.moved_at);note.value=original.note??'';
      editor.querySelector('[data-stop-save]').textContent='保存止损修改';
    });
    list.querySelectorAll('[data-stop-delete]').forEach(b=>b.onclick=()=>run(async()=>{
      if(!confirm('确定删除这条止损历史？初始风险和最终止损不受影响。'))return;
      await deleteStopHistory(rows.find(r=>r.id===b.dataset.stopDelete)); reset();
    }));
  };
  const run=async(action)=>{
    if(busy)return;
    busy=true;
    try{await action();await load();notice(details,'止损历史已更新。');}
    catch(e){notice(details,e.message||'操作失败，请重试。',true);}
    finally{busy=false;}
  };
  details.ontoggle=async()=>{
    if(!details.open||busy)return;
    busy=true;
    try{await load();notice(details,'');}catch(e){notice(details,e.message||'无法读取止损历史。',true);}finally{busy=false;}
  };
  if(editor){
    reset();
    editor.querySelector('[data-stop-save]').onclick=()=>run(async()=>{
      const payload=stopPayload(price.value,time.value,note.value);
      if(original && time.value===serverInput(original.moved_at))payload.moved_at=original.moved_at;
      await writeStopHistory(trade.id,payload,original);reset();
    });
    editor.querySelector('[data-stop-cancel]').onclick=()=>{if(!busy)reset();};
  }
}
function displayFields(rows){return '<dl class="detail-fields">'+rows.map(([label,value])=>`<div><dt>${html(label)}</dt><dd>${html(value??'—')}</dd></div>`).join('')+'</dl>';}
function tradeSummary(trade){
 const active=state.workspace.cycles.some(c=>c.id===trade.cycle_id&&c.status==='active');
 const names=state.workspace.strategies.filter(s=>strategyIdsOf(trade).includes(s.id)).map(s=>s.name).join('、');
 return `<div class="trade-summary"><div class="section-head"><strong><span class="symbol-icon symbol-${html(trade.symbol_code)}">${symbolMark(trade.symbol_code)}</span> ${html(trade.symbol_code)}</strong><span class="pill ${pnlTone(trade.final_net_pnl)}">${resultName(trade.final_net_pnl)}</span></div><div class="detail-pnl ${pnlTone(trade.final_net_pnl)}">${money(trade.final_net_pnl)} <small>USD</small></div>
 ${displayFields([['方向',trade.direction==='long'?'做多':'做空'],['R 值',trade.r_multiple==null?'—':Number(trade.r_multiple).toFixed(2)],['复盘状态',reviewStatusLabel(trade.review_status)],['周期状态',active?'进行中':'已封存 · 只读'],['开仓时间 · UTC+2',dateText(trade.opened_at)],['平仓时间 · UTC+2',dateText(trade.closed_at)],['开仓价',trade.open_price],['平仓价',trade.close_price],['仓位',trade.quantity==null?'—':trade.quantity+' '+(trade.quantity_unit??'')],['策略',names||'未分类']])}</div>`;
}
function renderTradePage(rows,selected,total,pages){
 return `<div class="trades-layout"><section class="card trades-list"><div class="section-head"><h2>全部交易</h2><span class="muted">${total} 笔</span></div>${renderTable(rows,false,'没有符合筛选的交易',true)}
 <div class="trade-pagination"><span class="muted">共 ${total} 条记录</span><button id="trade-prev" ${state.tradePage===1?'disabled':''}>‹</button><span>${state.tradePage} / ${pages}</span><button id="trade-next" ${state.tradePage>=pages?'disabled':''}>›</button><select id="trade-page-size" aria-label="每页笔数">${[10,20,50].map(n=>`<option value="${n}" ${state.tradePageSize===n?'selected':''}>每页 ${n}</option>`).join('')}</select></div></section>
 <aside class="card trade-side"><div class="section-head"><h2>交易详情</h2></div>${selected?tradeSummary(selected)+`<p class="detail-note">${html(selected.review_notes||selected.entry_reason||'暂无备注')}</p><button id="side-detail" class="primary">打开完整详情</button>`:'<p class="muted">请选择交易</p>'}</aside></div>`;
}
function tradeDetail(trade){
 const active=state.workspace.cycles.some(c=>c.id===trade.cycle_id&&c.status==='active');
 const discipline=disciplineFields.map(([key,label])=>[label,trade[key]===true?'是':trade[key]===false?'否':'未记录']);
 const readOnly=`<div class="detail-actions detail-top-actions">${active?'<button type="button" id="edit-trade" class="primary">编辑交易</button><button type="button" id="again-trade">再记一笔</button>':'<span class="muted">已封存 · 只读</span>'}</div><section class="editor-section">${tradeSummary(trade)}</section><section class="editor-section"><h3>风险与止损</h3>${displayFields([['初始风险（USD）',trade.initial_risk_amount==null?'—':money(trade.initial_risk_amount)],['初始风险比例',trade.initial_risk_pct==null?'—':trade.initial_risk_pct+'%'],['初始止损价',trade.initial_stop_price],['最终止损价',trade.final_stop_price],['计划盈亏比',trade.planned_rr]])}</section>
 <section class="editor-section"><h3>交易计划与复盘</h3>${displayFields(reviewTextFields.map(([key,label])=>[label,trade[key]]))}</section><section class="editor-section"><h3>交易纪律</h3>${displayFields(discipline)}</section>
 <details id="trade-stops"><summary>移动止损历史</summary><div class="stop-list"></div>${active?`<div class="stop-editor"><label>移动后止损价格<input type="number" step="any" data-stop-price></label><label>移动时间 · UTC+2<input type="datetime-local" data-stop-time></label><label>移动原因（选填）<textarea maxlength="500" data-stop-note rows="2"></textarea></label><button type="button" data-stop-save>新增止损记录</button><button type="button" data-stop-cancel>清空输入</button></div>`:''}<p role="status"></p></details>
 <details id="trade-tags"><summary>错误标签</summary><div class="tag-links"></div><p role="status"></p></details><details id="trade-images"><summary>交易截图</summary><div class="images"></div><p role="status"></p></details>
 `;
 openEditor('交易详情',readOnly,null,null,active?()=>writeTrade({deleted_at:new Date().toISOString()},trade):undefined);
 dialog.classList.add('trade-sheet','detail-sheet');
 dialog.querySelector('#edit-trade')?.addEventListener('click',()=>tradeEditor(trade));
 dialog.querySelector('#again-trade')?.addEventListener('click',()=>{state.cycle=trade.cycle_id;tradeEditor();});
 bindStopHistory(dialog.querySelector('#trade-stops'),trade,active);
 bindTradeTags(dialog.querySelector('#trade-tags'),trade,active);
 bindTradeImages(dialog.querySelector('#trade-images'),trade,active,state.user.id);
}
function tradeEditor(trade, recycled = false) {
  const workspace = state.workspace;
  const owner=state.user.id;
  const cycleId = trade?.cycle_id ?? state.cycle;
  const active = workspace.cycles.some(c => c.id === cycleId && c.status === 'active');
  if (recycled) {
    openEditor('恢复交易', `<p>${html(trade.symbol_code)} · ${money(trade.final_net_pnl)}</p>
      <p>${active ? '恢复后，交易会重新计入本期统计。' : '该周期已封存，交易已锁定。'}</p>${trade.review_notes?`<p>${html(trade.review_notes)}</p>`:''}${tradeSummary(trade)}`,
      '恢复交易', active&&workspace.cleanupStatusKnown===true ? async()=>{
        const status=unwrap(await client.rpc('my_trade_cleanup_status'));
        if(!Array.isArray(status?.jobs)||status.jobs.some(j=>j.trade_id===trade.id))throw Error('删除任务状态未确认或已经受理，不能恢复。请刷新。');
        return writeTrade({deleted_at:null},trade);
      } : null);
    return;
  }
  const selectedStrategies = new Set(strategyIdsOf(trade));
  const strategies = workspace.strategies.filter(s => selectedStrategies.has(s.id) || (active && strategyActive(s)));
  const input = (key, label, step = 'any', extra = '') =>
    `<label>${label}<input name="${key}" type="number" step="${step}" value="${html(trade?.[key])}" ${extra}></label>`;
  const textField = ([key,label,limit]) => key === 'timeframe' || key.startsWith('emotion_')
    ? `<label>${label}<input name="${key}" maxlength="${limit}" value="${html(trade?.[key])}"></label>`
    : `<label>${label}<textarea name="${key}" rows="3" maxlength="${limit}">${html(trade?.[key])}</textarea></label>`;
  const optionalSelect = (key,label,options) => `<label>${label}<select name="${key}">${options.map(([value,caption])=>
    `<option value="${value}" ${String(trade?.[key] ?? '')===value?'selected':''}>${caption}</option>`).join('')}</select></label>`;
  openEditor(trade ? '编辑交易' : '新增交易', `<fieldset ${active ? '' : 'disabled'}>
    <section class="editor-section"><h3>基本信息</h3><p class="muted">一笔完整交易 · USD · MT5 UTC+2</p><div class="fields"><label>品种<select name="symbol_code">${symbols.map(s => `<option ${s === trade?.symbol_code ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <label>方向<select name="direction"><option value="long">做多</option><option value="short" ${trade?.direction === 'short' ? 'selected' : ''}>做空</option></select></label>
    ${input('final_net_pnl', '最终净盈亏（USD）', '0.01', 'required')}
    ${input('initial_risk_amount', '初始风险（USD）', '0.01', 'min="0.01"')}
    <label>开仓时间 · UTC+2<input type="datetime-local" name="opened_at" value="${serverInput(trade?.opened_at)}"></label>
    <label>平仓时间 · UTC+2<input type="datetime-local" name="closed_at" value="${serverInput(trade?.closed_at)}"></label></div></section>
    <fieldset class="editor-section"><legend>交易策略（选填，可多选）</legend>
    ${strategies.length ? strategies.map(s => `<label class="check"><input type="checkbox" name="strategy_ids" value="${html(s.id)}" ${selectedStrategies.has(s.id) ? 'checked' : ''}>${html(s.name)}${strategyActive(s) ? '' : '（已停用）'}</label>`).join('') : '<p class="muted">暂无可选策略</p>'}
    <p class="muted">不勾选即为未分类；已停用策略仅显示已有的关联。</p></fieldset>
    <details><summary>价格与仓位</summary><div class="fields">
    ${input('open_price','开仓价','any','min="0.00000001"')}${input('close_price','平仓价','any','min="0.00000001"')}
    ${input('quantity','仓位数量','any','min="0.00000001"')}${input('initial_stop_price','初始止损价','any','min="0.00000001"')}
    ${input('final_stop_price','最终止损价','any','min="0.00000001"')}
    ${input('initial_risk_pct','初始风险比例（%）','0.0001','min="0.0001" max="100"')}
    ${input('planned_rr','计划盈亏比','0.0001','min="0.0001"')}
    </div><p class="muted">初始风险金额由你手动填写，R 值由最终净盈亏 ÷ 初始风险计算。最终止损与移动历史独立记录。</p></details>
    <details><summary>交易计划与复盘（选填）</summary>
    ${optionalSelect('review_status','复盘状态',[['','未设置'],['pending','待复盘'],['reviewed','已复盘']])}
    ${reviewTextFields.map(textField).join('')}
    </details>
    <details><summary>交易纪律（选填）</summary><div class="fields">
    ${disciplineFields.map(([key,label])=>optionalSelect(key,label,[['','未记录'],['true','是'],['false','否']])).join('')}
    </div></details>
    </fieldset>
    ${trade ? `<details id="trade-stops"><summary>移动止损历史</summary><p class="muted">按移动时间排序；前一价格来自初始止损或上一条记录。不会自动修改初始风险、最终止损或 R 值。</p><div class="stop-list"></div>${active?`<div class="stop-editor"><label>移动后止损价格<input type="number" step="any" data-stop-price></label><label>移动时间 · UTC+2<input type="datetime-local" data-stop-time></label><label>移动原因（选填）<textarea maxlength="500" data-stop-note rows="2"></textarea></label><button type="button" data-stop-save>新增止损记录</button><button type="button" data-stop-cancel>清空输入</button></div>`:''}<p role="status"></p></details>`:'<p class="muted">保存交易后可添加移动止损历史。</p>'}
    ${trade ? '<details id="trade-tags"><summary>错误标签</summary><div class="tag-links"></div><p role="status"></p></details><details id="trade-images"><summary>交易截图</summary><div class="images"></div><p role="status"></p></details>' : active?newImageFields():''}`, '保存交易', active ? async data => {
      const optional = key => data.get(key) || null;
      const time = key => data.get(key) === serverInput(trade?.[key]) ? trade?.[key] ?? null : serverTime(data.get(key));
      const opened = time('opened_at');
      const closed = time('closed_at');
      if (opened && closed && Date.parse(closed) < Date.parse(opened)) throw new Error('平仓时间不能早于开仓时间。');
      const symbol = data.get('symbol_code');
      const payload = {
        account_id: workspace.account.id, cycle_id: cycleId, symbol_code: symbol, direction: data.get('direction'),
        final_net_pnl: data.get('final_net_pnl'), initial_risk_amount: optional('initial_risk_amount'),
        opened_at: opened, closed_at: closed, open_price: optional('open_price'), close_price: optional('close_price'),
        quantity: optional('quantity'), quantity_unit: optional('quantity') ? ({ XAUUSD: '手', BTCUSD: 'BTC', ETHUSD: 'ETH' })[symbol] : null,
        initial_stop_price: optional('initial_stop_price'), final_stop_price: optional('final_stop_price'),
        initial_risk_pct: optional('initial_risk_pct'), planned_rr: optional('planned_rr'), ...reviewPayload(data),
      };
      usdCents(payload.final_net_pnl);
      if(payload.initial_risk_amount!=null&&usdCents(payload.initial_risk_amount)<=0)throw Error('初始风险必须大于零。');
      if(trade){
        const changed=['initial_stop_price','initial_risk_amount'].filter(k=>{
          const before=trade[k]==null?null:Number(trade[k]),after=payload[k]==null?null:Number(payload[k]);
          return before!==after;
        });
        if(changed.length && !confirm('你正在主动修正初始止损或初始风险。修改初始风险金额会重新计算 R 值；移动止损请使用独立历史记录。确认修改？'))throw new Error('已取消初始风险修正，交易未保存。');
      }
      const strategyIds = data.getAll('strategy_ids');
      if (trade) {await writeTradeWithStrategies(payload, trade, strategyIds);return trade.id;}
      if(state.user?.id!==owner)throw Error('登录账户已变化，未保存交易。');
      const id=crypto.randomUUID(),entry={id,queuedAt:new Date().toISOString(),payload,strategyIds};
      const selected=newImages?.items()??[];
      if(selected.length){
        newImages.lock(true);
        try{await withAttachmentLock(owner,()=>persistAttachedTrade(storeFor(owner),attachmentStore(owner),entry,selected));}
        catch(error){newImages?.lock(false);throw Error('本机未能保存待上传截图，交易尚未提交。请释放空间或移除图片后重试。');}
      }else storeFor(owner).put(entry);
      return id;
    } : null, trade && active ? () => writeTrade({ deleted_at: new Date().toISOString() }, trade) : undefined, undefined, undefined, id=>{const saved=state.workspace?.trades.find(t=>t.id===id&&!t.deleted_at);if(saved&&!offlineMode)tradeDetail(saved);});
  dialog.classList.add('trade-sheet');
  const stops = dialog.querySelector('#trade-stops');
  if(stops)bindStopHistory(stops,trade,active);
  const tagDetails = dialog.querySelector('#trade-tags');
  if (tagDetails) bindTradeTags(tagDetails, trade, active);
  const imageDetails = dialog.querySelector('#trade-images');
  if (imageDetails) bindTradeImages(imageDetails, trade, active, state.user.id);
  const picker=dialog.querySelector('#new-trade-images');
  if(picker)newImages=bindNewImages(picker);

}

// A stalled SDK startup must not silently authorize cached data or trap the user.
let initialAuthObserved=false;
const startupTimer=setTimeout(()=>{
  if(initialAuthObserved||state.user||recovering())return;
  root.innerHTML=`<main class="auth"><section class="auth-card">${brand}<h1>连接尚未完成</h1><p>请检查网络或重新加载。已保存在设备上的待同步交易不会因此删除。</p><button class="primary" id="retry-startup">重新加载</button></section></main>`;
  root.querySelector('#retry-startup').onclick=()=>location.reload();
},12000);
if (recoveryLanding || emailChangeLanding) renderAuth();
client.auth.onAuthStateChange((event, session) => {
  initialAuthObserved=true;clearTimeout(startupTimer);
  const next = session?.user ?? null;
  const changed = state.user?.id !== next?.id;
  state.user = next;
  if (changed) {
    offlineMode = false;
    syncErrors = new Map();
    ++loadVersion;
    chartObserver?.disconnect();
    state.workspace = null;
    state.cycle = null;
    state.page = 'overview';
    state.dashboardRange='all';state.dashboardDay=null;pageScroll.clear();syncedAt=null;state.tradeSelected=null;state.tradePage=1;state.tradeSymbol=state.tradeDirection=state.tradeResult=state.tradeSearch=state.tradeFrom=state.tradeTo='';
    state.month = state.day = null;state.calendarMode='month';state.libraryMode='strategies';state.libraryStatus='all';state.librarySearch='';state.cashFilter='';state.recycleScope='all';state.recycleSymbol=state.recycleSearch='';state.recycleSelected=[];
    state.analyticsSymbol = state.analyticsStrategy = '';
    state.allAnalytics = false;state.analysisScope='cycle';state.analysisFrom=state.analysisTo=state.analysisDirection=state.analysisGroup='';state.analysisStrategies=[];state.analysisEquityCycle=null;
    if (dialog.open) dialog.close();
  }
  if (event === 'PASSWORD_RECOVERY' && next) {
    ++loadVersion;
    chartObserver?.disconnect();
    if (dialog.open) dialog.close();
    recoveryUserId = next.id;
    state.authMode = 'recovery';
    history.replaceState(null, '', location.pathname);
    renderAuth();
    return;
  }
  if (recovering()) {
    // INITIAL_SESSION may arrive before PASSWORD_RECOVERY. Never open the dashboard or
    // trust an unrelated cached session; the verified event above can still replace this state.
    if (state.authMode === 'recoveryPending' && event === 'INITIAL_SESSION') {
      state.authMode = 'recoveryError';
      renderAuth();
    } else if (state.authMode === 'recovery' && (!next || next.id !== recoveryUserId)) {
      recoveryUserId = null;
      state.authMode = 'recoveryError';
      renderAuth();
    }
    return;
  }
  if (!next) renderAuth();
  else if (changed || !state.workspace) setTimeout(() => refresh().catch(workspaceError), 0);
  else if(event==='USER_UPDATED'&&!dialog.open&&state.page==='settings')render();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.user && state.workspace && !dialog.open && !recovering()) {
    refresh().catch(workspaceError);
  }
});

for (const event of ['online', 'offline']) {
  window.addEventListener(event, () => {
    if (state.user && !recovering() && !dialog.open) refresh().catch(workspaceError);
  });
}
dialog.addEventListener('cancel',event=>{if(dialog.querySelector('form')?.dataset.saving==='true')event.preventDefault();});
dialog.addEventListener('close', () => {
  if(!dialog.open){newImages?.dispose();newImages=null;}
  if (state.user && !recovering() && navigator.onLine && offlineMode) refresh().catch(workspaceError);
});
