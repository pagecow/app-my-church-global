import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, dehydrate, hydrate, onlineManager } from '@tanstack/react-query';
import * as Network from 'expo-network';
import {
  FRESH_FOR_MS,
  SAVED_DATA_MAX_AGE_MS,
  SAVED_DATA_VERSION,
  type SavedQuery,
  cleanForSaving,
  keepNewest,
  queriesToRestore,
  serializeSavedData,
  shouldRetry,
  shouldSave,
} from './saved-data-rules';

/**
 * Saved data: what the app loaded is kept on the phone, so the next time each
 * screen opens at once with it and then refreshes quietly. The rules (what, how
 * much, whose, how old) are in lib/saved-data-rules.ts.
 *
 * Saved data belongs to one person in one church. AuthContext starts saving when
 * someone is signed in and calls `wipeSavedData` whenever a session ends: Log
 * out, Delete Account, a sign-in the server no longer accepts, and signing in to
 * a church. Restoring also checks whose it is.
 *
 * Keep this file identical in both phone apps.
 */

/** The phone-storage entry that holds it all. */
const STORAGE_KEY = 'savedData';

/** Writes happen at most this often: a screen full of answers is one write. */
const SAVE_AFTER_MS = 2000;

/** The one cache every screen reads from and the background loading fills. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Kept in memory as long as it may be shown from storage.
      gcTime: SAVED_DATA_MAX_AGE_MS,
      // Something loaded moments ago (by the background loading) is not asked for again.
      staleTime: FRESH_FOR_MS,
      retry: (failureCount, error) => shouldRetry(failureCount, error, onlineManager.isOnline()),
      // Screens refresh when they open and when pulled down, as they always have.
      refetchOnWindowFocus: false,
      // Back online: whatever is on screen refreshes by itself.
      refetchOnReconnect: true,
      // Always try once, even if the phone says it is offline: it can be wrong.
      networkMode: 'offlineFirst',
    },
  },
});

/**
 * Online or not, as the phone reports it. While offline, a failed load waits for
 * the connection instead of trying again and again, and screens say so in words.
 */
onlineManager.setEventListener((setOnline) => {
  let active = true;
  // Unknown (`null`) counts as online: a wrong "offline" must never stop the app from loading.
  Network.getNetworkStateAsync()
    .then((state) => {
      if (active) setOnline(state.isConnected !== false);
    })
    .catch(() => {});
  const subscription = Network.addNetworkStateListener((state) => setOnline(state.isConnected !== false));
  return () => {
    active = false;
    subscription.remove();
  };
});

/** True while the phone has a connection. Re-renders when that changes. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (onChange) => onlineManager.subscribe(onChange),
    () => onlineManager.isOnline()
  );
}

let owner: string | null = null;
let stopWatching: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastWrite: Promise<void> = Promise.resolve();

/**
 * Puts what was saved for `forOwner` back into the cache, so screens show it at
 * once. Saved data that is someone else's, too old or unreadable is deleted.
 */
export async function restoreSavedData(forOwner: string): Promise<void> {
  try {
    const text = await AsyncStorage.getItem(STORAGE_KEY);
    if (!text) return;
    const queries = queriesToRestore(JSON.parse(text), forOwner, Date.now());
    if (!queries) {
      await AsyncStorage.removeItem(STORAGE_KEY);
      return;
    }
    // Anything already loaded and newer is kept: TanStack only fills in what is older.
    hydrate(queryClient, { queries: queries as any, mutations: [] });
  } catch (error) {
    console.error('Could not read the saved data:', error);
    await AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
  }
}

/** Writes the cache to the phone now, for the person it is being saved for. */
function saveNow() {
  timer = null;
  const forOwner = owner;
  if (!forOwner) return;
  const state = dehydrate(queryClient, { shouldDehydrateQuery: (query) => shouldSave(query) });
  const queries = keepNewest((state.queries as unknown as SavedQuery[]).map(cleanForSaving));
  const text = serializeSavedData({ version: SAVED_DATA_VERSION, owner: forOwner, savedAt: Date.now(), queries });
  if (text === null) return;
  lastWrite = lastWrite
    .then(() => (owner === forOwner ? AsyncStorage.setItem(STORAGE_KEY, text) : undefined))
    .catch((error) => console.error('Could not save data on the phone:', error));
}

/** From now on, whatever loads is saved for `forOwner` (a write at most every two seconds). */
export function startSaving(forOwner: string) {
  stopSaving();
  owner = forOwner;
  stopWatching = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' && event.type !== 'removed') return;
    if (event.type === 'updated' && event.action.type !== 'success') return;
    if (!timer) timer = setTimeout(saveNow, SAVE_AFTER_MS);
  });
}

function stopSaving() {
  stopWatching?.();
  stopWatching = null;
  if (timer) clearTimeout(timer);
  timer = null;
  owner = null;
}

/**
 * Forgets everything saved, on the phone and in memory. Called whenever a session
 * ends or a new one starts, so nobody ever sees what was loaded for someone else.
 */
export async function wipeSavedData(): Promise<void> {
  stopSaving();
  // A write that already started finishes first, so it cannot put the data back afterwards.
  await lastWrite.catch(() => {});
  await queryClient.cancelQueries().catch(() => {});
  queryClient.clear();
  await AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
}
