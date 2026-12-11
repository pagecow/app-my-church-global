/**
 * Saved data: the phone keeps a copy of what it loaded, so every screen opens at
 * once with what was there last time and then refreshes quietly.
 *
 * This file holds the rules: what is saved, how much, for whom, for how long,
 * and what loads in the background. It has no React Native imports, so
 * `npm test` checks it (tests/saved-data.test.mjs). lib/saved-data.ts does the
 * saving with these rules.
 *
 * Keep this file identical in both phone apps (app-my-church-global and
 * amc-central-community-church).
 */

/** Saved data older than this is thrown away, never shown. */
export const SAVED_DATA_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Raise when what is saved changes shape: anything saved before is then thrown away. */
export const SAVED_DATA_VERSION = 1;

/**
 * The saved data is one entry in the phone's storage, and Android cannot read
 * back an entry much over 2 MB. The app never writes more than this.
 */
export const SAVED_DATA_MAX_CHARS = 1_000_000;

/** A screen that was loaded this recently is shown as it is, without asking again. */
export const FRESH_FOR_MS = 30 * 1000;

/** The background loading runs again after the app has been away this long. */
export const BACKGROUND_LOAD_EVERY_MS = 5 * 60 * 1000;

/** At most this many of the person's groups get their first posts loaded in the background. */
export const BACKGROUND_GROUPS = 5;

/** At most this many Home posts get their comments loaded in the background. */
export const BACKGROUND_COMMENTS = 10;

/**
 * The name of each thing the app loads. The first word says what it is; the rest
 * says which one. Screens and the background loading use these same names, so
 * what is loaded ahead of time is what the screen then finds.
 */
export const savedKeys = {
  /** The church: name, logo, colour, which tabs it has, whether it is locked. */
  church: (appId: string) => ['church', appId] as const,
  /** The first page of the Home feed. Further pages are not saved. */
  homeFeed: (appId: string) => ['feed', 'home', appId] as const,
  /** The first page of a group's feed. */
  groupFeed: (groupId: string) => ['feed', 'group', groupId] as const,
  events: (appId: string) => ['events', appId] as const,
  /** The first page of videos, for "All" (`playlistId` empty) or one playlist. */
  videos: (appId: string, playlistId: string) => ['videos', appId, playlistId] as const,
  playlists: (appId: string) => ['playlists', appId] as const,
  groups: (appId: string) => ['groups', appId] as const,
  group: (groupId: string) => ['group', groupId] as const,
  notifications: (appId: string, nnSubId: string) => ['notifications', appId, nnSubId] as const,
  unread: (nnSubId: string) => ['unread', nnSubId] as const,
  /** A post's comments, each with its replies. */
  comments: (postId: string) => ['comments', String(postId)] as const,
  linkPreview: (url: string) => ['linkPreview', url] as const,
};

const SAVED_KINDS = new Set([
  'church',
  'feed',
  'events',
  'videos',
  'playlists',
  'groups',
  'group',
  'notifications',
  'unread',
  'comments',
  'linkPreview',
]);

/** Is this something the phone keeps? */
export function isSavedKey(queryKey: readonly unknown[] | undefined | null): boolean {
  return Array.isArray(queryKey) && SAVED_KINDS.has(String(queryKey[0]));
}

/** Whose saved data it is: one person in one church. Anything saved for someone else is never shown. */
export function ownerOf(userId: string | null | undefined, appId: string | null | undefined): string | null {
  if (!userId || !appId) return null;
  return `${userId}|${appId}`;
}

/**
 * The request never reached the server: no internet, or it took too long.
 * (An answer from the server, even an error, has a `response`.)
 */
export function isNoConnectionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { isAxiosError?: boolean; response?: unknown; code?: string; message?: string };
  if (e.response) return false;
  if (e.isAxiosError) return true;
  return e.code === 'ERR_NETWORK' || e.code === 'ECONNABORTED' || e.message === 'Network Error';
}

/** The HTTP status of a failed request, or null when the server never answered. */
export function statusOf(error: unknown): number | null {
  const status = (error as { response?: { status?: unknown } } | null)?.response?.status;
  return typeof status === 'number' ? status : null;
}

/**
 * The server said this person may no longer see it: signed out (401), not allowed
 * (403, also a locked church) or gone (404). The saved copy must not be shown then.
 */
export function isAccessLost(error: unknown): boolean {
  const status = statusOf(error);
  return status === 401 || status === 403 || status === 404;
}

/**
 * Whether a failed load is tried again. An answer from the server saying no
 * (400 to 499) will say no again, so it is not. No internet while the phone says it
 * is offline is not either: a try then waits for the connection, and a pull-down
 * spinner waiting on it would turn until the phone is back online. Coming back
 * online loads it again by itself. Anything else is tried twice more.
 */
export function shouldRetry(failureCount: number, error: unknown, phoneOnline = true): boolean {
  const status = statusOf(error);
  if (status !== null && status >= 400 && status < 500) return false;
  if (!phoneOnline && isNoConnectionError(error)) return false;
  return failureCount < 2;
}

/**
 * Is a loaded thing worth keeping? It must have data. If its last refresh failed,
 * it is kept only when the failure was no internet: an answer from the server
 * (no longer a member, a locked church) means the copy is not kept.
 */
export function shouldSave(query: {
  queryKey: readonly unknown[];
  state: { status: string; data?: unknown; error?: unknown };
}): boolean {
  if (!isSavedKey(query.queryKey)) return false;
  const { status, data, error } = query.state;
  if (data === undefined) return false;
  // A link with no preview is asked for again next time, not remembered as having none.
  if (query.queryKey[0] === 'linkPreview' && data === null) return false;
  if (status === 'success') return true;
  return status === 'error' && isNoConnectionError(error);
}

/** One saved thing, as TanStack Query writes it out (only the parts used here). */
export interface SavedQuery {
  queryKey: readonly unknown[];
  queryHash: string;
  dehydratedAt?: number;
  state: { data?: unknown; dataUpdatedAt: number; [key: string]: unknown };
  [key: string]: unknown;
}

/** What is written to the phone's storage. */
export interface SavedEnvelope {
  version: number;
  owner: string;
  savedAt: number;
  queries: SavedQuery[];
}

/**
 * A saved thing as it is written: only its data and when it was loaded. A failed
 * last refresh (no internet) is written as a success, so it shows next time, and
 * the error, which can carry the request and its sign-in token, is never written.
 */
export function cleanForSaving(query: SavedQuery): SavedQuery {
  return {
    queryKey: query.queryKey,
    queryHash: query.queryHash,
    dehydratedAt: query.dehydratedAt,
    state: {
      data: query.state.data,
      dataUpdateCount: 1,
      dataUpdatedAt: query.state.dataUpdatedAt,
      error: null,
      errorUpdateCount: 0,
      errorUpdatedAt: 0,
      fetchFailureCount: 0,
      fetchFailureReason: null,
      fetchMeta: null,
      isInvalidated: false,
      status: 'success',
      fetchStatus: 'idle',
    },
  };
}

/** How many are kept of the things that pile up, newest first. */
const KEEP_AT_MOST: Record<string, number> = {
  comments: 30,
  linkPreview: 100,
  groupFeed: 10,
  group: 20,
  videos: 6,
  notifications: 2,
  unread: 2,
};

const kindOf = (queryKey: readonly unknown[]): string =>
  queryKey[0] === 'feed' ? (queryKey[1] === 'group' ? 'groupFeed' : 'homeFeed') : String(queryKey[0]);

/** Keeps the newest of each kind, up to its limit. Everything else is kept whole. */
export function keepNewest(queries: SavedQuery[]): SavedQuery[] {
  const byKind = new Map<string, SavedQuery[]>();
  for (const query of queries) {
    const kind = kindOf(query.queryKey);
    const list = byKind.get(kind) ?? [];
    list.push(query);
    byKind.set(kind, list);
  }
  const kept: SavedQuery[] = [];
  for (const [kind, list] of byKind) {
    const limit = KEEP_AT_MOST[kind];
    if (limit === undefined) {
      kept.push(...list);
    } else {
      kept.push(...[...list].sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt).slice(0, limit));
    }
  }
  return kept;
}

/** What goes first when the saved data would be too big: the things that are only nice to have. */
const DROP_ORDER = [['comments'], ['groupFeed', 'group'], ['linkPreview'], ['videos', 'playlists'], ['notifications', 'unread']];

/**
 * The text to write, or null when even the most important things would not fit.
 * When everything is too big, comments go first, then groups' posts, link
 * previews, videos and notifications, in that order.
 */
export function serializeSavedData(envelope: SavedEnvelope, maxChars = SAVED_DATA_MAX_CHARS): string | null {
  let queries = envelope.queries;
  let text = JSON.stringify({ ...envelope, queries });
  for (const kinds of DROP_ORDER) {
    if (text.length <= maxChars) return text;
    queries = queries.filter((query) => !kinds.includes(kindOf(query.queryKey)));
    text = JSON.stringify({ ...envelope, queries });
  }
  return text.length <= maxChars ? text : null;
}

/**
 * The saved things that may be shown to `owner` now, or null when the saved data
 * is someone else's, too old, from another version, or unreadable. Each saved
 * thing older than the limit is left out on its own.
 */
export function queriesToRestore(saved: unknown, owner: string, now: number): SavedQuery[] | null {
  if (!saved || typeof saved !== 'object') return null;
  const envelope = saved as Partial<SavedEnvelope>;
  if (envelope.version !== SAVED_DATA_VERSION) return null;
  if (envelope.owner !== owner) return null;
  if (typeof envelope.savedAt !== 'number' || now - envelope.savedAt > SAVED_DATA_MAX_AGE_MS) return null;
  if (!Array.isArray(envelope.queries)) return null;
  return envelope.queries.filter(
    (query) =>
      query &&
      Array.isArray(query.queryKey) &&
      typeof query.queryHash === 'string' &&
      isSavedKey(query.queryKey) &&
      typeof query.state?.dataUpdatedAt === 'number' &&
      now - query.state.dataUpdatedAt <= SAVED_DATA_MAX_AGE_MS
  );
}

/**
 * A feed's first page (saved, then refreshed) followed by the pages loaded while
 * scrolling. A post that a later page brings again (posts move down a page when a
 * new one is added) is shown once, where it first appears.
 */
export function mergeFeedPages<T extends { id?: unknown }>(first: T[], more: T[]): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const row of [...first, ...more]) {
    const id = String(row?.id);
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(row);
  }
  return merged;
}

/**
 * A saved feed without one post: the member deleted or reported it, so the next
 * launch must not show it again, even for the moment before the feed refreshes.
 * The post leaves a marker in its place, so the page still counts as full and the
 * feed keeps loading more below it; the next answer from the server replaces it.
 * Anything that is not a list of posts, or does not hold that post, comes back as it was.
 */
export function withoutPost<T>(rows: T, postId: unknown): T {
  if (!Array.isArray(rows)) return rows;
  const id = String(postId);
  if (!rows.some((row) => String(row?.id) === id && !isRemovedPost(row))) return rows;
  return rows.map((row) => (String(row?.id) === id ? { id: row.id, removedOnThisPhone: true } : row)) as T;
}

/** The marker `withoutPost` leaves: never shown. */
export function isRemovedPost(row: unknown): boolean {
  return Boolean(row && (row as { removedOnThisPhone?: unknown }).removedOnThisPhone === true);
}

/** One thing the app loads in the background, after Home is showing. */
export type BackgroundStep =
  | { kind: 'events' }
  | { kind: 'playlists' }
  | { kind: 'videos' }
  | { kind: 'groups' }
  | { kind: 'group'; groupId: string }
  | { kind: 'groupFeed'; groupId: string }
  | { kind: 'comments'; postId: string };

/**
 * What loads in the background, one at a time, in this order: Events, Videos,
 * Groups. A section the church does not have is skipped. The person's groups and
 * the comments come after, from the answers (see below). Notifications are not
 * loaded ahead: asking for them marks them all read (lib/background-load.ts).
 */
export function firstBackgroundSteps(options: {
  features: { events: boolean; videos: boolean; groups: boolean };
}): BackgroundStep[] {
  const steps: BackgroundStep[] = [];
  if (options.features.events) steps.push({ kind: 'events' });
  if (options.features.videos) steps.push({ kind: 'playlists' }, { kind: 'videos' });
  if (options.features.groups) steps.push({ kind: 'groups' });
  return steps;
}

/** For each group the person is a member of (the first few): the group, then its first posts. */
export function groupBackgroundSteps(
  groups: { id?: unknown; membership_state?: unknown }[] | undefined | null,
  max = BACKGROUND_GROUPS
): BackgroundStep[] {
  if (!Array.isArray(groups)) return [];
  return groups
    .filter((group) => group?.membership_state === 'active' && group.id)
    .slice(0, max)
    .flatMap((group) => [
      { kind: 'group' as const, groupId: String(group.id) },
      { kind: 'groupFeed' as const, groupId: String(group.id) },
    ]);
}

/** The comments (with their replies) of the Home posts that have any, top of the feed first. */
export function commentBackgroundSteps(
  posts: { id?: unknown; comment?: unknown }[] | undefined | null,
  max = BACKGROUND_COMMENTS
): BackgroundStep[] {
  if (!Array.isArray(posts)) return [];
  return posts
    .filter((post) => post?.id && Array.isArray(post.comment) && post.comment.length > 0)
    .slice(0, max)
    .map((post) => ({ kind: 'comments' as const, postId: String(post.id) }));
}
