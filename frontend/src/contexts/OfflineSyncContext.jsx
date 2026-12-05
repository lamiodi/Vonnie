import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { API_BASE_URL } from '../utils/api';
import { syncAll, getPendingCount } from '../services/syncService';

const HEARTBEAT_INTERVAL = 30000;
const HEARTBEAT_TIMEOUT = 5000;

export const OfflineSyncContext = createContext(null);

export const OfflineSyncProvider = ({ children }) => {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
      ? navigator.onLine
      : true
  );
  const [connectionType, setConnectionType] = useState('unknown');
  const [lastChecked, setLastChecked] = useState(null);

  const [syncStatus, setSyncStatus] = useState('synced');
  const [pendingCount, setPendingCount] = useState(0);
  const [lastSyncTime, setLastSyncTime] = useState(null);
  const [syncError, setSyncError] = useState(null);
  const [syncResults, setSyncResults] = useState(null);
  const syncInProgressRef = useRef(false);

  const checkHeartbeat = useCallback(async () => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), HEARTBEAT_TIMEOUT);
      const response = await fetch(`${API_BASE_URL}/health`, {
        method: 'GET',
        signal: controller.signal,
        cache: 'no-store'
      });
      clearTimeout(timeoutId);
      const online = response.ok;
      setIsOnline(online);
      setLastChecked(Date.now());
      return online;
    } catch {
      setIsOnline(false);
      setLastChecked(Date.now());
      return false;
    }
  }, []);

  const updateConnectionInfo = useCallback(() => {
    if (typeof navigator !== 'undefined' && navigator.connection) {
      setConnectionType(navigator.connection.effectiveType || 'unknown');
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setLastChecked(Date.now());
      checkHeartbeat();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setLastChecked(Date.now());
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const timer = setInterval(checkHeartbeat, HEARTBEAT_INTERVAL);

    checkHeartbeat();
    updateConnectionInfo();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(timer);
    };
  }, [checkHeartbeat, updateConnectionInfo]);

  const updatePendingCount = useCallback(async () => {
    try {
      const count = await getPendingCount();
      setPendingCount(count.total);
      setSyncStatus((prev) => {
        if (prev === 'syncing') return prev;
        if (!isOnline) return 'offline';
        if (prev === 'error' && count.total > 0) return 'error';
        return count.total > 0 ? 'pending' : 'synced';
      });
    } catch (error) {
      console.error('Error updating pending count:', error);
    }
  }, [isOnline]);

  const triggerSync = useCallback(async () => {
    if (syncInProgressRef.current) return;
    if (!isOnline) {
      setSyncError('No internet connection');
      return;
    }

    syncInProgressRef.current = true;
    setSyncStatus('syncing');
    setSyncError(null);
    setSyncResults(null);

    try {
      const reachable = await checkHeartbeat();
      if (!reachable) {
        setSyncStatus('offline');
        setSyncError('Server unreachable');
        return;
      }

      const results = await syncAll();
      setSyncResults(results);
      setLastSyncTime(Date.now());

      const totalFailed =
        results.expenses.failed +
        results.inventory.failed +
        results.bookings.failed +
        results.transactions.failed;
      const totalSuccess =
        results.expenses.success +
        results.inventory.success +
        results.bookings.success +
        results.transactions.success;

      if (totalFailed > 0 && totalSuccess === 0) {
        setSyncStatus('error');
        setSyncError(`Sync failed: ${totalFailed} item(s) could not be synced`);
      } else if (totalFailed > 0) {
        setSyncStatus('synced');
        setSyncError(`${totalFailed} item(s) had issues — check details`);
      } else {
        setSyncStatus('synced');
      }

      await updatePendingCount();
    } catch (error) {
      console.error('Sync error:', error);
      setSyncStatus('error');
      setSyncError(error.message || 'Sync failed');
    } finally {
      syncInProgressRef.current = false;
    }
  }, [isOnline, checkHeartbeat, updatePendingCount]);

  useEffect(() => {
    if (!isOnline) {
      setSyncStatus('offline');
    } else if (pendingCount === 0) {
      setSyncStatus('synced');
    } else if (!syncInProgressRef.current) {
      setSyncStatus('pending');
      triggerSync();
    }
  }, [isOnline, pendingCount, triggerSync]);

  useEffect(() => {
    updatePendingCount();
    const interval = setInterval(updatePendingCount, 30000);
    return () => clearInterval(interval);
  }, [updatePendingCount]);

  return (
    <OfflineSyncContext.Provider
      value={{
        isOnline,
        connectionType,
        lastChecked,
        checkHeartbeat,
        syncStatus,
        pendingCount,
        lastSyncTime,
        syncError,
        syncResults,
        triggerSync,
        updatePendingCount
      }}
    >
      {children}
    </OfflineSyncContext.Provider>
  );
};

export const useOfflineSyncContext = () => useContext(OfflineSyncContext);
