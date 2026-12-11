/**
 * Smaller copies of the church's pictures, for the phone.
 *
 * Members' photos, profile pictures, logos and thumbnails are kept in Google
 * Cloud Storage at the size they were uploaded (a feed photo is often 2 to 3 MB,
 * a profile picture shown 40 points wide up to 760 KB). The website's picture
 * resizer (Next.js `/_next/image` on appmychurch.com, run by Vercel) makes a
 * smaller copy on request and keeps it, so the app asks for a copy about as wide
 * as the picture is drawn. components/RemoteImage.tsx loads it, and falls back to
 * the original address when the copy cannot be had.
 *
 * No React Native here, so `npm test` can load it (tests/images.test.mjs).
 * Keep this file identical in both phone apps.
 */

/** The resizer on the website. It resizes only hosts listed in its next.config.mjs `images.remotePatterns`. */
export const RESIZER_URL = 'https://appmychurch.com/_next/image';

/**
 * The widths the resizer accepts: Next.js 14's default `imageSizes` and
 * `deviceSizes`. It refuses any other width, so a width is rounded UP to one of
 * these. Keep in step with the website if its next.config.mjs ever sets its own.
 */
export const RESIZER_WIDTHS = [16, 32, 48, 64, 96, 128, 256, 384, 640, 750, 828, 1080, 1200, 1920, 2048, 3840];

/** The resizer's picture quality (Next.js's default). */
export const RESIZER_QUALITY = 75;

/** Only the app's own two upload buckets go through the resizer; every other address is used as it is. */
const RESIZABLE_PREFIXES = [
  'https://storage.googleapis.com/amc_image_bucket/',
  'https://storage.googleapis.com/amc_video_bucket/',
];

/**
 * The resizer cannot read an iPhone's HEIC photos: it sends them back whole
 * (measured 2026-12-11: a 2.4 MB HEIC came back as the same 2.4 MB), so the app
 * fetches those straight from storage, as before. Older app versions uploaded
 * them; this version uploads JPEG.
 */
const NOT_RESIZABLE = /\.(heic|heif)$/i;

/**
 * Sent with each request to the resizer: it then answers with WebP, about a
 * third smaller than JPEG (measured: 147 KB against 219 KB for one 1080-pixel
 * photo). Every phone the app runs on shows WebP.
 */
export const RESIZER_HEADERS = { Accept: 'image/webp,image/*;q=0.8' };

/** The smallest width the resizer accepts that is at least `width` (its largest, for anything wider). */
export function resizerWidth(width: number): number {
  for (const allowed of RESIZER_WIDTHS) {
    if (allowed >= width) return allowed;
  }
  return RESIZER_WIDTHS[RESIZER_WIDTHS.length - 1];
}

/**
 * The address to load a picture from when it is shown about `width` pixels wide:
 * a resized copy for the app's own uploads; the address unchanged for anything
 * else (another website, a file on the phone, no picture at all).
 */
export function resizedImageUrl(url: string | null | undefined, width: number): string | null | undefined {
  if (!url || !Number.isFinite(width) || width <= 0) return url;
  if (!RESIZABLE_PREFIXES.some((prefix) => url.startsWith(prefix))) return url;
  if (NOT_RESIZABLE.test(url.split(/[?#]/)[0])) return url;
  return `${RESIZER_URL}?url=${encodeURIComponent(url)}&w=${resizerWidth(width)}&q=${RESIZER_QUALITY}`;
}

/**
 * Pixels to ask for a small round or square picture drawn `points` wide (a
 * profile picture, a church's logo, a group's cover): three times the points,
 * sharp on every phone, and never under 128, so a member's picture is one
 * download however small the app draws it (30 to 40 points).
 */
export function smallPictureWidth(points: number): number {
  return Math.max(128, Math.ceil(points * 3));
}

/**
 * Pixels to ask for a picture drawn `points` wide across the screen (a post's
 * photo, an event's picture, a video's thumbnail): 1080 on every phone, so all
 * phones share one copy; twice the points on an iPad, whose screen is wider.
 */
export function widePictureWidth(points: number): number {
  return Math.max(1080, Math.ceil(points * 2));
}

/** Pixels to ask for a photo shown full screen: 1920, or twice the screen's width on an iPad. */
export function fullScreenPictureWidth(points: number): number {
  return Math.max(1920, Math.ceil(points * 2));
}
