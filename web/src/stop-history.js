import { serverTime } from './metrics.js';
export function stopTimeline(rows, initial) {
  let previous=initial ?? null;
  return [...rows].sort((a,b)=>Date.parse(a.moved_at)-Date.parse(b.moved_at) || Date.parse(a.created_at??a.moved_at)-Date.parse(b.created_at??b.moved_at) || String(a.id).localeCompare(String(b.id))).map(row=>{
    const entry={...row,previous};
    previous=row.stop_price;
    return entry;
  });
}
export function stopPayload(price,time,note) {
  if(!String(price).trim() || !Number.isFinite(Number(price)) || Number(price)<=0) throw new Error('请输入大于零的有效止损价格。');
  if(!time) throw new Error('请选择移动时间。');
  const moved_at=serverTime(time);
  const text=String(note??'').trim();
  if(text.length>500) throw new Error('移动原因不能超过500字。');
  return {stop_price:String(price),moved_at,note:text||null};
}
