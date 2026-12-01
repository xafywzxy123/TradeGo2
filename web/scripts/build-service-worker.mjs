import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const html = await readFile('dist/index.html', 'utf8');
const source = await readFile('scripts/service-worker.js', 'utf8');
const assets = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map(match => match[1]);
if (!assets.length) throw new Error('No entry assets found in the production HTML.');
const files = ['./index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', ...assets];
const hash = createHash('sha256').update(source);
for (const file of files) hash.update(await readFile('dist/' + file.slice(2)));
const revision = hash.digest('hex').slice(0, 16);
await writeFile('dist/sw.js', source
  .replace('__REVISION__', revision)
  .replace('__ASSETS__', JSON.stringify(files)));
