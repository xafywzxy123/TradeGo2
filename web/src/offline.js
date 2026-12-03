// A completed trade gets its final UUID before the first network request.
export function offlineStore(storage, userId) {
  const prefix = 'tradego2:offline:' + userId + ':';
  const tradePrefix = prefix + 'trade:';
  const deferredPrefix=prefix+'deferred:';
  const read = key => JSON.parse(storage.getItem(key) ?? 'null');
  const snapshotKeys = [prefix + 'workspace', prefix + 'workspace:live'];
  const journalKey = prefix + 'journal';
  const snapshotKey = mode => snapshotKeys[mode === 'live' ? 1 : 0];
  return {
    snapshot: mode => read(snapshotKey(mode)),
    lastJournal: () => {
      try {
        return storage.getItem(journalKey)==='live'&&storage.getItem(snapshotKey('live'))!==null?'live':'backtest';
      } catch {
        return 'backtest';
      }
    },
    rememberJournal: mode => storage.setItem(journalKey, mode),
    saveSnapshot: workspace => {
      const { account, cycles, trades } = workspace;
      const activeIds = new Set(cycles.filter(cycle => cycle.status === 'active' && cycle.backtest_trade_target).map(cycle => cycle.id));
      const counts = Object.fromEntries([...activeIds].map(id => [id, 0]));
      for (const trade of trades ?? []) if (!trade.deleted_at && activeIds.has(trade.cycle_id)) counts[trade.cycle_id]++;
      storage.setItem(snapshotKey(account.journal_mode), JSON.stringify({ account, cycles, counts }));
    },
    clearSnapshot: () => {
      snapshotKeys.forEach(key => storage.removeItem(key));
      storage.removeItem(journalKey);
    },
    // Only this account's regenerable, server-confirmed metadata snapshot.
    // Never touch auth, queues, other accounts, service workers or image data.
    clearSyncedSnapshot: () => {
      if(Object.keys(storage).some(key=>key.startsWith(tradePrefix)))throw new Error('存在待同步交易，请同步成功后再清理。');
      const existed=snapshotKeys.some(key=>storage.getItem(key)!==null);
      snapshotKeys.forEach(key=>storage.removeItem(key));
      storage.removeItem(journalKey);
      return existed;
    },
    list: () => Object.keys(storage).filter(key => key.startsWith(tradePrefix))
      .map(read).filter(Boolean).sort((a, b) => a.queuedAt.localeCompare(b.queuedAt)),
    put: entry => storage.setItem(tradePrefix + entry.id, JSON.stringify(entry)),
    defer: id => storage.setItem(deferredPrefix+id,'true'),
    isDeferred: id => storage.getItem(deferredPrefix+id)==='true',
    remove: id => {
      storage.removeItem(tradePrefix+id);
      storage.removeItem(deferredPrefix+id);
    },
  };
}

export async function syncQueuedTrades(store, write) {
  const failed = new Map();
  for (const entry of store.list()) {
    try {
      await write(entry);
      await store.remove(entry.id);
    } catch (error) {
      failed.set(entry.id, error.message || '服务器未确认这笔交易。');
    }
  }
  return failed;
}

// Only the local queue boundary accepts the retired single-strategy field.
// Keep the original queue entry intact until the atomic server write is confirmed.
export function normalizeQueuedTrade(entry) {
  if (!entry?.payload || typeof entry.payload !== 'object' || Array.isArray(entry.payload)) {
    throw new Error('离线交易格式错误，记录已保留。');
  }
  const { strategy_id: legacyId, ...payload } = entry.payload;
  const strategyIds = entry.strategyIds === undefined
    ? (legacyId == null ? [] : [legacyId])
    : entry.strategyIds;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!Array.isArray(strategyIds) || strategyIds.some(id => typeof id !== 'string' || !uuid.test(id))
      || new Set(strategyIds.map(id => id.toLowerCase())).size !== strategyIds.length) {
    throw new Error('离线交易策略格式错误，记录已保留。');
  }
  return { ...entry, payload, strategyIds: [...strategyIds] };
}

// Local safety gate; other devices' unsynchronized local queues are not server-visible.
export function assertCycleSealReady(entries,online){
  if(!online)throw new Error('请联网后再封存周期。');
  if(!Array.isArray(entries)||entries.length)throw new Error('本机还有待同步交易，请先处理全部待同步记录，再封存周期。');
}
