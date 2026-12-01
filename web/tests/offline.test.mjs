import test from 'node:test';
import assert from 'node:assert/strict';
import { offlineStore, syncQueuedTrades, normalizeQueuedTrade } from '../src/offline.js';
import { strategyIdsOf, strategyBreakdown } from '../src/analytics.js';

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

const stratA = '00000000-0000-4000-8000-000000000001';
const stratB = '00000000-0000-4000-8000-000000000002';

test('legacy queue maps a single strategy without mutating the persisted entry', () => {
  const old = entry('old');
  old.payload.strategy_id = stratA;
  const normalized = normalizeQueuedTrade(old);
  assert.deepEqual(normalized.strategyIds, [stratA]);
  assert.equal(normalized.id, old.id);
  assert.equal(Object.hasOwn(normalized.payload, 'strategy_id'), false);
  assert.equal(old.payload.strategy_id, stratA);
  assert.deepEqual(normalizeQueuedTrade(entry('none')).strategyIds, []);
});

test('modern array is authoritative even when empty, and supports multiple strategies', () => {
  const old = entry('new');
  old.payload.strategy_id = stratA;
  assert.deepEqual(normalizeQueuedTrade({...old, strategyIds: []}).strategyIds, []);
  assert.deepEqual(normalizeQueuedTrade({...old, strategyIds: [stratA, stratB]}).strategyIds, [stratA, stratB]);
  assert.throws(() => normalizeQueuedTrade({...old, strategyIds: [stratA, stratA]}));
  assert.throws(() => normalizeQueuedTrade({...old, strategyIds: null}));
});

test('malformed legacy strategy is retained when normalization fails', async () => {
  const store = offlineStore(memoryStorage(), 'owner');
  const old = entry('invalid');
  old.payload.strategy_id = 'not-a-uuid';
  store.put(old);
  const failures = await syncQueuedTrades(store, async row => { normalizeQueuedTrade(row); });
  assert.equal(failures.size, 1);
  assert.deepEqual(store.list(), [old]);
});

test('strategy analytics uses links exclusively and counts shared trades once per strategy', () => {
  assert.deepEqual(strategyIdsOf({strategy_id: stratA}), []);
  assert.deepEqual(strategyIdsOf({strategy_id: stratA, strategy_ids: []}), []);
  assert.deepEqual(strategyIdsOf({strategy_ids: [stratA, stratB, stratA]}), [stratA, stratB]);
  const trade = {id:'t', final_net_pnl:25, closed_at:'2026-12-01T00:00:00Z', created_at:'2026-12-01T00:00:00Z', strategy_ids:[stratA,stratB]};
  const groups = strategyBreakdown([trade, {...trade,id:'removed',deleted_at:'2026-12-01T01:00:00Z'}],
    [{id:stratA,name:'A'},{id:stratB,name:'B',is_active:false}]);
  assert.equal(groups.length, 2);
  assert.ok(groups.every(g => g.count === 1 && g.net === 25));
  assert.equal(groups.find(g => g.id === stratB).inactive, true);
});
