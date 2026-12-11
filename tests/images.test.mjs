// Small pictures, kept on the phone. The app asks the website's resizer
// (https://appmychurch.com/_next/image) for a copy of each upload about as wide
// as it is drawn, falls back to the original when that fails, shrinks photos
// before uploading them, and loads a feed video only when "Play video" is tapped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  RESIZER_HEADERS,
  RESIZER_WIDTHS,
  fullScreenPictureWidth,
  resizedImageUrl,
  resizerWidth,
  smallPictureWidth,
  widePictureWidth,
} from "../lib/images.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const photo = "https://storage.googleapis.com/amc_image_bucket/7f1c2d3e-1765400000000-0.jpg";
const resizerAddress = (url, width) =>
  `https://appmychurch.com/_next/image?url=${encodeURIComponent(url)}&w=${width}&q=75`;

test("an upload in either bucket is fetched through the resizer", () => {
  assert.equal(resizedImageUrl(photo, 1080), resizerAddress(photo, 1080));
  const thumb = "https://storage.googleapis.com/amc_video_bucket/7f1c2d3e-video-thumb-1765400000000.png";
  assert.equal(resizedImageUrl(thumb, 1080), resizerAddress(thumb, 1080));
});

test("the whole address is passed, encoded, so nothing in it is lost", () => {
  const odd = "https://storage.googleapis.com/amc_image_bucket/a b&c=d?e#f.jpg";
  const resized = resizedImageUrl(odd, 640);
  const asked = new URL(resized);
  assert.equal(asked.origin + asked.pathname, "https://appmychurch.com/_next/image");
  assert.equal(asked.searchParams.get("url"), odd);
  assert.equal(asked.searchParams.get("w"), "640");
  assert.equal(asked.searchParams.get("q"), "75");
});

test("a width is rounded up to one the resizer accepts", () => {
  assert.equal(resizerWidth(1), 16);
  assert.equal(resizerWidth(120), 128);
  assert.equal(resizerWidth(128), 128);
  assert.equal(resizerWidth(129), 256);
  assert.equal(resizerWidth(1080), 1080);
  assert.equal(resizerWidth(1081), 1200);
  assert.equal(resizerWidth(9000), 3840);
  for (let width = 1; width <= 4000; width += 1) {
    const asked = resizerWidth(width);
    assert.ok(RESIZER_WIDTHS.includes(asked), `${width} -> ${asked}`);
    assert.ok(asked >= Math.min(width, 3840), `${width} -> ${asked} is too small`);
  }
  assert.equal(new URL(resizedImageUrl(photo, 1000)).searchParams.get("w"), "1080");
});

test("those are exactly the widths Next.js 14 accepts by default", () => {
  // next.config.mjs on the website sets no imageSizes or deviceSizes of its own.
  assert.deepEqual(RESIZER_WIDTHS, [16, 32, 48, 64, 96, 128, 256, 384, 640, 750, 828, 1080, 1200, 1920, 2048, 3840]);
});

test("every other address is used as it is", () => {
  for (const url of [
    "https://appmychurch.com/appuser/content.jpg",
    "https://storage.googleapis.com/some_other_bucket/a.jpg",
    "http://storage.googleapis.com/amc_image_bucket/a.jpg",
    "https://storage.googleapis.com.example.com/amc_image_bucket/a.jpg",
    "https://example.com/?u=https://storage.googleapis.com/amc_image_bucket/a.jpg",
    "file:///var/mobile/Containers/Data/ImagePicker/a.jpg",
    // The resizer sends HEIC back whole, so it is fetched straight from storage.
    "https://storage.googleapis.com/amc_image_bucket/7f1c2d3e-1700000000000-0.heic",
    "https://storage.googleapis.com/amc_image_bucket/7f1c2d3e-1700000000000-0.HEIF",
    "data:image/png;base64,iVBORw0KGgo=",
    "",
  ]) {
    assert.equal(resizedImageUrl(url, 1080), url);
  }
  assert.equal(resizedImageUrl(null, 1080), null);
  assert.equal(resizedImageUrl(undefined, 1080), undefined);
});

test("the resizer is asked for WebP", () => {
  assert.deepEqual(RESIZER_HEADERS, { Accept: "image/webp,image/*;q=0.8" });
});

test("a width that is not a positive number leaves the address as it is", () => {
  for (const width of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(resizedImageUrl(photo, width), photo);
  }
});

test("a profile picture is one download however small it is drawn", () => {
  for (const points of [30, 36, 40]) assert.equal(resizerWidth(smallPictureWidth(points)), 128);
  assert.equal(resizerWidth(smallPictureWidth(52)), 256);
  assert.equal(resizerWidth(smallPictureWidth(112)), 384);
});

test("every phone asks for the same photo width; an iPad asks for more", () => {
  for (const points of [320, 361, 398, 430]) {
    assert.equal(resizerWidth(widePictureWidth(points)), 1080);
    assert.equal(resizerWidth(fullScreenPictureWidth(points + 32)), 1920);
  }
  assert.equal(resizerWidth(widePictureWidth(800)), 1920);
  assert.equal(resizerWidth(fullScreenPictureWidth(1024)), 2048);
});

test("remote pictures go through RemoteImage, which falls back to the original", () => {
  const remote = read("../components/RemoteImage.tsx");
  assert.match(remote, /resizedImageUrl\(uri, width\)/);
  assert.match(remote, /cachePolicy="memory-disk"/);
  assert.match(remote, /source=\{original \? \{ uri \} : \{ uri: resized, headers: RESIZER_HEADERS \}\}/);
  assert.match(remote, /onError=\{\(\) => \{\s*if \(original\) return;\s*resizeFailed\.add\(uri\);\s*setFailedUri\(uri\);/);

  const ui = read("../components/ui.tsx");
  assert.doesNotMatch(ui, /<Image\b/);
  assert.equal((ui.match(/<RemoteImage\b/g) ?? []).length, 2, "Avatar and Tile");

  for (const file of [
    "../components/PostCard.tsx",
    "../components/EventDetailSheet.tsx",
    "../components/EventFormSheet.tsx",
    "../app/(tabs)/videos.tsx",
  ]) {
    const code = read(file);
    assert.match(code, /<RemoteImage\b/, file);
    // React Native's Image is left only for the app's own artwork and for a picture just chosen on the phone.
    for (const [tag] of code.matchAll(/<Image\b[^>]*>/gs)) {
      assert.match(tag, /source=\{(isPrayed|prayed) \?|uri: (asset|thumbnailAsset)\.uri/, `${file}: ${tag}`);
    }
  }
});

test("a post's photo takes its shape from the photo itself, with no second request", () => {
  const card = read("../components/PostCard.tsx");
  assert.doesNotMatch(card, /Image\.getSize/);
  assert.match(card, /onLoad=\{\(event\) => rememberPhotoRatio\(item\.media_url, event\.source\.width, event\.source\.height\)\}/);
});

test("a feed video loads only after Play video is tapped", () => {
  const card = read("../components/PostCard.tsx");
  const start = card.indexOf("function InlinePostVideo(");
  const playing = card.indexOf("function PlayingPostVideo(");
  assert.ok(start >= 0 && playing > start);
  const box = card.slice(start, playing);
  assert.match(box, /<Button label="Play video"/);
  assert.doesNotMatch(box, /useVideoPlayer/);
  assert.match(box, /if \(started\) return <PlayingPostVideo uri=\{uri\} style=\{style\} \/>;/);
  assert.equal((card.match(/useVideoPlayer\(/g) ?? []).length, 1, "one player, in PlayingPostVideo");
});

test("the Videos tab asks for its list once when it opens", () => {
  // The first page is one saved list per playlist (lib/server-data.ts `videosQuery`): it is
  // asked for once, when the tab opens or another playlist is picked, and never by an effect.
  const videos = read("../app/(tabs)/videos.tsx");
  assert.equal((videos.match(/useQuery\(\{ \.\.\.videosQuery\(appId, token, selectedPlaylistId\), enabled: signedIn \}\)/g) ?? []).length, 1);
  assert.equal((videos.match(/useQuery\(\{ \.\.\.playlistsQuery\(appId, token\), enabled: signedIn \}\)/g) ?? []).length, 1);
  const effects = [...videos.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\}, \[([^\]]*)\]\);/g)];
  assert.ok(!effects.some(([, body]) => /videosQuery|fetchVideosPage|refetch\(/.test(body)), "no effect loads the list");
});

test("photos are made smaller before they are uploaded; the names stay as the server needs", () => {
  const helper = read("../lib/upload-picture.ts");
  assert.match(helper, /export const PHOTO_MAX_EDGE = 1600;/);
  assert.match(helper, /export const PROFILE_PICTURE_EDGE = 400;/);
  assert.match(helper, /ImageManipulator\.manipulate\(asset\.uri, \{ maxWidth: maxEdge, maxHeight: maxEdge \}\)/);
  assert.match(helper, /format: SaveFormat\.JPEG/);
  assert.match(helper, /return \{ uri: saved\.uri, mimeType: 'image\/jpeg', extension: 'jpg' \};/);

  const uploads = [
    ["../app/create-post.tsx", "PHOTO_MAX_EDGE", /const fileName = `\$\{user\?\.id \|\| 'church-user'\}-\$\{Date\.now\(\)\}-\$\{index\}\.\$\{extension\}`;/],
    ["../app/profile.tsx", "PROFILE_PICTURE_EDGE", /const fileName = `\$\{user\?\.id \|\| 'church-user'\}-\$\{Date\.now\(\)\}\.\$\{extension\}`;/],
    ["../components/EventFormSheet.tsx", "PHOTO_MAX_EDGE", /const fileName = `\$\{userId \|\| 'church-user'\}-event-\$\{Date\.now\(\)\}\.\$\{extension\}`;/],
    ["../app/(tabs)/videos.tsx", "PHOTO_MAX_EDGE", /const fileName = `\$\{user\?\.id \|\| 'church-user'\}-video-thumb-\$\{Date\.now\(\)\}\.\$\{extension\}`;/],
  ];
  for (const [file, edge, name] of uploads) {
    const code = read(file);
    assert.match(code, new RegExp(`await pictureToUpload\\((asset|thumbnailAsset), ${edge}\\)`), file);
    assert.match(code, name, file);
    // The file sent is the smaller copy, with the type that matches it.
    assert.match(code, /fetch\((picture\.uri|file\.uploadUri)\)/, file);
    assert.doesNotMatch(code, /fetch\((asset|thumbnailAsset|file\.asset)\.uri\)/, file);
  }
  // A video is uploaded as it is.
  assert.match(read("../app/create-post.tsx"), /const picture = isVideo \? null : await pictureToUpload\(asset, PHOTO_MAX_EDGE\);/);
});
