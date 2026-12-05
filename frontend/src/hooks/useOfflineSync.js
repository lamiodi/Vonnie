/**
 * useOfflineSync Hook
 * Reads shared offline sync state from OfflineSyncContext (prevents duplicate timers & concurrent sync races).
 */
import { useOfflineSyncContext } from '../contexts/OfflineSyncContext';

const noop = async () => {};

export function useOfflineSync() {
  const ctx = useOfflineSyncContext();
  if (ctx) {
    return {
      syncStatus: ctx.syncStatus,
      pendingCount: ctx.pendingCount,
      lastSyncTime: ctx.lastSyncTime,
      syncError: ctx.syncError,
      syncResults: ctx.syncResults,
      triggerSync: ctx.triggerSync,
      isOnline: ctx.isOnline,
      updatePendingCount: ctx.updatePendingCount
    };
  }
  return {
    syncStatus: 'synced',
    pendingCount: 0,
    lastSyncTime: null,
    syncError: null,
    syncResults: null,
    triggerSync: noop,
    isOnline: true,
    updatePendingCount: noop
  };
}

export default useOfflineSync;
