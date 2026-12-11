import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { groupFeedEndpoint } from './group-feed';
import { API_URL, type Group } from './groups';
import {
  BACKGROUND_LOAD_EVERY_MS,
  type BackgroundStep,
  commentBackgroundSteps,
  firstBackgroundSteps,
  groupBackgroundSteps,
  savedKeys,
} from './saved-data-rules';
import {
  commentsQuery,
  eventsQuery,
  feedFirstPageQuery,
  groupQuery,
  groupsQuery,
  playlistsQuery,
  videosQuery,
} from './server-data';

/**
 * Background loading: once Home is showing, the app loads the other tabs and the
 * comments of Home's first posts, one request at a time, so they open at once.
 * The order and the limits are in lib/saved-data-rules.ts.
 *
 * Each step uses the same loader and name as its screen (lib/server-data.ts), so
 * the screen finds it. Something loaded in the last 30 seconds is not asked for
 * again. It stops when the session changes or the phone goes offline.
 *
 * Notifications are not loaded ahead: asking the server for the list marks every
 * notification read, and the unread count cannot say for sure that nothing is
 * unread (the server answers 0 when it could not check). So the list waits until
 * the member opens it, as before; the copy saved last time shows at once then.
 *
 * Keep this file identical in both phone apps.
 */

export interface BackgroundLoadSession {
  token: string;
  appId: string;
  features: { events: boolean; videos: boolean; groups: boolean };
}

let running: string | null = null;
let lastRun: { token: string; at: number } | null = null;
/** Goes up whenever a session ends or starts, which stops a run at its next step at once. */
let generation = 0;

/** Runs the background loading, unless it ran for this session in the last few minutes or is running now. */
export async function loadInBackground(queryClient: QueryClient, session: BackgroundLoadSession, isCurrent: () => boolean) {
  const { token, appId, features } = session;
  if (running === token) return;
  if (lastRun?.token === token && Date.now() - lastRun.at < BACKGROUND_LOAD_EVERY_MS) return;
  running = token;
  lastRun = { token, at: Date.now() };
  const startedIn = generation;
  const stillThisSession = () => generation === startedIn && isCurrent();

  // One at a time: never more than one request of ours on the network, behind Home's pictures.
  const run = async (step: BackgroundStep) => {
    if (!stillThisSession() || !onlineManager.isOnline()) return false;
    try {
      // `retry: false`: a step that fails is simply left for its screen to load.
      switch (step.kind) {
        case 'events':
          await queryClient.prefetchQuery({ ...eventsQuery(appId, token), retry: false });
          break;
        case 'playlists':
          await queryClient.prefetchQuery({ ...playlistsQuery(appId, token), retry: false });
          break;
        case 'videos':
          await queryClient.prefetchQuery({ ...videosQuery(appId, token, ''), retry: false });
          break;
        case 'groups':
          await queryClient.prefetchQuery({ ...groupsQuery(appId, token), retry: false });
          break;
        case 'group':
          await queryClient.prefetchQuery({ ...groupQuery(step.groupId, token), retry: false });
          break;
        case 'groupFeed': {
          const group = queryClient.getQueryData<Group>(savedKeys.group(step.groupId));
          const endpoint = groupFeedEndpoint({ apiUrl: API_URL, token, groupId: step.groupId, appId, group });
          if (endpoint) {
            await queryClient.prefetchQuery({
              ...feedFirstPageQuery(savedKeys.groupFeed(step.groupId), endpoint, token),
              retry: false,
            });
          }
          break;
        }
        case 'comments':
          await queryClient.prefetchQuery({ ...commentsQuery(step.postId, token), retry: false });
          break;
      }
    } catch {
      // A step that fails is left for its screen to load.
    }
    return stillThisSession();
  };

  try {
    for (const step of firstBackgroundSteps({ features })) {
      if (!(await run(step))) return;
      if (step.kind === 'groups') {
        const groups = queryClient.getQueryData<Group[]>(savedKeys.groups(appId));
        for (const groupStep of groupBackgroundSteps(groups)) {
          if (!(await run(groupStep))) return;
        }
      }
    }
    const homePosts = queryClient.getQueryData<any[]>(savedKeys.homeFeed(appId));
    for (const step of commentBackgroundSteps(homePosts)) {
      if (!(await run(step))) return;
    }
  } finally {
    if (running === token && generation === startedIn) running = null;
  }
}

/**
 * At the end or start of a session: a run still going stops before its next step,
 * and the next session loads again at once.
 */
export function resetBackgroundLoad() {
  generation += 1;
  running = null;
  lastRun = null;
}
