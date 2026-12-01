// A completed trade gets its final UUID before the first network request.
export function offlineStore(storage, userId) {
  const prefix = 'tradego2:offline:' + userId + ':';
  const tradePrefix = prefix + 'trade:';
  const read = key => JSON.parse(storage.getItem(key) ?? 'null');
  return {
    snapshot: () => read(prefix + 'workspace'),
    saveSnapshot: workspace => {
      const { account, cycles, strategies } = workspace;
      storage.setItem(prefix + 'workspace', JSON.stringify({ account, cycles, strategies }));
    },
    clearSnapshot: () => storage.removeItem(prefix + 'workspace'),
    list: () => Object.keys(storage).filter(key => key.startsWith(tradePrefix))
      .map(read).filter(Boolean).sort((a, b) => a.queuedAt.localeCompare(b.queuedAt)),
    put: entry => storage.setItem(tradePrefix + entry.id, JSON.stringify(entry)),
    remove: id => storage.removeItem(tradePrefix + id),
  };
}

export async function syncQueuedTrades(store, write) {
  const failed = new Map();
  for (const entry of store.list()) {
    try {
      await write(entry);
      store.remove(entry.id);
    } catch (error) {
      failed.set(entry.id, error.message || '服务器未确认这笔交易。');
    }
  }
  return failed;
}
