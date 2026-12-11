import React, { useState } from 'react';
import type { StyleProp } from 'react-native';
import { Image, type ImageContentFit, type ImageLoadEventData, type ImageStyle } from 'expo-image';
import { RESIZER_HEADERS, resizedImageUrl } from '../lib/images';

/**
 * A picture from the internet: a member's photo, a profile picture, a church's
 * logo, a group's cover, an event's picture, a video's thumbnail. Every remote
 * picture in the app goes through this. Keep this file identical in both phone
 * apps (app-my-church-global and amc-central-community-church).
 *
 * It asks the website's resizer for a copy about `width` pixels wide
 * (lib/images.ts) and keeps what it loaded on the phone, in memory and on disk,
 * so a picture downloads once, small. When the copy cannot be had (the
 * resizer refusing, failing or out of its monthly allowance), it loads the
 * original address instead, as the app always did.
 *
 * The app's own artwork (`require('../assets/...')`, such as the praying hands)
 * keeps React Native's `Image`, and is never recoloured with `tintColor`.
 */

/** Originals whose resized copy failed once already: after that the app goes straight to the original. */
const resizeFailed = new Set<string>();

export function RemoteImage({
  uri,
  width,
  previewWidth,
  style,
  contentFit = 'cover',
  onLoad,
  accessibilityLabel,
}: {
  /** The picture's address as the server sent it (a file on the phone is shown as it is). */
  uri: string;
  /** How many pixels wide to ask for (lib/images.ts rounds it up to a width the resizer accepts). */
  width: number;
  /**
   * The width of a smaller copy the phone may already have (the post's photo, when the
   * same photo opens full screen): shown at once while this larger copy loads.
   */
  previewWidth?: number;
  style?: StyleProp<ImageStyle>;
  contentFit?: ImageContentFit;
  /** Called with the picture's size once it has loaded. */
  onLoad?: (event: ImageLoadEventData) => void;
  accessibilityLabel?: string;
}) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const resized = resizedImageUrl(uri, width);
  const original = !resized || resized === uri || failedUri === uri || resizeFailed.has(uri);
  const preview = !original && previewWidth ? resizedImageUrl(uri, previewWidth) : null;

  return (
    <Image
      source={original ? { uri } : { uri: resized, headers: RESIZER_HEADERS }}
      placeholder={preview ? { uri: preview, headers: RESIZER_HEADERS } : undefined}
      placeholderContentFit={contentFit}
      style={style}
      contentFit={contentFit}
      cachePolicy="memory-disk"
      recyclingKey={uri}
      onLoad={onLoad}
      onError={() => {
        if (original) return;
        resizeFailed.add(uri);
        setFailedUri(uri);
      }}
      accessible={Boolean(accessibilityLabel)}
      accessibilityLabel={accessibilityLabel}
    />
  );
}
