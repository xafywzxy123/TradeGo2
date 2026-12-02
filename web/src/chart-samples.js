// Rendering-only sampling of the miniature equity SVG. Keep endpoints and each
// chronological bucket's extrema; never feed sampled points into calculations.
export function sparkSamples(values,buckets=128){
 if(!Array.isArray(values)||!values.length||!Number.isSafeInteger(buckets)||buckets<1)throw Error('无效资金走势');
 let min=Infinity,max=-Infinity;
 for(const value of values){if(!Number.isFinite(value))throw Error('资金走势数值异常');min=Math.min(min,value);max=Math.max(max,value);}
 const point=index=>({index,value:values[index]});
 if(values.length<=2*buckets+2)return {min,max,samples:values.map((_,i)=>point(i))};
 const result=[point(0)],interior=values.length-2;
 for(let i=0;i<buckets;i++){
  const start=1+Math.floor(i*interior/buckets),end=1+Math.floor((i+1)*interior/buckets);
  let low=start,high=start;
  for(let j=start+1;j<end;j++){if(values[j]<values[low])low=j;if(values[j]>values[high])high=j;}
  for(const index of [...new Set([low,high])].sort((a,b)=>a-b))result.push(point(index));
 }
 result.push(point(values.length-1));
 return {min,max,samples:result};
}
