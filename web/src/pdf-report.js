import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fontUrl from '@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf?url';
import { client, unwrap, readStopHistory } from './data.js';
import { imageStage, readImages, stages } from './images.js';
import { money, serverInput } from './metrics.js';
import { stopTimeline } from './stop-history.js';
import { disciplineFields, reviewTextFields, reviewStatusLabel, reviewBreakdown } from './review.js';
import { strategyBreakdown, symbolBreakdown, tradeStatistics } from './analytics.js';

async function toJpeg(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1440 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const converted = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.82));
    if (!converted) throw new Error('截图转换失败');
    return converted.arrayBuffer();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function makePdf({ label, trades, rows, capital = null, strategies = [], tags = [], selectedStages, progress }) {
  const response = await fetch(fontUrl);
  if (!response.ok) throw new Error('无法加载 PDF 中文字体。');
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  // Embed the complete static TrueType font. Some mobile PDF renderers omit
  // glyphs from fontkit-generated CJK subsets even when text extraction works.
  // Keeping original glyph IDs avoids the subset mapping compatibility issue.
  const font = await pdf.embedFont(await response.arrayBuffer(), {subset:false});
  const glyphs = new Set(font.getCharacterSet());
  const clean = value => Array.from(String(value ?? '').replace(/[\r\n\t]/g,' '),c =>
    glyphs.has(c.codePointAt(0)) ? c : '?').join('');
  let page;
  let y;
  function newPage() {
    page = pdf.addPage([595.28,841.89]);
    page.drawText('TradeGo 2.0', {x:44,y:799,font,size:11,color:rgb(.1,.48,.39)});
    page.drawText(String(pdf.getPageCount()), {x:535,y:29,font,size:9});
    y = 767;
  }
  function ensure(height) {
    if (y - height < 55) newPage();
  }
  function line(value, size = 11) {
    let row = '';
    for (const char of clean(value)) {
      if (row && font.widthOfTextAtSize(row + char,size) > 507) {
        ensure(size+7);
        page.drawText(row,{x:44,y,font,size});
        y -= size+7;
        row = '';
      }
      row += char;
    }
    ensure(size+7);
    page.drawText(row,{x:44,y,font,size});
    y -= size+7;
  }

  newPage();
  line('交易报告 · ' + label, 19);
  line('USD · MT5 UTC+2');
  line('生成时间：'+serverInput(new Date().toISOString()).replace('T',' ')+' · UTC+2',10);
  const stats = tradeStatistics(trades);
  const factor = stats.profitFactor === Infinity ? '∞' : stats.profitFactor?.toFixed(2) ?? '—';
  line('交易 ' + trades.length + ' 笔 · 净盈亏 ' + money(stats.net) + ' · 最大回撤 ' + money(stats.drawdown));
  line('胜率 ' + (stats.winRate == null ? '—' : (100 * stats.winRate).toFixed(1) + '%') +
    ' · 盈利因子 ' + factor + ' · 平均 R ' + (stats.meanR?.toFixed(2) ?? '—'));
  const optionalMoney = value => value == null ? '—' : money(value);
  const payoff = value => value == null ? '—' : value.toFixed(2) + ':1';
  line('均盈 ' + optionalMoney(stats.averageWin) + ' · 均亏 ' + optionalMoney(stats.averageLoss) + ' · 盈亏比 ' + payoff(stats.payoffRatio));
  line('单笔期望 ' + optionalMoney(stats.expectancy) + ' · 盈 ' + stats.wins + ' / 亏 ' + stats.losses + ' / 保本 ' + stats.breakeven);
  if (capital) line('初始资金 ' + money(capital.initial) + ' · ' + (capital.archived ? '结束资金 ' : '当前权益 ') + money(capital.ending));
  y -= 10;
  ensure(170);
  line('累计交易净盈亏曲线（不含存取款）',14);
  line('按平仓时间排序；未填平仓时间时按创建时间排序。',9);
  const ordered = [...trades].sort((a,b) => Date.parse(a.closed_at ?? a.created_at)-Date.parse(b.closed_at ?? b.created_at) ||
    Date.parse(a.created_at)-Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id)));
  let cents = 0;
  const points = [0, ...ordered.map(t => (cents += Math.round(Number(t.final_net_pnl)*100))/100)];
  const low = points.reduce((a,b)=>Math.min(a,b),0), high = points.reduce((a,b)=>Math.max(a,b),0);
  const range = high-low || 1, x0=48, width=495, bottom=y-110, height=96;
  const Y = v => bottom + (v-low)/range*height;
  page.drawRectangle({x:x0,y:bottom,width,height,borderWidth:.5,borderColor:rgb(.7,.7,.7)});
  page.drawLine({start:{x:x0,y:Y(0)},end:{x:x0+width,y:Y(0)},thickness:.6,color:rgb(.6,.6,.6)});
  for(let i=1;i<points.length;i++) page.drawLine({
    start:{x:x0+width*(i-1)/(points.length-1),y:Y(points[i-1])},
    end:{x:x0+width*i/(points.length-1),y:Y(points[i])},
    thickness:1.1,color:rgb(.1,.48,.39),
  });
  y = bottom - 16;
  line('最低 ' + money(low) + ' · 最高 ' + money(high) + ' · 期末 ' + money(stats.net),10);
  y -= 10;
  ensure(60);
  line('品种独立统计',14);
  for(const g of symbolBreakdown(trades)){
    line(g.symbol + ' · ' + g.count + ' 笔 · 净盈亏 ' + money(g.net),11);
    line('PF ' + (g.profitFactor === Infinity ? '∞' : g.profitFactor?.toFixed(2) ?? '—') +
      ' · 盈亏比 ' + payoff(g.payoffRatio) + ' · 单笔期望 ' + optionalMoney(g.expectancy),10);
  }
  y -= 12;
  ensure(60);
  line('策略独立统计',14);
  line('多策略交易计入各关联策略；整体总计只计一次，各组数据不可相加。',10);
  const formatFactor = value => value === Infinity ? '∞' : value?.toFixed(2) ?? '—';
  const groups = strategyBreakdown(trades, strategies);
  if (!groups.length) line('暂无策略统计。',10);
  for (const group of groups) {
    ensure(56);
    line(group.name + (group.inactive ? '（已停用）' : ''),12);
    line('交易 ' + group.count + ' 笔 · 净盈亏 ' + money(group.net) +
      ' · 胜率 ' + (group.winRate == null ? '—' : (100 * group.winRate).toFixed(2) + '%'));
    line('PF ' + formatFactor(group.profitFactor) + ' · 平均 R ' + (group.meanR?.toFixed(2) ?? '—') +
      ' · 最大回撤 ' + money(group.drawdown),10);
    line('盈亏比 ' + payoff(group.payoffRatio) + ' · 单笔期望 ' + optionalMoney(group.expectancy),10);
    y -= 6;
  }
  y -= 12;
  ensure(60);
  line('交易复盘分析',14);
  const review = reviewBreakdown(trades,tags);
  const counts = rows => rows.length ? rows.map(r=>r.label+' '+r.count+' 笔').join(' · ') : '暂无记录';
  line('复盘状态：'+counts(review.statuses));
  line('开仓前情绪：'+counts(review.before));
  line('平仓后情绪：'+counts(review.after));
  for(const d of review.discipline) line(d.label+'：是 '+d.yes+' · 否 '+d.no+' · 未记录 '+d.unknown,10);
  line('错误标签排行（同一交易可有多个标签）',12);
  for(const r of review.tags) line(r.label+' '+r.count+' 笔',10);
  if(!review.tags.length) line('暂无错误标签',10);
  y -= 12;
  ensure(60);
  line('交易明细',14);
  let skipped = 0;
  for (const [index,trade] of trades.entries()) {
    const row = rows[index];
    ensure(58);
    line((index + 1) + '. ' + row.symbol_code + ' · ' + row.direction + ' · ' + money(row.final_net_pnl),14);
    line('开仓 ' + (row.opened_at ?? '—') + '   平仓 ' + (row.closed_at ?? '—'));
    line('开仓价 ' + (row.open_price ?? '—') + ' · 平仓价 ' + (row.close_price ?? '—') + ' · 仓位 ' + (row.quantity ?? '—') + ' ' + (row.quantity_unit ?? ''));
    line('初始风险 ' + optionalMoney(row.initial_risk_amount) + ' · R ' + (row.r_multiple == null ? '—' : Number(row.r_multiple).toFixed(2)) + ' · 初始止损 ' + (row.initial_stop_price ?? '—'));
    line('最终止损 '+(row.final_stop_price??'—'));
    const history=stopTimeline(await readStopHistory(trade.id),trade.initial_stop_price);
    if(history.length){
      line('移动止损历史',12);
      for(const h of history)line(serverInput(h.moved_at).replace('T',' ')+' · '+(h.previous??'未记录')+' → '+h.stop_price+(h.note?' · '+h.note:''),10);
    }
    if (row.strategy) line('策略：' + row.strategy);
    if (trade.review_status) line('复盘状态：'+reviewStatusLabel(trade.review_status));
    for(const [key,label] of reviewTextFields) if(trade[key]) line(label+'：'+trade[key]);
    for(const [key,label] of disciplineFields) if(typeof trade[key]==='boolean') line(label+'：'+(trade[key]?'是':'否'),10);
    if(row.mistake_tag_names?.length) line('错误标签：'+row.mistake_tag_names.join('、'));
    if (selectedStages.length) {
      progress?.(index + 1, trades.length);
      const images = await readImages(trade.id);
      for (const image of images.filter(item => selectedStages.includes(imageStage(item)))) {
        try {
          const blob = unwrap(await client.storage.from('trade-images').download(image.storage_path));
          const picture = await pdf.embedJpg(await toJpeg(blob));
          const scaled = picture.scale(Math.min(507 / picture.width,320 / picture.height,1));
          ensure(scaled.height + 30);
          line(stages[imageStage(image)] + ' · ' + (image.file_name ?? '交易截图'),10);
          ensure(scaled.height+8);
          page.drawImage(picture,{x:44,y:y-scaled.height,width:scaled.width,height:scaled.height});
          y -= scaled.height + 8;
        } catch {
          skipped++;
        }
      }
    }
    y -= 10;
  }
  if (skipped) line('无法读取的截图：' + skipped + ' 张');
  return { file:new Blob([await pdf.save()],{type:'application/pdf'}), skipped };
}
