import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../web/package.json',import.meta.url));
const { createClient } = require('@supabase/supabase-js');

const { TRADEGO_URL: url, TRADEGO_KEY: key, TRADEGO_FIXTURES: raw } = process.env;
assert(url && key && raw, 'Provide project URL, publishable key and two disposable test accounts');
assert(new URL(url).origin==='https://bdzujkqrlfaafpqapwbo.supabase.co' ||
  (process.env.TRADEGO_ISOLATED_REPLAY==='1' && new URL(url).origin==='http://127.0.0.1:54321'),
  'Refuse unexpected project');
const fixtures = JSON.parse(raw);
assert.equal(fixtures.length, 2);
assert(fixtures.every(f => /^tg-[0-9a-f]{20}@example\.invalid$/.test(f.email) && f.id && f.password));
assert.notEqual(fixtures[0].id,fixtures[1].id);
const clients = Array.from({length: 3}, () => createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
}));
const [owner, other, anon] = clients;
const bucket = (client) => client.storage.from('trade-images');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cX2sAAAAASUVORK5CYII=', 'base64');
const paths = [];

function ok(result, label) {
    if (result.error) throw new Error(label + ': ' + result.error.message);
    return result.data;
}

async function clean() {
    const failures = [];
    for (const [client, path] of paths) {
        const result = await bucket(client).remove([path]);
        if (result.error) failures.push(result.error.message);
    }
    for (const client of [owner, other]) {
        const result = await client.auth.signOut({scope:'local'});
        if (result.error && result.error.name !== 'AuthSessionMissingError') failures.push(result.error.message);
    }
    assert.deepEqual(failures, [], 'Fixture cleanup failed');
}

try {
    for (const [index, fixture] of fixtures.entries()) {
        const signedIn = ok(await clients[index].auth.signInWithPassword({email:fixture.email,password:fixture.password}), 'Password login');
        assert.equal(signedIn.user.id, fixture.id);
        const tags = ok(await clients[index].from('mistake_tags').select('id,is_preset'), 'Preset tags');
        assert.equal(tags.length, 20);
        assert(tags.every(tag => tag.is_preset));
    }
    console.log('PASS: two password logins and preset tags');
    const suffix = 'api-check-' + randomUUID();
    const path = fixtures[0].id + '/' + suffix + '.png';
    const forbidden = fixtures[1].id + '/' + suffix + '.png';
    paths.push([owner,path],[other,forbidden]);
    ok(await bucket(owner).upload(path,png,{contentType:'image/png'}),'Owner upload');
    assert((await bucket(owner).upload(forbidden,png,{contentType:'image/png'})).error, 'Cross-account upload unexpectedly worked');
    assert((await bucket(other).download(path)).error, 'Cross-account download unexpectedly worked');
    assert((await bucket(anon).download(path)).error, 'Anonymous download unexpectedly worked');
    assert((await bucket(other).createSignedUrl(path,30)).error, 'Cross-account signing unexpectedly worked');
    await bucket(other).remove([path]);
    const downloaded = ok(await bucket(owner).download(path),'Owner download after cross-account removal attempt');
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),png);
    const signed = ok(await bucket(owner).createSignedUrl(path,30),'Create signed download URL');
    const response = await fetch(signed.signedUrl);
    assert(response.ok,'Signed download failed');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);
    const badType = fixtures[0].id + '/' + suffix + '.txt';
    const oversized = fixtures[0].id + '/' + suffix + '-large.png';
    paths.push([owner,badType],[owner,oversized]);
    const typeError = (await bucket(owner).upload(badType,Buffer.from('test'),{contentType:'text/plain'})).error;
    assert.match(typeError?.message ?? '', /mime|content.type|not supported/i);
    const sizeError = (await bucket(owner).upload(oversized,Buffer.alloc(5242881),{contentType:'image/png'})).error;
    assert.match(sizeError?.message ?? '', /size|too large|exceed/i);
    ok(await bucket(owner).remove([path]),'Owner deletion');
    assert((await bucket(owner).download(path)).error,'Object remained after owner deletion');
    console.log('PASS: upload, isolation, download, signed URL, bucket limits and deletion');
} finally {
    await clean();
}
