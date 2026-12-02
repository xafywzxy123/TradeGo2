// Shared REST pagination implementation; use stable explicit ordering at call sites.
// Read consistency across pages is verified by readStableWorkspace, not by pagination.
export const PAGE_SIZE=250;
export async function readAllPages(loadPage){
 const rows=[];
 for(let offset=0;;offset+=PAGE_SIZE){
  const page=await loadPage(offset,offset+PAGE_SIZE-1);
  if(!Array.isArray(page)||page.length>PAGE_SIZE)throw Error('云端分页响应异常，未读取完整记录。');
  rows.push(...page);
  if(page.length<PAGE_SIZE)return rows;
 }
}
