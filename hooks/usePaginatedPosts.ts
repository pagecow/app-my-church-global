import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { feedHasNothingToLoad } from '../lib/feed-state';
import { isAccessLost, isNoConnectionError, isRemovedPost, mergeFeedPages } from '../lib/saved-data-rules';
import { useOnline } from '../lib/saved-data';
import { FEED_PAGE_SIZE, feedFirstPageQuery, fetchFeedPage } from '../lib/server-data';

/**
 * The paginated-feed state machine, shared by the Home feed and every group's
 * feed so the two cannot drift apart.
 *
 * The first page is saved on the phone (lib/saved-data.ts) under `cacheKey`: the
 * feed shows the saved page at once and refreshes it quietly. Pages loaded while
 * scrolling are added below it and are not saved.
 *
 * Four behaviours here are load-bearing and easy to get wrong:
 *
 * 1. `canLoadMoreOnEndReachedRef` - FlatList fires onEndReached on mount and on
 *    every content-size change. Only a real user scroll may advance the page,
 *    otherwise the feed prefetches itself to the end on first render.
 * 2. Dedupe by id - a post created between page fetches shifts the offset and
 *    hands us a row we already have. Without dedupe that row renders twice.
 * 3. AppState background refresh - coming back after 5+ minutes refetches page
 *    one, so a stale feed does not greet someone returning to the app.
 * 4. Nothing to load - a caller that is `enabled` but has no endpoint (a group the
 *    person has not joined) never fetches, so without the "nothing to load" rule
 *    its screen showed a spinner forever. Such a feed also shows nothing it saved.
 */

export const PAGE_SIZE = FEED_PAGE_SIZE;
export const BACKGROUND_REFRESH_MS = 5 * 60 * 1000;

/** The name used while a feed has no name yet: never loaded, never saved. */
const NO_FEED = ['feed', 'none'] as const;

interface UsePaginatedPostsOptions {
  /** Full URL of the feed, or null while it is not known yet (auth/params pending). */
  endpoint: string | null;
  /** The name its first page is saved under (lib/saved-data-rules.ts `savedKeys`), or null while unknown. */
  cacheKey: readonly unknown[] | null;
  token: string | null;
  /** AsyncStorage key set to '1' by another screen to force a refresh on focus. */
  refreshKey?: string;
  /** Set false to keep the hook idle (e.g. auth still loading). Saved posts still show. */
  enabled?: boolean;
  pageSize?: number;
}

interface MorePages {
  /** Which feed these pages belong to. */
  feed: string;
  /** The last page loaded: 1 when only the first page is showing. */
  page: number;
  rows: any[];
  hasMore: boolean;
}

export function usePaginatedPosts({
  endpoint,
  cacheKey,
  token,
  refreshKey,
  enabled = true,
  pageSize = PAGE_SIZE,
}: UsePaginatedPostsOptions) {
  const key = cacheKey ?? NO_FEED;
  const feedName = JSON.stringify(key);
  const canRead = Boolean(enabled && endpoint && token && cacheKey);

  const first = useQuery({ ...feedFirstPageQuery(key, endpoint, token, pageSize), enabled: canRead });
  const online = useOnline();

  const [more, setMore] = useState<MorePages>({ feed: feedName, page: 1, rows: [], hasMore: true });
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const appStateRef = useRef<AppStateStatus>(AppState.currentState as AppStateStatus);
  const backgroundAtRef = useRef<number | null>(null);
  const canLoadMoreOnEndReachedRef = useRef(false);
  const loadMoreInFlightRef = useRef(false);
  const mountedRef = useRef(true);

  // The newest values, for callbacks that keep a stable identity (no refetch loops).
  const latest = useRef({ endpoint, token, canRead, feedName, refetch: first.refetch });
  latest.current = { endpoint, token, canRead, feedName, refetch: first.refetch };

  // The caller is ready but there is no feed to read (see behaviour 4 above).
  const nothingToLoad = feedHasNothingToLoad({ enabled, endpoint, token });
  // The server said this feed is no longer theirs (removed from the group): its saved posts go.
  const accessLost = first.isError && isAccessLost(first.error);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Another feed, or none any more: pages loaded for the old one do not belong here.
  const pages = more.feed === feedName ? more : { feed: feedName, page: 1, rows: [], hasMore: true };
  useEffect(() => {
    if (nothingToLoad) setMore({ feed: feedName, page: 1, rows: [], hasMore: false });
  }, [nothingToLoad, feedName]);

  const firstRows = useMemo(
    () => (nothingToLoad || accessLost || !Array.isArray(first.data) ? [] : first.data),
    [nothingToLoad, accessLost, first.data]
  );
  // A post deleted or reported on this phone stays as a marker in the first page
  // (lib/saved-data-rules.ts `withoutPost`): never shown, but still counted as a full page.
  const posts = useMemo(
    () => mergeFeedPages(firstRows, pages.rows).filter((row) => !isRemovedPost(row)),
    [firstRows, pages.rows]
  );
  const hasMore = !nothingToLoad && (pages.page > 1 ? pages.hasMore : firstRows.length === pageSize);

  /** Asks for the first page again. With `showSpinner`, the pull-down spinner shows until it is back. */
  const refreshFirstPage = useCallback(async (showSpinner: boolean) => {
    const { canRead: ready, feedName: feed, refetch } = latest.current;
    canLoadMoreOnEndReachedRef.current = false;
    if (!ready) {
      // Nothing to read. End a refresh the caller just started, or its spinner never stops.
      setIsRefreshing(false);
      return;
    }
    if (showSpinner) setIsRefreshing(true);
    try {
      const result = await refetch();
      // A fresh first page replaces the pages loaded while scrolling, as a refresh always has.
      if (mountedRef.current && result.isSuccess && latest.current.feedName === feed) {
        setMore({ feed, page: 1, rows: [], hasMore: true });
      }
    } finally {
      if (mountedRef.current) setIsRefreshing(false);
    }
  }, []);

  // Refresh after a long spell in the background.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        backgroundAtRef.current = Date.now();
      }

      const wasBackground =
        appStateRef.current === 'background' || appStateRef.current === 'inactive';

      if (wasBackground && nextState === 'active') {
        const backgroundAt = backgroundAtRef.current;
        const wasAwayLongEnough =
          backgroundAt !== null && Date.now() - backgroundAt >= BACKGROUND_REFRESH_MS;

        if (wasAwayLongEnough && latest.current.canRead) {
          void refreshFirstPage(true);
        }

        backgroundAtRef.current = null;
      }

      appStateRef.current = nextState;
    });

    return () => subscription.remove();
  }, [refreshFirstPage]);

  // Explicit refresh requested by another screen (e.g. after creating a post).
  // The caller drives useFocusEffect and passes `refreshKey`; we expose
  // consumeRefreshFlag for that.
  const consumeRefreshFlag = useCallback(async () => {
    if (!refreshKey || !latest.current.canRead) return;
    const shouldRefresh = await AsyncStorage.getItem(refreshKey);
    if (shouldRefresh === '1') {
      await AsyncStorage.removeItem(refreshKey);
      void refreshFirstPage(true);
    }
  }, [refreshKey, refreshFirstPage]);

  const onRefresh = useCallback(() => {
    void refreshFirstPage(true);
  }, [refreshFirstPage]);

  const reload = useCallback(() => {
    void refreshFirstPage(true);
  }, [refreshFirstPage]);

  const loadPage = useCallback(
    async (pageNum: number) => {
      const { endpoint: url, token: authToken, feedName: feed } = latest.current;
      if (!url || !authToken || loadMoreInFlightRef.current) return;
      loadMoreInFlightRef.current = true;
      setIsLoadingMore(true);
      try {
        const rows = await fetchFeedPage(url, authToken, pageNum, pageSize);
        if (!mountedRef.current || latest.current.feedName !== feed) return;
        setMore((prev) => {
          const before = prev.feed === feed ? prev.rows : [];
          return { feed, page: pageNum, rows: mergeFeedPages(before, rows), hasMore: rows.length === pageSize };
        });
      } catch (error) {
        if (mountedRef.current) console.error('Failed to fetch posts:', error);
      } finally {
        loadMoreInFlightRef.current = false;
        if (mountedRef.current) setIsLoadingMore(false);
      }
    },
    [pageSize]
  );

  const isPostsLoading = first.isPending && !nothingToLoad;

  const onEndReached = useCallback(() => {
    if (!canLoadMoreOnEndReachedRef.current) return;
    if (isPostsLoading || isRefreshing || isLoadingMore || !hasMore) return;

    canLoadMoreOnEndReachedRef.current = false;
    void loadPage(pages.page + 1);
  }, [hasMore, isLoadingMore, isPostsLoading, isRefreshing, loadPage, pages.page]);

  const markScrollable = useCallback(() => {
    canLoadMoreOnEndReachedRef.current = true;
  }, []);

  // No internet: the phone says so, a load is waiting for the connection, or one failed without reaching the server.
  const offline = !nothingToLoad && (!online || first.isPaused || (first.isError && isNoConnectionError(first.error)));

  return {
    posts,
    page: pages.page,
    hasMore,
    // Never "loading" while there is nothing to load, nor while waiting for a connection.
    isPostsLoading: isPostsLoading && !offline,
    isLoadingMore,
    isRefreshing,
    /** The first page is being asked for again, quietly (no spinner) or not. */
    isUpdating: first.isFetching,
    /** When the first page showing was loaded (ms), or 0 when there is none. */
    loadedAt: first.dataUpdatedAt,
    /** No internet. With `posts`, they are what was saved; without, there is nothing to show yet. */
    offline,
    onRefresh,
    onEndReached,
    markScrollable,
    reload,
    consumeRefreshFlag,
  };
}
