// The production implementation is also exercised by actual isolated Auth/Storage CI.
export const stages={entry:'入场',position:'持仓',exit:'出场',other:'其他'};
const formats = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unwrap=({data,error})=>{if(error)throw error;return data;};
export function validateImage(file) {
  if (!Object.hasOwn(formats, file.type)) throw new Error('仅支持 JPG、PNG 或 WebP 图片。');
  if (!file.size || file.size > 5 * 1024 * 1024) throw new Error('每张截图必须大于 0 且不超过 5 MiB。');
}


// Stable object path and metadata UUID for a user-submitted attachment task.
// Never overwrite an existing object or remove it on an ambiguous response.
async function equalImageBytes(a,b){
 if(a.size!==b.size)return false;
 const [x,y]=await Promise.all([a.arrayBuffer(),b.arrayBuffer()]);
 const aa=new Uint8Array(x),bb=new Uint8Array(y);return aa.every((v,i)=>v===bb[i]);
}
export async function uploadQueuedImageWithClient(client,userId,tradeId,item){
 const bucket=client.storage.from('trade-images');
 const {id,stage,file}=item;validateImage(file);
 if(!Object.hasOwn(stages,stage)||!uuid.test(id)||!uuid.test(tradeId)||!uuid.test(userId))throw Error('截图任务格式不合法。');
 const path=[userId,tradeId,stage,id+'.'+formats[file.type]].join('/');
 const metadata={id,trade_id:tradeId,storage_path:path,file_name:[...file.name].slice(0,200).join(''),size_bytes:file.size};
 const find=()=>client.from('trade_images').select('id,trade_id,storage_path,file_name,size_bytes').eq('storage_path',path).maybeSingle();
 const matches=row=>row&&Object.entries(metadata).every(([k,v])=>row[k]===v);
 const verifyObject=async()=>{
  const stored=unwrap(await bucket.download(path));
  if(!await equalImageBytes(stored,file))throw Error('服务器截图与本地任务内容不同，未覆盖原文件。');
 };
 const existing=unwrap(await find());
 if(existing){
  if(!matches(existing))throw Error('截图任务与已有记录冲突。');
  await verifyObject();return;
 }
 const uploaded=await bucket.upload(path,file,{contentType:file.type,upsert:false});
 // Confirm stored bytes even when Storage reports success; lost-response or
 // duplicate-object errors are recoverable only with identical file content.
 try{await verifyObject();}catch(error){throw uploaded.error??error;}
 const linked=await client.from('trade_images').insert(metadata);
 if(linked.error){
  const row=unwrap(await find());if(!matches(row))throw linked.error;
 }
 const confirmed=unwrap(await find());
 if(!matches(confirmed))throw Error('截图关联未得到服务器确认，任务已保留。');
}
