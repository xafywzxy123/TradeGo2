import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const manifest = JSON.parse(await readFile('dist/manifest.webmanifest', 'utf8'));
assert.equal(manifest.start_url, './');
assert.equal(manifest.scope, './');
assert.equal(manifest.display, 'standalone');
for (const icon of manifest.icons) {
  const bytes = await readFile('dist/' + icon.src.slice(2));
  const [width, height] = icon.sizes.split('x').map(Number);
  assert.equal(bytes.readUInt32BE(16), width);
  assert.equal(bytes.readUInt32BE(20), height);
}
const source = await readFile('dist/sw.js', 'utf8');
const files = JSON.parse(source.match(/^const files = (.*);$/m)[1]);
assert(files.includes('./index.html'));
assert(files.includes('./manifest.webmanifest'));
assert(files.every(file => /^\.\/(?:index\.html|manifest\.webmanifest|icons\/|assets\/)/.test(file)));
await Promise.all(files.map(file => readFile('dist/' + file.slice(2))));
const assets=await readdir('dist/assets',{recursive:true,withFileTypes:true});
for(const entry of assets.filter(e=>e.isFile())){
  const relative='./'+entry.parentPath.replace(/^dist\//,'')+'/'+entry.name;
  assert(files.includes(relative),'Uncached build asset: '+relative);
}
assert(files.some(file=>/\/pdf-report-.*\.js$/.test(file)),'PDF chunk missing from cache');
assert(files.some(file=>/\.ttf$/.test(file)),'PDF font missing from cache');
if(process.env.GITHUB_ACTIONS==='true'){
  assert.match(process.env.GITHUB_SHA,/^[0-9a-f]{40}$/);
  const bundles=await Promise.all(files.filter(f=>f.endsWith('.js')).map(f=>readFile('dist/'+f.slice(2),'utf8')));
  assert(bundles.some(code=>code.includes(process.env.GITHUB_SHA)),'CI source revision missing from cached build');
}
console.log('PASS: PWA manifest, icon dimensions, offline cache assets and CI source revision');
