import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fontUrl from '@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf?url';
import { client, unwrap } from './data.js';
import { imageStage, readImages, stages } from './images.js';
import { money } from './metrics.js';
import { strategyBreakdown, tradeStatistics } from './analytics.js';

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

export async function makePdf({ label, trades, rows, strategies = [], selectedStages, progress }) {
  const response = await fetch(fontUrl);
  if (!response.ok) throw new Error('无法加载 PDF 中文字体。');
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await response.arrayBuffer(), {subset:true});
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
  const stats = tradeStatistics(trades);
  const factor = stats.profitFactor === Infinity ? '∞' : stats.profitFactor?.toFixed(2) ?? '—';
  line('交易 ' + trades.length + ' 笔 · 净盈亏 ' + money(stats.net) + ' · 最大回撤 ' + money(stats.drawdown));
  line('胜率 ' + (stats.winRate == null ? '—' : (100 * stats.winRate).toFixed(1) + '%') +
    ' · 盈利因子 ' + factor + ' · 平均 R ' + (stats.meanR?.toFixed(2) ?? '—'));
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
    y -= 6;
  }
  y -= 12;
  ensure(60);
  line('交易明细',14);
  let skipped = 0;
  for (const [index,trade] of trades.entries()) {
    const row = rows[index];
    ensure(58);
    line((index + 1) + '. ' + row.symbol_code + ' · ' + row.direction + ' · ' + money(row.final_net_pnl),14);
    line('开仓 ' + (row.opened_at ?? '—') + '   平仓 ' + (row.closed_at ?? '—'));
    if (row.strategy) line('策略：' + row.strategy);
    if (row.review_notes) line('复盘：' + row.review_notes);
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
