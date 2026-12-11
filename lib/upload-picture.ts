import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/**
 * Pictures are made smaller on the phone before they are uploaded.
 *
 * A phone camera's photo is 2 to 5 MB at 4000 pixels or more; the app never
 * shows one wider than about 1080 pixels (1920 full screen). So the app uploads
 * a JPEG no longer than these on its longest side: the upload is quicker, and
 * every member who later sees the picture downloads less. Videos are uploaded
 * as they are. Keep this file identical in both phone apps.
 */

/** A post's photo, an event's picture, a video's thumbnail. */
export const PHOTO_MAX_EDGE = 1600;
/** A profile picture (square: the picker crops it), shown at most 112 points wide. */
export const PROFILE_PICTURE_EDGE = 400;

/** JPEG quality of the smaller copy. */
const JPEG_QUALITY = 0.75;

export type PictureToUpload = {
  /** The file to send: the smaller copy, or the picture as chosen when no copy could be made. */
  uri: string;
  mimeType: string;
  /** For the upload's file name: `jpg` for the smaller copy. */
  extension: string;
};

/**
 * A JPEG copy of a chosen picture no longer than `maxEdge` pixels on its longest
 * side (a smaller picture keeps its size). If the copy cannot be made, the
 * picture is sent as chosen, as the app always did, so a member can still post.
 */
export async function pictureToUpload(
  asset: { uri: string; mimeType?: string | null },
  maxEdge: number
): Promise<PictureToUpload> {
  try {
    // Decoded straight to the smaller size, so a large photo never fills the phone's memory.
    const context = ImageManipulator.manipulate(asset.uri, { maxWidth: maxEdge, maxHeight: maxEdge });
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ compress: JPEG_QUALITY, format: SaveFormat.JPEG });
    context.release();
    image.release();
    return { uri: saved.uri, mimeType: 'image/jpeg', extension: 'jpg' };
  } catch (error) {
    console.warn('Could not make a smaller copy of the picture; sending it as chosen:', error);
    const mimeType = asset.mimeType || 'image/jpeg';
    return { uri: asset.uri, mimeType, extension: mimeType.split('/')[1] || 'jpg' };
  }
}
