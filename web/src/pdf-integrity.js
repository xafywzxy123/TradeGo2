// A manifest of the chosen attachment metadata, not a user-visible export format.
export function buildImageManifest(trades,details,selectedStages,stageOf){
 const ids=new Set(),paths=new Set(),byTrade=new Map();
 let total=0;
 for(const trade of trades){
  if(!details?.[trade.id]||!Array.isArray(details[trade.id].images))throw Error('报告缺少截图清单。');
  const items=[];
  for(const image of details[trade.id].images){
   const stage=stageOf(image);
   if(!selectedStages.includes(stage))continue;
   if(typeof image.id!=='string'||!image.id||typeof image.storage_path!=='string'||!image.storage_path||image.trade_id!==trade.id||ids.has(image.id)||paths.has(image.storage_path))throw Error('报告截图清单存在重复或归属异常。');
   ids.add(image.id);paths.add(image.storage_path);
   items.push({image,stage,number:++total});
  }
  byTrade.set(trade.id,items);
 }
 return {total,byTrade};
}
export function verifyImageSize(blob,metadata){
 // Older records can lack size metadata. A non-null value must match actual
 // downloaded bytes; length comparison is not a cryptographic content check.
 if(!blob||!Number.isSafeInteger(blob.size)||blob.size<=0)throw Error('截图文件为空。');
 if(metadata.size_bytes!=null&&(!Number.isSafeInteger(Number(metadata.size_bytes))||Number(metadata.size_bytes)!==blob.size))throw Error('截图文件大小与记录不一致。');
}
export function imageCompletion(expected,embedded,skipped){
 if(![expected,embedded,skipped].every(n=>Number.isSafeInteger(n)&&n>=0)||embedded+skipped!==expected)throw Error('PDF截图数量校验失败。');
 return {expected,embedded,skipped,complete:skipped===0};
}
