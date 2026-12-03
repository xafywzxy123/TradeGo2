// Optional review values are never inferred from profit or loss.
export const disciplineFields = [
  ['followed_plan','遵守交易计划'], ['violated_discipline','违反交易纪律'],
  ['early_exit','提前平仓'], ['impulsive','冲动交易'], ['chased','追单'],
  ['broke_stop_rule','违反止损规则'], ['emotion_affected','受情绪影响'],
];
export const journalNoteFields = [
  ['entry_reason','入场原因',5000], ['review_notes','复盘反思',10000],
];
export const reviewTextFields = [
  ['timeframe','分析周期',20], ['trade_plan','交易计划',5000],
  journalNoteFields[0], ['exit_reason','出场原因',5000],
  ['emotion_before','开仓前情绪',50], ['emotion_after','平仓后情绪',50],
  journalNoteFields[1],
];
export const reviewStatusLabel = value => ({pending:'待复盘',reviewed:'已复盘'})[value] ?? '未设置';
export function reviewPayload(form) {
  const result = {};
  for (const [key] of reviewTextFields) {
    const value = form.get(key);
    if (value !== null) result[key] = String(value).trim() || null;
  }
  for (const [key] of disciplineFields) {
    const value = form.get(key);
    if (value !== null) {
      if (!['','true','false'].includes(value)) throw new Error('复盘选项无效');
      result[key] = value === '' ? null : value === 'true';
    }
  }
  const status = form.get('review_status');
  if (status !== null) {
    if (!['','pending','reviewed'].includes(status)) throw new Error('复盘状态无效');
    result.review_status = status || null;
  }
  return result;
}
export function reviewBreakdown(trades, tags = []) {
  const rows = trades.filter(t=>!t.deleted_at);
  const countValues = key => {
    const counts = new Map();
    for(const t of rows) {
      const v = String(t[key] ?? '').trim() || '未记录';
      counts.set(v,(counts.get(v) ?? 0)+1);
    }
    return [...counts].map(([label,count])=>({label,count})).sort((a,b)=>b.count-a.count || a.label.localeCompare(b.label,'zh-CN'));
  };
  const tagNames = new Map(tags.map(t=>[t.id,t.name]));
  const counts = new Map();
  for(const t of rows) for(const tag of new Set(t.mistake_tag_ids ?? [])) counts.set(tag,(counts.get(tag)??0)+1);
  return {
    statuses: ['pending','reviewed',null].map(value=>({label:reviewStatusLabel(value),count:rows.filter(t=>(t.review_status??null)===value).length})),
    discipline: disciplineFields.map(([key,label])=>({key,label,yes:rows.filter(t=>t[key]===true).length,no:rows.filter(t=>t[key]===false).length,unknown:rows.filter(t=>t[key]!==true&&t[key]!==false).length})),
    before:countValues('emotion_before'), after:countValues('emotion_after'),
    tags:[...counts].map(([id,count])=>({id,label:tagNames.get(id)??'未知标签',count})).sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label,'zh-CN')),
  };
}
