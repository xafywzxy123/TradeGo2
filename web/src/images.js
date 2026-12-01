import { client, list, unwrap } from './data.js';

export const stages = {
  entry: '入场', position: '持仓', exit: '出场', other: '其他',
};
const formats = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const bucket = client.storage.from('trade-images');

export function imageStage(image) {
  const parts = image.storage_path.split('/');
  return parts.length === 4 && parts[1] === image.trade_id && Object.hasOwn(stages, parts[2])
    ? parts[2] : 'other';
}

export function readImages(tradeId) {
  return list('trade_images', query => query.eq('trade_id', tradeId)
    .order('created_at', { ascending: false }).order('id'));
}

export async function signImages(images) {
  if (!images.length) return new Map();
  const rows = unwrap(await bucket.createSignedUrls(images.map(image => image.storage_path), 300));
  return new Map(rows.filter(row => row.signedUrl).map(row => [row.path, row.signedUrl]));
}

export function validateImage(file) {
  if (!Object.hasOwn(formats, file.type)) throw new Error('仅支持 JPG、PNG 或 WebP 图片。');
  if (!file.size || file.size > 5 * 1024 * 1024) throw new Error('每张截图必须大于 0 且不超过 5 MiB。');
}

export async function uploadImage(userId, tradeId, stage, file) {
  validateImage(file);
  if (!Object.hasOwn(stages, stage)) throw new Error('请选择截图分类。');
  const path = [userId, tradeId, stage, crypto.randomUUID() + '.' + formats[file.type]].join('/');
  unwrap(await bucket.upload(path, file, { contentType: file.type, upsert: false }));
  const { error } = await client.from('trade_images').insert({
    trade_id: tradeId, storage_path: path, file_name: [...file.name].slice(0, 200).join(''), size_bytes: file.size,
  });
  if (!error) return;

  // Resolve ambiguous writes before deleting a file that may already be linked.
  const linked = await client.from('trade_images').select('id').eq('storage_path', path).maybeSingle();
  if (linked.data) return;
  if (linked.error || !error.code) throw new Error('无法确认这张截图是否已关联。请刷新后查看。');
  const cleanup = await bucket.remove([path]);
  if (cleanup.error) throw new Error('截图关联失败，且未能清理上传文件。');
  throw error;
}
