/**
 * useNetworkStatus Hook
 * Reads shared network connectivity from OfflineSyncContext (single app-wide heartbeat).
 */
import { useOfflineSyncContext } from '../contexts/OfflineSyncContext';

const noopCheck = async () => (typeof navigator !== 'undefined' ? navigator.onLine !== false : true);

export function useNetworkStatus() {
  const ctx = useOfflineSyncContext();
  if (ctx) {
    return {
      isOnline: ctx.isOnline,
      connectionType: ctx.connectionType,
      lastChecked: ctx.lastChecked,
      checkHeartbeat: ctx.checkHeartbeat
    };
  }
  return {
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
    connectionType: 'unknown',
    lastChecked: null,
    checkHeartbeat: noopCheck
  };
}

export default useNetworkStatus;
