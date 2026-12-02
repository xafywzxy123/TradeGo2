import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import fontUrl from '@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf?url';
import { client, unwrap } from './data.js';
import { imageStage, stages } from './images.js';
import { money, serverInput, tradeSequence, fromCents } from './metrics.js';
import {chronologyStats,chronologyReason,percentText,streakText} from './chronology.js';
import {encodeReportSource,decodeReportSource} from './report-source.js';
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

export async function readPdfSource(file){
  const pdf=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false});
  return decodeReportSource(pdf.getSubject());
}
export async function makePdf({ label, trades, rows, capital = null, strategies = [], tags = [], selectedStages, details, source, progress }) {
  const response = await fetch(fontUrl);
  if (!response.ok) throw new Error('无法加载 PDF 中文字体。');
  const pdf = await PDFDocument.create();
  if(source)pdf.setSubject(encodeReportSource(source));
  pdf.registerFontkit(fontkit);
  // Embed the complete static TrueType font. Some mobile PDF renderers omit
  // glyphs from fontkit-generated CJK subsets even when text extraction works.
  // Keeping original glyph IDs avoids the subset mapping compatibility issue.
  const font = await pdf.embedFont(await response.arrayBuffer(), {subset:false});
  const glyphs = new Set(font.getCharacterSet());
  const clean = value => Array.from(String(value ?? '').replace(/[\r\n\t]/g,' '),c =>
    glyphs.has(c.codePointAt(0)) ? c : '?').join('');
  // White paper, dark searchable text, restrained trade-result colors.
  // Use one complete font throughout, including numbers. No subset or rasterized text.
  const ink=rgb(.10,.15,.23), muted=rgb(.32,.38,.46), border=rgb(.82,.86,.90);
  const panel=rgb(.95,.97,.985), positive=rgb(.06,.40,.27), negative=rgb(.68,.14,.20);
  const accent=rgb(.12,.34,.62);
  const pageWidth=595.28,pageHeight=841.89,left=44,right=551.28,bodyWidth=right-left,bottomMargin=53;
  let page,y,context='';
  const tone=n=>Number(n)>0?positive:Number(n)<0?negative:muted;
  // Fontkit contextual substitutions can emit alternate full-width digit glyphs
  // with a different ToUnicode mapping and PDF advance. Measure and paint the
  // same isolated code points; don't let shaping of a long mixed run change it.
  const advances=new Map();
  function advance(c){
    if(!advances.has(c))advances.set(c,font.widthOfTextAtSize(c,1));
    return advances.get(c);
  }
  const width=(value,size)=>Array.from(clean(value)).reduce((sum,c)=>sum+advance(c)*size,0);
  function text(value,x,baseline,size=10,color=ink){
    let cursor=x;
    for(const c of clean(value)){
      if(c!==' ')page.drawText(c,{x:cursor,y:baseline,font,size,color});
      cursor+=advance(c)*size;
    }
  }
  function rule(x1,x2,baseline,color=border,thickness=.6){
    page.drawLine({start:{x:x1,y:baseline},end:{x:x2,y:baseline},color,thickness});
  }
  function wrap(value,size,maxWidth=bodyWidth){
    maxWidth-=5; // Guard for glyph side bearings and renderer rounding.
    // Preserve contiguous ASCII amounts/identifiers when possible; never stretch text.
    const tokens=clean(value).match(/[!-~]+| +|[^\x20-\x7e]/gu)??[];
    const lines=[];let row='';
    const push=()=>{if(row.trim())lines.push(row.trimEnd());row='';};
    for(const token of tokens){
      if(!row&&token.trim()==='')continue;
      if(width(row+token,size)<=maxWidth){row+=token;continue;}
      if(row)push();
      if(width(token,size)<=maxWidth){row=token.trimStart();continue;}
      for(const c of token){
        if(row&&width(row+c,size)>maxWidth)push();
        row+=c;
      }
    }
    push();return lines.length?lines:[''];
  }
  function newPage(){
    page=pdf.addPage([pageWidth,pageHeight]);y=768;
    page.drawRectangle({x:left,y:795,width:4,height:14,color:accent});
    text('TradeGo 2.0',left+12,797,12,ink);
    text('交易报告  /  USD  /  MT5 UTC+2',right-width('交易报告  /  USD  /  MT5 UTC+2',9),798,9,muted);
    rule(left,right,786);
    if(context){text(context+'（续）',left,y,10,accent);y-=22;}
  }
  function ensure(height){if(y-height<bottomMargin)newPage();}
  function line(value,size=10,color=ink,indent=0){
    const rows=wrap(value,size,bodyWidth-indent);
    for(const row of rows){ensure(size+6);text(row,left+indent,y-size,size,color);y-=size+6;}
  }
  function section(title,firstBody=30){
    context='';ensure(30+firstBody);context=title;
    page.drawRectangle({x:left,y:y-17,width:3,height:17,color:accent});
    text(title,left+10,y-14,14,ink);y-=27;
  }
  function cardGrid(items,columns=3){
    const gap=8,w=(bodyWidth-gap*(columns-1))/columns,h=53;
    for(let i=0;i<items.length;i+=columns){
      ensure(h+8);
      for(let j=0;j<columns&&i+j<items.length;j++){
        const [label,value,color=ink]=items[i+j],x=left+j*(w+gap);
        page.drawRectangle({x,y:y-h,width:w,height:h,color:panel,borderColor:border,borderWidth:.55});
        text(label,x+9,y-16,9,muted);
        // Numeric runs remain unbroken and are reduced only if they exceed their card.
        let size=16;while(size>8&&width(value,size)>w-18)size-=.5;
        text(value,x+9,y-37,size,color);
      }
      y-=h+gap;
    }
  }
  const stats=tradeStatistics(trades);
  const chronological=chronologyStats(trades,{initial:capital?.initial??null,completeCycle:Boolean(capital)});
  const formatFactor=value=>value===Infinity?'∞':value?.toFixed(2)??'—';
  const optionalMoney=value=>value==null?'—':money(value);
  const payoff=value=>value==null?'—':value.toFixed(2)+':1';
  const rate=value=>value==null?'—':(100*value).toFixed(1)+'%';
  const factor=formatFactor(stats.profitFactor);
  newPage();
  line('交易报告 · '+label,23,ink);
  line('生成时间：'+serverInput(new Date().toISOString()).replace('T',' ')+' · UTC+2',9,muted);
  if(source)line('来源指纹：'+source.fingerprint.slice(0,16)+'（完整指纹见 PDF 元数据）',9,muted);
  y-=6;
  section('交易概览',135);
  cardGrid([
    ['净盈亏 (USD)',money(stats.net),tone(stats.net)],
    ['胜率',rate(stats.winRate)],
    ['盈利因子 (PF)',factor],
    ['最大回撤 (USD)',money(stats.drawdown),stats.drawdown>0?negative:muted],
    ['平均 R',stats.meanR?.toFixed(2)??'—'],
    ['单笔期望',optionalMoney(stats.expectancy),tone(stats.expectancy)],
  ]);
  line('交易 '+trades.length+' 笔 · 净盈亏 '+money(stats.net)+' · 最大回撤 '+money(stats.drawdown),10);
  line('均盈 '+optionalMoney(stats.averageWin)+' · 均亏 '+optionalMoney(stats.averageLoss)+' · 盈亏比 '+payoff(stats.payoffRatio),10);
  line('单笔期望 '+optionalMoney(stats.expectancy)+' · 盈 '+stats.wins+' / 亏 '+stats.losses+' / 保本 '+stats.breakeven,10);
  if(capital)line('初始资金 '+money(capital.initial)+' · '+(capital.archived?'结束资金 ':'当前权益 ')+money(capital.ending),10);
  y-=9;
  section('累计交易净盈亏曲线（不含存取款）',168);
  line('按平仓时间排序；缺时间按创建时间排序；同刻按记录顺序。',9,muted);
  const points=[0,...tradeSequence(trades).map(p=>fromCents(p.net))];
  const low=points.reduce((a,b)=>Math.min(a,b),0),high=points.reduce((a,b)=>Math.max(a,b),0);
  const pad=(high-low||1)*.08,min=low-pad,max=high+pad;
  const x0=left+76,x1=right-8,top=y-8,bottom=top-108;
  const X=i=>x0+(x1-x0)*i/Math.max(1,points.length-1),Y=v=>bottom+(v-min)/(max-min)*(top-bottom);
  page.drawRectangle({x:x0,y:bottom,width:x1-x0,height:top-bottom,color:rgb(.98,.985,.99)});
  for(let i=0;i<=4;i++){
    const v=min+(max-min)*i/4,label=money(v);
    rule(x0,x1,Y(v));let size=8;while(size>5&&width(label,size)>68)size-=.5;
    text(label,x0-6-width(label,size),Y(v)-3,size,muted);
  }
  rule(x0,x1,Y(0),muted,.8);
  for(let i=1;i<points.length;i++)page.drawLine({start:{x:X(i-1),y:Y(points[i-1])},end:{x:X(i),y:Y(points[i])},thickness:1.7,color:points[i]<0?negative:positive});
  const ticks=[...new Set([0,Math.floor((points.length-1)/2),points.length-1])];
  for(const i of ticks){
    const label=String(i);
    text(label,X(i)-width(label,8)/2,bottom-13,8,muted);
    page.drawCircle({x:X(i),y:Y(points[i]),size:2.4,color:tone(points[i])});
  }
  y=bottom-19;
  line('交易序号 · 起点为 0 · 最低 '+money(low)+' · 最高 '+money(high)+' · 期末 '+money(stats.net),9,muted);
  y-=7;
  section('交易顺序专项统计（候选口径）',75);
  line('有效 R 样本 '+chronological.rCount+' / '+chronological.count,10);
  line('实际顺序最大回撤 '+optionalMoney(chronological.maxDrawdown)+' · 最大回撤比例 '+percentText(chronological.maxDrawdownRate),10);
  line('最长连盈 '+(chronological.longestWin==null?'—':chronological.longestWin+' 笔')+' · 最长连亏 '+(chronological.longestLoss==null?'—':chronological.longestLoss+' 笔')+' · '+streakText(chronological),10);
  if(chronological.reason)line(chronologyReason(chronological.reason)+'；原最大回撤及累计序列为记录顺序估算。',9,muted);
  else line('按有效平仓时间，保本中断连盈连亏；筛选样本仅代表所选序列。',9,muted);
  line(chronological.percentReason?chronologyReason(chronological.percentReason)+'，不计算比例。':'按周期初始资金＋累计净盈亏的逐笔峰值计算，不含资金流水。',9,muted);
  y-=7;
  const instruments=symbolBreakdown(trades);
  const instrumentDetail=g=>g.count+' 笔 · PF '+formatFactor(g.profitFactor)+' · 盈亏比 '+payoff(g.payoffRatio)+' · 单笔期望 '+optionalMoney(g.expectancy);
  section('品种独立统计',instruments.length?28+wrap(instrumentDetail(instruments[0]),9,bodyWidth-16).length*14:25);
  for(const g of instruments){
    const detail=instrumentDetail(g);
    const detailRows=wrap(detail,9,bodyWidth-16),height=23+detailRows.length*14;
    ensure(height+5);
    page.drawRectangle({x:left,y:y-height,width:bodyWidth,height,color:panel});
    text(g.symbol,left+8,y-12,10,ink);
    const val=money(g.net);
    text(val,right-8-width(val,10),y-12,10,tone(g.net));
    detailRows.forEach((row,i)=>text(row,left+8,y-26-i*14,9,muted));
    y-=height+5;
  }
  y-=9;
  section('策略独立统计',45);
  line('多策略交易计入各关联策略；整体总计只计一次，各组数据不可相加。',9,muted);
  const groups=strategyBreakdown(trades,strategies);
  if(!groups.length)line('暂无策略统计。',10);
  for(const group of groups){
    ensure(64);
    line(group.name+(group.inactive?'（已停用）':''),12,accent);
    line('交易 '+group.count+' 笔 · 净盈亏 '+money(group.net)+' · 胜率 '+(group.winRate==null?'—':(100*group.winRate).toFixed(2)+'%'),10);
    line('PF '+formatFactor(group.profitFactor)+' · 平均 R '+(group.meanR?.toFixed(2)??'—')+' · 最大回撤 '+money(group.drawdown),10);
    line('盈亏比 '+payoff(group.payoffRatio)+' · 单笔期望 '+optionalMoney(group.expectancy),10);
    rule(left,right,y);y-=8;
  }
  y-=8;
  section('交易复盘分析',48);
  const review=reviewBreakdown(trades,tags);
  const counts=rows=>rows.length?rows.map(r=>r.label+' '+r.count+' 笔').join(' · '):'暂无记录';
  line('复盘状态：'+counts(review.statuses));
  line('开仓前情绪：'+counts(review.before));
  line('平仓后情绪：'+counts(review.after));
  for(const d of review.discipline)line(d.label+'：是 '+d.yes+' · 否 '+d.no+' · 未记录 '+d.unknown,10);
  ensure(40);
  line('错误标签排行（同一交易可有多个标签）',12,accent);
  for(const r of review.tags)line(r.label+' '+r.count+' 笔',10);
  if(!review.tags.length)line('暂无错误标签',10);
  y-=9;
  section('交易明细',105);
  let skipped=0;
  for(const [index,trade] of trades.entries()){
    const row=rows[index];
    context='交易明细';
    ensure(105);
    page.drawRectangle({x:left,y:y-26,width:bodyWidth,height:26,color:panel,borderColor:border,borderWidth:.5});
    const name=(index+1)+'. '+row.symbol_code+' · '+row.direction;
    const amount=money(row.final_net_pnl);
    text(name,left+9,y-17,12,ink);
    text(amount,right-9-width(amount,12),y-17,12,tone(row.final_net_pnl));
    y-=33;context='交易明细 · '+(index+1)+'. '+row.symbol_code;
    line('开仓 '+(row.opened_at??'—')+'   平仓 '+(row.closed_at??'—'));
    line('开仓价 '+(row.open_price??'—')+' · 平仓价 '+(row.close_price??'—')+' · 仓位 '+(row.quantity??'—')+' '+(row.quantity_unit??''));
    line('初始风险 '+optionalMoney(row.initial_risk_amount)+' · R '+(row.r_multiple==null?'—':Number(row.r_multiple).toFixed(2))+' · 初始止损 '+(row.initial_stop_price??'—'));
    line('最终止损 '+(row.final_stop_price??'—'));
    const captured=details?.[trade.id];
    if(!captured)throw Error('缺少本次报告附件快照。');
    const history=stopTimeline(captured.stops,trade.initial_stop_price);
    if(history.length){
      ensure(32);line('移动止损历史',11,accent);
      for(const h of history)line(serverInput(h.moved_at).replace('T',' ')+' · '+(h.previous??'未记录')+' → '+h.stop_price+(h.note?' · '+h.note:''),10,ink,8);
    }
    if(row.strategy)line('策略：'+row.strategy);
    if(trade.review_status)line('复盘状态：'+reviewStatusLabel(trade.review_status));
    for(const [key,label] of reviewTextFields)if(trade[key])line(label+'：'+trade[key]);
    for(const [key,label] of disciplineFields)if(typeof trade[key]==='boolean')line(label+'：'+(trade[key]?'是':'否'),10);
    if(row.mistake_tag_names?.length)line('错误标签：'+row.mistake_tag_names.join('、'));
    if(selectedStages.length){
      progress?.(index+1,trades.length);
      const images=captured.images;
      for(const image of images.filter(item=>selectedStages.includes(imageStage(item)))){
        try{
          const blob=unwrap(await client.storage.from('trade-images').download(image.storage_path));
          const picture=await pdf.embedJpg(await toJpeg(blob));
          const scaled=picture.scale(Math.min(bodyWidth/picture.width,320/picture.height,1));
          const caption=stages[imageStage(image)]+' · '+(image.file_name??'交易截图');
          const captionHeight=wrap(caption,9).length*15;
          ensure(scaled.height+captionHeight+10);
          line(caption,9,muted);
          // Recheck after caption pagination, including unusually long filenames.
          ensure(scaled.height+10);
          page.drawImage(picture,{x:left+(bodyWidth-scaled.width)/2,y:y-scaled.height,width:scaled.width,height:scaled.height});
          y-=scaled.height+10;
        }catch{skipped++;}
      }
    }
    rule(left,right,y);y-=9;
  }
  if(skipped)line('无法读取的截图：'+skipped+' 张',10,negative);
  // Final page count is known only after all trade detail and image pages exist.
  const pages=pdf.getPages();
  pages.forEach((p,i)=>{
    page=p;rule(left,right,43);
    text('TradeGo 2.0 · 私有交易报告',left,29,9,muted);
    const label=(i+1)+' / '+pages.length;
    text(label,right-width(label,9),29,9,muted);
  });
  return { file:new Blob([await pdf.save()],{type:'application/pdf'}), skipped };
}
