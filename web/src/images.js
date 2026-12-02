import {client,list,unwrap} from './data.js';
import {stages,uploadQueuedImageWithClient} from './queued-image-upload.js';
export {stages,validateImage} from './queued-image-upload.js';
const bucket=client.storage.from('trade-images');
export function imageStage(image){
 const parts=image.storage_path.split('/');
 return parts.length===4&&parts[1]===image.trade_id&&Object.hasOwn(stages,parts[2])?parts[2]:'other';
}
export function readImages(tradeId){
 return list('trade_images',q=>q.eq('trade_id',tradeId).order('created_at',{ascending:false}).order('id'));
}
export async function signImages(images){
 if(!images.length)return new Map();
 const rows=unwrap(await bucket.createSignedUrls(images.map(image=>image.storage_path),300));
 return new Map(rows.filter(row=>row.signedUrl).map(row=>[row.path,row.signedUrl]));
}
export const uploadQueuedImage=(userId,tradeId,item)=>uploadQueuedImageWithClient(client,userId,tradeId,item);
