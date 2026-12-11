import axios from 'axios';
import { queryOptions } from '@tanstack/react-query';
import { API_URL, groupsApi, type Group } from './groups';
import { savedKeys } from './saved-data-rules';

/**
 * How each list the app shows is loaded. The screens and the background loading
 * (lib/background-load.ts) both use these, so what is loaded ahead of time is
 * exactly what the screen then finds under the same name.
 *
 * Every one of them is saved on the phone (lib/saved-data.ts).
 */

/** A feed's page size: the Home feed and every group's feed. */
export const FEED_PAGE_SIZE = 10;

/** A page of videos. */
export const VIDEOS_PAGE_SIZE = 10;

/** Link previews come from Microlink, which allows only so many a day: one is kept for a week. */
const LINK_PREVIEW_FRESH_FOR_MS = 7 * 24 * 60 * 60 * 1000;
const LINK_PREVIEW_API = 'https://api.microlink.io';

const signedIn = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });
const asList = <T = any>(data: unknown): T[] => (Array.isArray(data) ? (data as T[]) : []);

/** A request was made without what it needs. Never sent: it would only fail on the server. */
function missing(what: string): never {
  throw new Error(`Not loaded: ${what} is not known yet.`);
}

/** The Home feed's address. The feed hook adds `&page=` and `&limit=`. */
export const homeFeedEndpoint = (appId: string) => `${API_URL}/posts?appId=${encodeURIComponent(appId)}`;

/** One page of a feed (Home or a group). */
export async function fetchFeedPage(endpoint: string, token: string, page: number, limit = FEED_PAGE_SIZE) {
  const res = await axios.get(`${endpoint}&page=${page}&limit=${limit}`, signedIn(token));
  return asList(res.data);
}

/** The first page of a feed, kept under `key`. */
export const feedFirstPageQuery = (
  key: readonly unknown[],
  endpoint: string | null,
  token: string | null,
  limit = FEED_PAGE_SIZE
) =>
  queryOptions({
    queryKey: key,
    queryFn: () => (endpoint && token ? fetchFeedPage(endpoint, token, 1, limit) : missing('the feed')),
  });

export const eventsQuery = (appId: string | null, token: string | null) =>
  queryOptions({
    queryKey: savedKeys.events(appId ?? ''),
    queryFn: async () => {
      if (!appId || !token) missing('the church');
      // The server lists events newest-made first and knows nothing of "upcoming",
      // so the app asks for all of them and sorts by date itself.
      const res = await axios.get(`${API_URL}/events?appId=${appId}&page=1&limit=100`, signedIn(token));
      return asList(res.data);
    },
  });

/** One page of videos, for "All" (`playlistId` empty) or one playlist. */
export async function fetchVideosPage(appId: string, token: string, playlistId: string, page: number) {
  let url = `${API_URL}/videos?appId=${appId}&page=${page}&limit=${VIDEOS_PAGE_SIZE}`;
  if (playlistId) url += `&playlistId=${playlistId}`;
  const res = await axios.get(url, signedIn(token));
  return asList(res.data);
}

/** The first page of videos. Further pages are loaded while scrolling and not saved. */
export const videosQuery = (appId: string | null, token: string | null, playlistId: string) =>
  queryOptions({
    queryKey: savedKeys.videos(appId ?? '', playlistId),
    queryFn: () => (appId && token ? fetchVideosPage(appId, token, playlistId, 1) : missing('the church')),
  });

export const playlistsQuery = (appId: string | null, token: string | null) =>
  queryOptions({
    queryKey: savedKeys.playlists(appId ?? ''),
    queryFn: async () => {
      if (!appId || !token) missing('the church');
      const res = await axios.get(`${API_URL}/playlists?appId=${appId}`, signedIn(token));
      return asList(res.data);
    },
  });

export const groupsQuery = (appId: string | null, token: string | null) =>
  queryOptions({
    queryKey: savedKeys.groups(appId ?? ''),
    queryFn: (): Promise<Group[]> =>
      appId && token ? groupsApi.listGroups(token, appId) : missing('the church'),
  });

export const groupQuery = (groupId: string, token: string | null) =>
  queryOptions({
    queryKey: savedKeys.group(groupId),
    queryFn: (): Promise<Group> => (groupId && token ? groupsApi.getGroup(token, groupId) : missing('the group')),
  });

/** The newest 20 notifications. */
export const notificationsQuery = (appId: string | null, nnSubId: string | null | undefined, token: string | null) =>
  queryOptions({
    queryKey: savedKeys.notifications(appId ?? '', nnSubId ?? ''),
    queryFn: async () => {
      if (!appId || !nnSubId || !token) missing('the person');
      const res = await axios.get(
        `${API_URL}/notifications?appId=${appId}&nnSubId=${nnSubId}&take=20&skip=0`,
        signedIn(token)
      );
      return asList(res.data);
    },
  });

/** The number on the bell. Fed by our own server, not by push receipts. */
export const unreadQuery = (nnSubId: string | null | undefined, token: string | null) =>
  queryOptions({
    queryKey: savedKeys.unread(nnSubId ?? ''),
    queryFn: async () => {
      if (!nnSubId || !token) missing('the person');
      const res = await axios.get(
        `${API_URL}/notifications/unread-count?nnSubId=${encodeURIComponent(nnSubId)}`,
        signedIn(token)
      );
      const count = typeof res.data === 'number' ? res.data : Number(res.data?.count ?? res.data?.unread ?? 0);
      return Number.isFinite(count) && count > 0 ? count : 0;
    },
  });

/** A post's comments, oldest first, each with its replies (one answer has them all). */
export const commentsQuery = (postId: string, token: string | null) =>
  queryOptions({
    queryKey: savedKeys.comments(postId),
    queryFn: async () => {
      if (!postId || !token) missing('the post');
      const res = await axios.get(`${API_URL}/posts/${postId}/comments`, signedIn(token));
      return asList(res.data);
    },
  });

export interface LinkPreviewData {
  title: string;
  description: string;
  siteName: string;
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
};

/** The title and description of a shared link. Null when there is none, or Microlink did not answer. */
export const linkPreviewQuery = (url: string) =>
  queryOptions({
    queryKey: savedKeys.linkPreview(url),
    staleTime: LINK_PREVIEW_FRESH_FOR_MS,
    retry: false,
    queryFn: async (): Promise<LinkPreviewData | null> => {
      try {
        const endpoint = `${LINK_PREVIEW_API}?url=${encodeURIComponent(url)}&meta=true&screenshot=false&audio=false&video=false`;
        const response = await axios.get(endpoint, { timeout: 9000 });
        const payload = response.data?.data;
        return payload
          ? {
              title: payload.title || hostOf(url),
              description: payload.description || '',
              siteName: payload.publisher || hostOf(url),
            }
          : null;
      } catch {
        return null;
      }
    },
  });
