/**
 * The external video a Home-feed post's picture opens.
 *
 * A video added on the Videos screen also creates a Home post with the video's
 * thumbnail. The server finds that video and sends its link as `video_link` on
 * the post. An older server sends nothing, and an ordinary post must keep its
 * picture opening full screen.
 */
export function videoLinkOfPost(post: any): string | null {
  const link = typeof post?.video_link === 'string' ? post.video_link.trim() : '';
  return /^https?:\/\//i.test(link) ? link : null;
}