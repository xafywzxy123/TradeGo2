import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

// Run from a trusted server/test workstation only. Never put the admin key in the web app or logs.
const require = createRequire(new URL('../../web/package.json', import.meta.url));
const { createClient } = require('@supabase/supabase-js');
const { PDFDocument } = require('pdf-lib');
const { TRADEGO_URL: url, TRADEGO_KEY: key, TRADEGO_FIXTURES: raw, TRADEGO_TEST_ADMIN_KEY: adminKey } = process.env;
assert(url && key && raw && adminKey, 'Provide new-project URL, publishable key, two disposable fixture accounts and server-only cleanup key');
assert(new URL(url).origin==='https://bdzujkqrlfaafpqapwbo.supabase.co' ||
  (process.env.TRADEGO_ISOLATED_REPLAY==='1' && new URL(url).origin==='http://127.0.0.1:54321'),
  'Refuse unexpected project');
const fixtures = JSON.parse(raw);
assert.equal(fixtures.length, 2);
assert(fixtures.every(f => /^tg-[0-9a-f]{20}@example\.invalid$/.test(f.email) && f.id && f.password));
assert.notEqual(fixtures[0].id, fixtures[1].id);
const makeClient = credential => createClient(url, credential, { auth: { autoRefreshToken:false, persistSession:false, detectSessionInUrl:false } });
const owner = makeClient(key), other = makeClient(key), anon = makeClient(key), admin = makeClient(adminKey);
const bucket = c => c.storage.from('trade-reports');
const suffix = randomUUID();
const path = fixtures[0].id + '/' + suffix + '/report.pdf';
const foreignPath = fixtures[1].id + '/' + suffix + '/report.pdf';
const cleanupPaths = [path, foreignPath];
function ok(r, label) { if(r.error) throw new Error(label + ': ' + r.error.message); return r.data; }
async function pdf(label) {
  const doc = await PDFDocument.create();
  doc.addPage().drawText(label);
  return Buffer.from(await doc.save());
}
async function assertBytes(client, expected) {
  const blob = ok(await bucket(client).download(path), 'download');
  const bytes = Buffer.from(await blob.arrayBuffer());
  assert.deepEqual(bytes, expected, 'downloaded bytes mismatch');
  assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
}
let cleanupNeeded = false;
try {
  for (const [i, c] of [owner,other].entries()) {
    const f = fixtures[i];
    const data = ok(await c.auth.signInWithPassword({email:f.email,password:f.password}), 'fixture login');
    assert.equal(data.user.id,f.id);
  }
  const first = await pdf('TradeGo PDF fixture revision 1');
  const second = await pdf('TradeGo PDF fixture revision 2');
  const options = {contentType:'application/pdf',upsert:true,cacheControl:'0'};
  cleanupNeeded = true;
  ok(await bucket(owner).upload(path,first,options),'initial PDF upload');
  await assertBytes(owner,first);
  assert((await bucket(other).download(path)).error,'cross-user download accepted');
  assert((await bucket(anon).download(path)).error,'anonymous download accepted');
  assert((await bucket(other).createSignedUrl(path,30)).error,'cross-user signing accepted');
  assert((await bucket(owner).upload(foreignPath,first,options)).error,'cross-user insert accepted');
  assert((await bucket(other).upload(path,second,options)).error,'cross-user overwrite accepted');
  await assertBytes(owner,first);
  ok(await bucket(owner).upload(path,second,options),'owner PDF overwrite');
  await assertBytes(owner,second);
  const rows = ok(await bucket(owner).list(fixtures[0].id+'/'+suffix),'list fixture directory');
  assert.deepEqual(rows.map(r=>r.name),['report.pdf'],'expected one latest report');
  console.log('PASS: live PDF upload, exact-byte overwrite, download, one object, cross-user and anonymous isolation');
} finally {
  const failures=[];
  if(cleanupNeeded) {
    const result=await bucket(admin).remove(cleanupPaths);
    if(result.error) failures.push('fixture cleanup: '+result.error.message);
    else for(const id of fixtures.map(f=>f.id)){
      const result=await bucket(admin).list(id+'/'+suffix);
      if(result.error||result.data.length) failures.push('fixture cleanup verification failed');
    }
  }
  for(const c of [owner,other]){
    const result=await c.auth.signOut({scope:'local'});
    if(result.error && result.error.name!=='AuthSessionMissingError') failures.push('fixture sign-out failed');
  }
  assert.deepEqual(failures,[],'fixture cleanup failed');
}
