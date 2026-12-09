// A Home-feed post made by the Videos screen opens its picture in the video's
// external link; every other post keeps opening its picture full screen. The
// tab bar reads Home, Videos, Events, Groups, Give in both phone apps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { videoLinkOfPost } from "../lib/post-video-link.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const layout = read("../app/(tabs)/_layout.tsx");
const card = read("../components/PostCard.tsx");

test("the tab order is Home, Videos, Events, Groups, Give", () => {
  const order = [...layout.matchAll(/name="(index|videos|events|groups|give)"/g)].map((match) => match[1]);
  assert.deepEqual(order, ["index", "videos", "events", "groups", "give"]);
});

test("only an http(s) link the server sent is opened from the picture", () => {
  assert.equal(videoLinkOfPost({ video_link: "https://youtu.be/abc123" }), "https://youtu.be/abc123");
  assert.equal(videoLinkOfPost({ video_link: "  http://example.org/v/1  " }), "http://example.org/v/1");
  assert.equal(videoLinkOfPost({ video_link: "javascript:alert(1)" }), null);
  assert.equal(videoLinkOfPost({ video_link: null }), null);
  assert.equal(videoLinkOfPost({}), null);
});

test("the post image has the same link behavior as the Videos screen", () => {
  assert.match(card, /videoLinkOfPost\(post\)/);
  assert.match(card, /openExternalLink\(videoLink\)/);
  assert.match(card, /accessibilityRole=\{videoLink \? 'link' : 'button'\}/);
  assert.match(card, /videoLinkOverlay/);
});