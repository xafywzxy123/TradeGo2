import test from 'node:test';
import assert from 'node:assert/strict';
import { offlineStore, syncQueuedTrades } from '../src/offline.js';

function memoryStorage() {
  const entries = {};
  Object.defineProperties(entries, {
    getItem: { value: key => entries[key] ?? null },
    setItem: { value: (key, value) => { entries[key] = value; } },
    removeItem: { value: key => { delete entries[key]; } },
  });
  return entries;
}

const entry = id => ({ id, queuedAt: '2026-12-01T15:00:00Z', payload: { symbol_code:'XAUUSD', final_net_pnl:'25.00' } });

test('queue persists independently per account and snapshot excludes trading history', () => {
  const storage = memoryStorage();
  const first = offlineStore(storage, 'owner');
  first.saveSnapshot({ account:{id:'a'}, cycles:[], strategies:[], trades:[{id:'sensitive'}] });
  first.put(entry('id-1'));
  const reopened = offlineStore(storage, 'owner');
  assert.deepEqual(reopened.list(), [entry('id-1')]);
  assert.deepEqual(reopened.snapshot(), {account:{id:'a'},cycles:[],strategies:[]});
  assert.deepEqual(offlineStore(storage, 'other').list(), []);
  assert.equal(offlineStore(storage, 'other').snapshot(), null);
  first.clearSnapshot();
  assert.deepEqual(reopened.list(), [entry('id-1')]);
});

test('unconfirmed rows survive interruption and preserve their UUID on retry', async () => {
  const store = offlineStore(memoryStorage(), 'owner');
  store.put(entry('id-1'));
  store.put(entry('id-2'));
  const server = new Set();
  const failures = await syncQueuedTrades(store, async row => {
    server.add(row.id);
    if (row.id === 'id-1') throw new Error('lost response');
  });
  assert.equal(failures.get('id-1'), 'lost response');
  assert.deepEqual(store.list(), [entry('id-1')]);
  assert.deepEqual(await syncQueuedTrades(store, async row => { server.add(row.id); }), new Map());
  assert.equal(server.size, 2);
  assert.deepEqual(store.list(), []);
});
