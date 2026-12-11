// Saved data: the phone keeps what it loaded, so every screen opens at once
// with what was there last time and then refreshes quietly; the other tabs and
// the comments of Home's first posts load in the background, one at a time.
// These are the rules in lib/saved-data-rules.ts, and the places that must use
// them (who it belongs to, when it is wiped).
//
// Keep this file identical in both phone apps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  BACKGROUND_COMMENTS,
  BACKGROUND_GROUPS,
  SAVED_DATA_MAX_AGE_MS,
  SAVED_DATA_VERSION,
  cleanForSaving,
  commentBackgroundSteps,
  firstBackgroundSteps,
  groupBackgroundSteps,
  isAccessLost,
  isNoConnectionError,
  isSavedKey,
  keepNewest,
  mergeFeedPages,
  ownerOf,
  queriesToRestore,
  savedKeys,
  serializeSavedData,
  shouldRetry,
  shouldSave,
  isRemovedPost,
  withoutPost,
} from "../lib/saved-data-rules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const NOW = Date.UTC(2026, 11, 11, 15, 0, 0);
const HOUR = 60 * 60 * 1000;

/** An axios error as the app sees it: with `response` when the server answered. */
const answered = (status) => Object.assign(new Error(`Request failed with status code ${status}`), {
  isAxiosError: true,
  response: { status, data: {} },
});
const noConnection = () => Object.assign(new Error("Network Error"), {
  isAxiosError: true,
  code: "ERR_NETWORK",
  config: { headers: { Authorization: "Bearer secret-token" } },
});

const saved = (queryKey, data, dataUpdatedAt = NOW - HOUR) => ({
  queryKey,
  queryHash: JSON.stringify(queryKey),
  dehydratedAt: NOW,
  state: { data, dataUpdatedAt, status: "success" },
});

test("every saved thing has a name that says what it is and whose church or group", () => {
  assert.deepEqual(savedKeys.homeFeed("church-1"), ["feed", "home", "church-1"]);
  assert.deepEqual(savedKeys.groupFeed("group-1"), ["feed", "group", "group-1"]);
  assert.deepEqual(savedKeys.videos("church-1", ""), ["videos", "church-1", ""]);
  assert.deepEqual(savedKeys.comments(42), ["comments", "42"], "a post id is the same whether a number or text");
  for (const key of [
    savedKeys.church("c"),
    savedKeys.homeFeed("c"),
    savedKeys.groupFeed("g"),
    savedKeys.events("c"),
    savedKeys.videos("c", "p"),
    savedKeys.playlists("c"),
    savedKeys.groups("c"),
    savedKeys.group("g"),
    savedKeys.notifications("c", "n"),
    savedKeys.unread("n"),
    savedKeys.comments("p"),
    savedKeys.linkPreview("https://example.com"),
  ]) {
    assert.ok(isSavedKey(key), `${key[0]} is saved`);
  }
  assert.equal(isSavedKey(["something-else"]), false);
  assert.equal(isSavedKey(undefined), false);
});

test("saved data belongs to one person in one church", () => {
  assert.equal(ownerOf("user-1", "church-1"), "user-1|church-1");
  assert.notEqual(ownerOf("user-1", "church-1"), ownerOf("user-2", "church-1"));
  assert.notEqual(ownerOf("user-1", "church-1"), ownerOf("user-1", "church-2"));
  assert.equal(ownerOf(null, "church-1"), null, "nobody signed in: nothing is saved");
  assert.equal(ownerOf("user-1", ""), null);
});

test("no internet is told apart from an answer from the server", () => {
  assert.equal(isNoConnectionError(noConnection()), true);
  assert.equal(isNoConnectionError(Object.assign(new Error("timeout"), { code: "ECONNABORTED" })), true);
  assert.equal(isNoConnectionError(answered(500)), false);
  assert.equal(isNoConnectionError(answered(403)), false);
  assert.equal(isNoConnectionError(new Error("something else")), false);
  assert.equal(isNoConnectionError(null), false);
});

test("an answer that says the person may not see it any more hides the saved copy", () => {
  assert.equal(isAccessLost(answered(401)), true, "signed out");
  assert.equal(isAccessLost(answered(403)), true, "not allowed, or a locked church");
  assert.equal(isAccessLost(answered(404)), true, "gone");
  assert.equal(isAccessLost(answered(500)), false, "the server's own trouble");
  assert.equal(isAccessLost(noConnection()), false, "no internet");
});

test("a load is tried again only when trying again can help", () => {
  assert.equal(shouldRetry(0, answered(403)), false);
  assert.equal(shouldRetry(0, answered(404)), false);
  assert.equal(shouldRetry(0, answered(500)), true);
  assert.equal(shouldRetry(1, answered(503)), true);
  assert.equal(shouldRetry(2, answered(503)), false, "twice more at most");
  assert.equal(shouldRetry(0, noConnection()), true);
  assert.equal(shouldRetry(2, noConnection()), false);
  // The phone says it is offline: a try would wait for the connection, and a pull-down
  // spinner with it. It fails now instead; coming back online loads it again.
  assert.equal(shouldRetry(0, noConnection(), false), false);
  assert.equal(shouldRetry(0, answered(500), false), true, "the server answered: it is online after all");
  const savedData = read("../lib/saved-data.ts");
  assert.match(savedData, /retry: \(failureCount, error\) => shouldRetry\(failureCount, error, onlineManager\.isOnline\(\)\)/);
  assert.match(savedData, /refetchOnReconnect: true/);
});

test("what is kept: loaded things, and their copy when a refresh found no internet", () => {
  const query = (queryKey, state) => ({ queryKey, state });
  assert.equal(shouldSave(query(savedKeys.events("c"), { status: "success", data: [] })), true);
  assert.equal(shouldSave(query(savedKeys.events("c"), { status: "pending", data: undefined })), false);
  assert.equal(
    shouldSave(query(savedKeys.events("c"), { status: "error", data: [{ id: 1 }], error: noConnection() })),
    true,
    "offline is when the saved copy matters most"
  );
  assert.equal(
    shouldSave(query(savedKeys.groupFeed("g"), { status: "error", data: [{ id: 1 }], error: answered(403) })),
    false,
    "removed from the group: its posts are not kept"
  );
  assert.equal(shouldSave(query(["somethingElse"], { status: "success", data: 1 })), false);
  assert.equal(
    shouldSave(query(savedKeys.linkPreview("https://x.org"), { status: "success", data: null })),
    false,
    "a link without a preview is asked again next time"
  );
});

test("a saved thing is written without its error, which can hold the sign-in token", () => {
  const query = {
    ...saved(savedKeys.events("c"), [{ id: "e1" }]),
    state: { data: [{ id: "e1" }], dataUpdatedAt: NOW - HOUR, status: "error", error: noConnection(), fetchStatus: "paused" },
  };
  const clean = cleanForSaving(query);
  assert.deepEqual(clean.state.data, [{ id: "e1" }]);
  assert.equal(clean.state.dataUpdatedAt, NOW - HOUR, "when it was loaded is kept, so it refreshes when shown");
  assert.equal(clean.state.status, "success");
  assert.equal(clean.state.fetchStatus, "idle");
  assert.equal(clean.state.error, null);
  assert.ok(!JSON.stringify(clean).includes("secret-token"));
});

test("things that pile up are kept newest first, up to a limit; Home's feed always stays", () => {
  const comments = Array.from({ length: 45 }, (_, i) => saved(savedKeys.comments(`p${i}`), [], NOW - i * 1000));
  const groupFeeds = Array.from({ length: 15 }, (_, i) => saved(savedKeys.groupFeed(`g${i}`), [], NOW - i * 1000));
  const home = saved(savedKeys.homeFeed("c"), [{ id: 1 }], NOW - 10 * HOUR);
  const events = saved(savedKeys.events("c"), []);
  const kept = keepNewest([...comments, ...groupFeeds, home, events]);
  const keptComments = kept.filter((q) => q.queryKey[0] === "comments");
  assert.equal(keptComments.length, 30);
  assert.ok(keptComments.some((q) => q.queryKey[1] === "p0"), "the newest are kept");
  assert.ok(!keptComments.some((q) => q.queryKey[1] === "p44"), "the oldest go");
  assert.equal(kept.filter((q) => q.queryKey[0] === "feed" && q.queryKey[1] === "group").length, 10);
  assert.ok(kept.includes(home), "Home's feed is never pushed out by groups");
  assert.ok(kept.includes(events));
});

test("saved data never grows past what Android can read back; comments go first", () => {
  const big = "x".repeat(400);
  const envelope = {
    version: SAVED_DATA_VERSION,
    owner: "u|c",
    savedAt: NOW,
    queries: [
      saved(savedKeys.homeFeed("c"), [{ id: 1, content: big }]),
      saved(savedKeys.comments("p1"), [{ id: "c1", content: big }]),
      saved(savedKeys.groupFeed("g1"), [{ id: 2, content: big }]),
    ],
  };
  const everything = serializeSavedData(envelope, 100_000);
  assert.ok(everything.includes('"comments"'), "everything fits: everything is written");

  const homeAndGroups = JSON.stringify({ ...envelope, queries: [envelope.queries[0], envelope.queries[2]] }).length;
  const withoutComments = serializeSavedData(envelope, homeAndGroups);
  assert.ok(withoutComments !== null);
  assert.ok(!withoutComments.includes('"comments"'), "comments are the first to go");
  assert.ok(withoutComments.includes('"group"'));

  const homeOnly = JSON.stringify({ ...envelope, queries: [envelope.queries[0]] }).length;
  const justHome = serializeSavedData(envelope, homeOnly);
  assert.ok(justHome.includes('"home"') && !justHome.includes('"group"'));

  assert.equal(serializeSavedData(envelope, 50), null, "nothing is written rather than too much");
});

test("saved data is shown only to its owner, only while recent, only from this version", () => {
  const queries = [saved(savedKeys.homeFeed("c"), [{ id: 1 }])];
  const envelope = { version: SAVED_DATA_VERSION, owner: "u1|c", savedAt: NOW - HOUR, queries };
  assert.deepEqual(queriesToRestore(envelope, "u1|c", NOW), queries);
  assert.equal(queriesToRestore(envelope, "u2|c", NOW), null, "someone else's");
  assert.equal(queriesToRestore(envelope, "u1|other-church", NOW), null, "another church's");
  assert.equal(queriesToRestore({ ...envelope, version: SAVED_DATA_VERSION + 1 }, "u1|c", NOW), null);
  assert.equal(queriesToRestore({ ...envelope, savedAt: NOW - SAVED_DATA_MAX_AGE_MS - 1 }, "u1|c", NOW), null);
  assert.equal(queriesToRestore("not saved data", "u1|c", NOW), null);
  assert.equal(queriesToRestore(null, "u1|c", NOW), null);

  const old = saved(savedKeys.events("c"), [], NOW - SAVED_DATA_MAX_AGE_MS - 1);
  const odd = { queryKey: ["unknown"], queryHash: "x", state: { dataUpdatedAt: NOW } };
  const restored = queriesToRestore({ ...envelope, queries: [...queries, old, odd, null] }, "u1|c", NOW);
  assert.deepEqual(restored, queries, "a thing too old, or not ours, is left out on its own");
});

test("a feed shows each post once, where it first appears", () => {
  const first = [{ id: 3 }, { id: 2 }, { id: 1 }];
  const more = [{ id: "1" }, { id: 0 }];
  assert.deepEqual(mergeFeedPages(first, more), [{ id: 3 }, { id: 2 }, { id: 1 }, { id: 0 }]);
  assert.deepEqual(mergeFeedPages([], more), more);
});

test("a deleted or reported post leaves the saved feed, and nothing else changes", () => {
  const a = { id: 1, content: "Hello", user: { name: "Linda" } };
  const b = { id: "2", content: "Pray for Ruth" };
  const rows = [a, b];
  const after = withoutPost(rows, "1");
  assert.equal(after.length, 2, "the page still counts as full, so the feed keeps loading more below");
  assert.deepEqual(after[0], { id: 1, removedOnThisPhone: true }, "nothing of the post is kept");
  assert.ok(isRemovedPost(after[0]) && !isRemovedPost(after[1]));
  assert.equal(after[1], b, "the other posts are the same objects, so their cards keep their state");
  assert.equal(withoutPost(after, 1), after, "already removed: left as it is");
  assert.equal(withoutPost(rows, 3), rows, "not in this feed: the feed is left as it is");
  assert.equal(withoutPost(undefined, 1), undefined);
  assert.deepEqual(commentBackgroundSteps(after), [], "no comments are loaded for it");
  const hook = read("../hooks/usePaginatedPosts.ts");
  assert.match(hook, /mergeFeedPages\(firstRows, pages\.rows\)\.filter\(\(row\) => !isRemovedPost\(row\)\)/);
  assert.match(hook, /firstRows\.length === pageSize/, "a full page is counted with the marker in it");
  const card = read("../components/PostCard.tsx");
  const forget = card.slice(card.indexOf("const forgetPost"), card.indexOf("const deletePost"));
  assert.match(forget, /if \(feed\.state\.status !== 'success'\) continue;/, "a refused feed is left alone");
  assert.match(forget, /if \(rows === feed\.state\.data\) continue;/, "a feed without the post is not touched");
  assert.match(forget, /setQueryData\(feed\.queryKey, rows, \{ updatedAt: feed\.state\.dataUpdatedAt \}\)/, "and keeps its loaded time");
  assert.doesNotMatch(card, /setQueriesData/);
  assert.equal((card.match(/setPostDeleted\(true\);\n\s*forgetPost\(\);/g) ?? []).length, 2, "on Delete and on Report");
});

test("a post card follows the newer feed, except what the member changed on it", () => {
  const card = read("../components/PostCard.tsx");
  const sync = card.slice(card.indexOf("const shownPostRef"), card.indexOf("const flipReaction"));
  // A reaction the member tapped keeps what they did, even after its request finished.
  assert.match(sync, /const tapped = \(name: string\) => name in reactionBook\.current;/);
  for (const key of ["post:like", "post:heart", "post:pray"]) assert.ok(sync.includes(`if (!tapped('${key}'))`), key);
  assert.match(sync, /if \(!touchedRef\.current\.comments\) \{/);
  assert.match(sync, /if \(!touchedRef\.current\.content && !showEditModal\) setPostContent/);
  // Loading, adding and deleting comments, and saving an edit, all mark the card.
  assert.match(card, /const applyComments = \(rows: any\[\]\) => \{\n    commentsLoadedRef\.current = true;\n    touchedRef\.current\.comments = true;/);
  assert.equal((card.match(/touchedRef\.current\.comments = true;\n\s*set(Comment|Reply)Count\(/g) ?? []).length, 4);
  assert.match(card, /touchedRef\.current\.content = true;\n\s*setPostContent\(editContent\.trim\(\)\);/);
});

test("with no internet and nothing saved, a screen says so instead of 'nothing here'", () => {
  const home = read("../app/(tabs)/index.tsx");
  assert.match(home, /if \(offline && posts\.length === 0\) \{[\s\S]*?<OfflineEmpty onTryAgain=\{reload\} \/>/);
  const group = read("../app/group/[id]/index.tsx");
  assert.match(group, /feedOffline \? \([\s\S]*?<OfflineEmpty onTryAgain=\{reloadFeed\} \/>[\s\S]*?No posts in this group yet\./);
});

test("background loading: Events, Videos, Groups, in that order, only what the church has", () => {
  const all = { events: true, videos: true, groups: true };
  assert.deepEqual(
    firstBackgroundSteps({ features: all }).map((s) => s.kind),
    ["events", "playlists", "videos", "groups"]
  );
  assert.deepEqual(
    firstBackgroundSteps({ features: { events: false, videos: true, groups: false } }).map((s) => s.kind),
    ["playlists", "videos"]
  );
});

test("background loading: the person's own groups, the first few, each with its first posts", () => {
  const groups = [
    { id: "a", membership_state: "active" },
    { id: "b", membership_state: "pending" },
    { id: "c", membership_state: "active" },
    { id: "d" },
    ...Array.from({ length: 10 }, (_, i) => ({ id: `m${i}`, membership_state: "active" })),
  ];
  const steps = groupBackgroundSteps(groups);
  assert.deepEqual(steps.slice(0, 4), [
    { kind: "group", groupId: "a" },
    { kind: "groupFeed", groupId: "a" },
    { kind: "group", groupId: "c" },
    { kind: "groupFeed", groupId: "c" },
  ]);
  assert.equal(steps.length, BACKGROUND_GROUPS * 2, "a group the person is not in is never loaded");
  assert.deepEqual(groupBackgroundSteps(undefined), []);
});

test("background loading: comments of Home's posts that have any, top first", () => {
  const posts = [
    { id: 1, comment: [{ id: "x" }] },
    { id: 2, comment: [] },
    { id: 3 },
    ...Array.from({ length: 20 }, (_, i) => ({ id: 10 + i, comment: [{ id: "y" }] })),
  ];
  const steps = commentBackgroundSteps(posts);
  assert.deepEqual(steps[0], { kind: "comments", postId: "1" });
  assert.ok(!steps.some((s) => s.postId === "2" || s.postId === "3"), "a post without comments needs nothing");
  assert.equal(steps.length, BACKGROUND_COMMENTS);
});

test("every way a session ends or starts wipes the saved data", () => {
  const auth = read("../context/AuthContext.tsx");
  const clear = auth.slice(auth.indexOf("const clearStoredAuth"), auth.indexOf("const applyChurch"));
  assert.match(clear, /await wipeSavedData\(\)/, "Log out, Delete Account and a refused sign-in all end here");
  const begin = auth.slice(auth.indexOf("const beginSession"), auth.indexOf("const login ="));
  assert.match(begin, /await wipeSavedData\(\)/, "signing in to a church starts with nothing saved");
  assert.match(begin, /startSaving\(owner\)/);
  assert.match(auth, /restoreSavedData\(owner\)/, "launch restores only the owner's data");
  assert.match(auth, /logout = async[\s\S]*?await clearStoredAuth\(\)/);
});

test("the saving uses these rules, and link previews are not kept outside it", () => {
  const savedData = read("../lib/saved-data.ts");
  assert.match(savedData, /shouldDehydrateQuery: \(query\) => shouldSave\(query\)/);
  assert.match(savedData, /map\(cleanForSaving\)/);
  assert.match(savedData, /queriesToRestore\(/);
  const card = read("../components/PostCard.tsx");
  assert.doesNotMatch(card, /new Map</, "no second cache of link previews in the card");
  assert.match(card, /savedKeys\.comments\(post\.id\)/);
});

test("notifications are never loaded ahead: asking for the list marks them all read", () => {
  // The server's unread count answers 0 when it could not check, so "nothing unread"
  // cannot be known for sure. The list waits until the member opens it.
  const background = read("../lib/background-load.ts");
  assert.doesNotMatch(background, /notificationsQuery|\/notifications/);
  const screen = read("../app/notifications.tsx");
  assert.match(screen, /refetchOnMount: 'always'/, "read every time the screen opens, as before");
});

test("a background run stops the moment a session ends or starts", () => {
  const background = read("../lib/background-load.ts");
  assert.match(background, /export function resetBackgroundLoad\(\) \{\n  generation \+= 1;/);
  assert.match(background, /const stillThisSession = \(\) => generation === startedIn && isCurrent\(\);/);
  assert.match(background, /if \(!stillThisSession\(\) \|\| !onlineManager\.isOnline\(\)\) return false;/);
});
