import React, { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View, Text, Image, TouchableOpacity, Pressable, Modal, FlatList, TextInput, Platform, Keyboard, Dimensions, Linking, ActivityIndicator } from 'react-native';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { VideoView, useVideoPlayer } from 'expo-video';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import axios from 'axios';
import { useQueryClient } from '@tanstack/react-query';
import { Avatar, Button, CircleButton } from './ui';
import { OfflineNotice } from './OfflineNotice';
import { RemoteImage } from './RemoteImage';
import { themedStyles, useAccent } from '../lib/churchColor';
import { fullScreenPictureWidth, widePictureWidth } from '../lib/images';
import { CARD_GAP, colors, GUTTER, radius, TAP } from '../lib/theme';
import { ReactionBook, setReactionInThread, toggleReaction } from '../lib/reactions';
import { videoLinkOfPost } from '../lib/post-video-link';
import { isNoConnectionError, savedKeys, withoutPost } from '../lib/saved-data-rules';
import { commentsQuery, hostOf, linkPreviewQuery, type LinkPreviewData } from '../lib/server-data';

// The app's own praying-hands artwork, already trimmed, sized and coloured
// (made from assets/prayingHand*.png). They are NOT recoloured with `tintColor`:
// on iPhone the icon vanished when a tinted image changed, and never drew at all
// in the comments sheet.
const prayOutline = require('../assets/pray-outline-ink.png');
const prayOutlineSmall = require('../assets/pray-outline-muted.png');
const prayFilled = require('../assets/pray-filled-gold.png');

interface PostCardProps {
  post: any;
  userId: string;
  token: string;
  isAdmin?: boolean;
  initialOpenComments?: boolean;
  initialFocusCommentId?: string | null;
}

const API_URL = 'https://appmychurch.com/api/v1';
const SCREEN_WIDTH = Dimensions.get('window').width;
/** A post is a card with side margins, so its photos and videos are narrower than the screen. */
const MEDIA_WIDTH = SCREEN_WIDTH - GUTTER * 2;
/** A very tall or very wide photo would make one post fill the screen, so it is letterboxed instead. */
const clampAspectRatio = (ratio: number) => Math.min(Math.max(ratio, 0.8), 2.2);
/** Pixels to ask for: a post's photo (1080 on a phone), and the same photo full screen. */
const POST_PHOTO_PIXELS = widePictureWidth(MEDIA_WIDTH);
const FULL_SCREEN_PHOTO_PIXELS = fullScreenPictureWidth(SCREEN_WIDTH);

type CommentReaction = 'like' | 'heart' | 'pray';
/** Where the API keeps each reaction on a comment or a reply. */
const COMMENT_REACTION_FIELD: Record<CommentReaction, string> = {
  like: 'comment_likes',
  heart: 'comment_hearts',
  pray: 'comment_praying',
};

const formatTimeDifference = (dateStr: string) => {
  const now = new Date();
  const date = new Date(dateStr);
  const diffMs = now.getTime() - date.getTime();
  const diffSeconds = Math.floor(diffMs / 1000);
  if (diffSeconds < 60) return 'Just now';
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d`;
  const diffMonths = Math.floor(diffDays / 30);
  return `${diffMonths}mo`;
};

// Strip HTML tags from comment content
const stripHtml = (html: string) => {
  if (!html) return '';
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
};

const URL_REGEX = /((https?:\/\/|www\.)[^\s]+)/i;

const extractFirstUrl = (text: string) => {
  if (!text) return null;
  const match = text.match(URL_REGEX);
  if (!match?.[0]) return null;
  const rawUrl = match[0].trim();
  return /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
};

// Link previews are kept with the rest of the saved data (lib/server-data.ts
// `linkPreviewQuery`): Microlink allows only so many a day, so one is asked for
// once a week, not on every start of the app.
const getHostFromUrl = hostOf;

/** How many replies a post's comments hold, from what the feed sends for each comment. */
const countReplies = (postComments: any[]) =>
  postComments.reduce((sum: number, item: any) => {
    if (typeof item?._count?.replies === 'number') return sum + item._count.replies;
    if (Array.isArray(item?.replies)) return sum + item.replies.length;
    return item?.parentId ? sum + 1 : sum;
  }, 0);

/**
 * A video in a post. Nothing downloads until the member asks: the box shows a
 * "Play video" button, in words, and only that tap creates the player and
 * starts it. (Every video in the feed used to start loading as soon as its
 * post was drawn.)
 */
function InlinePostVideo({ uri, style }: { uri: string; style: any }) {
  const styles = useStyles();
  const [started, setStarted] = useState(false);
  if (started) return <PlayingPostVideo uri={uri} style={style} />;
  return (
    <View style={[style, styles.videoStart]}>
      <Button label="Play video" icon="play" kind="plain" onPress={() => setStarted(true)} />
    </View>
  );
}

/** The player, made only after "Play video" is tapped. It is let go when the post scrolls away. */
function PlayingPostVideo({ uri, style }: { uri: string; style: any }) {
  const player = useVideoPlayer(uri, (player) => {
    player.loop = false;
    player.play();
  });

  return <VideoView player={player} style={style} contentFit="contain" nativeControls />;
}


export const PostCard: React.FC<PostCardProps> = ({
  post,
  userId,
  token,
  isAdmin = false,
  initialOpenComments = false,
  initialFocusCommentId = null,
}) => {
  const accent = useAccent();
  const styles = useStyles();
  const queryClient = useQueryClient();
  const initialPostComments = Array.isArray(post.comment) ? post.comment : [];
  const initialReplyCount = countReplies(initialPostComments);
  const [liked, setLiked] = useState(post.likes?.some((l: any) => l.church_userId === userId) || false);
  const [hearted, setHearted] = useState(post.post_heart?.some((h: any) => h.church_userId === userId) || false);
  const [prayed, setPrayed] = useState(post.post_praying?.some((p: any) => p.church_userId === userId) || false);
  const [likeCount, setLikeCount] = useState(post.likes?.length || 0);
  const [heartCount, setHeartCount] = useState(post.post_heart?.length || 0);
  const [prayCount, setPrayCount] = useState(post.post_praying?.length || 0);
  const [commentCount, setCommentCount] = useState<number>(post.comment?.length || 0);
  const [replyCount, setReplyCount] = useState<number>(initialReplyCount);
  const [postContent, setPostContent] = useState(stripHtml(post.content || ''));
  const [postDeleted, setPostDeleted] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState<any[]>([]);
  const [newComment, setNewComment] = useState('');
  const [loadingComments, setLoadingComments] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [replyingToCommentId, setReplyingToCommentId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [showEditModal, setShowEditModal] = useState(false);
  const [editContent, setEditContent] = useState(stripHtml(post.content || ''));
  const [showEditCommentModal, setShowEditCommentModal] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editCommentContent, setEditCommentContent] = useState('');
  const [editCommentLabel, setEditCommentLabel] = useState<'Comment' | 'Reply'>('Comment');
  const [showReplyThread, setShowReplyThread] = useState(false);
  const [activeParentComment, setActiveParentComment] = useState<any>(null);
  const [loadingReplies, setLoadingReplies] = useState(false);
  const [postImageAspectRatio, setPostImageAspectRatio] = useState(4 / 3);
  /** Each photo's width / height, learnt as it loads. */
  const [photoRatios, setPhotoRatios] = useState<Record<string, number>>({});
  const [activeMediaIndex, setActiveMediaIndex] = useState(0);
  const [viewerVisible, setViewerVisible] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  /** No internet while the comments opened: what shows is what was saved, or nothing. */
  const [commentsOffline, setCommentsOffline] = useState(false);
  const [linkPreview, setLinkPreview] = useState<LinkPreviewData | null>(() => {
    const url = extractFirstUrl(stripHtml(post.content || ''));
    return url ? queryClient.getQueryData<LinkPreviewData | null>(savedKeys.linkPreview(url)) ?? null : null;
  });
  const [linkPreviewLoading, setLinkPreviewLoading] = useState(false);
  const commentsListRef = useRef<FlatList<any>>(null);
  const galleryRef = useRef<FlatList<any>>(null);
  const fullscreenRef = useRef<FlatList<any>>(null);
  const autoOpenedRef = useRef(false);
  // The comments on screen came from the server or the saved copy (not the empty list
  // the card starts with), so changes to them may be saved.
  const commentsLoadedRef = useRef(false);
  const insets = useSafeAreaInsets();

  const headers = { Authorization: `Bearer ${token}` };
  const mediaItems = (post?.post_media || []).filter((m: any) => m?.media_url);
  const imageMedia = mediaItems.filter(
    (m: any) => !m?.media_type || String(m.media_type).startsWith('image/')
  );
  const activeMedia = mediaItems[activeMediaIndex];
  const activeImageUrl =
    activeMedia?.media_url &&
    (!activeMedia?.media_type || String(activeMedia.media_type).startsWith('image/'))
      ? activeMedia.media_url
      : undefined;
  // A post the Videos screen made opens its picture in the video's own link.
  // Every other post keeps opening its pictures full screen.
  const videoLink = videoLinkOfPost(post);

  // The gallery takes the shape of the photo in view once that photo has loaded
  // (4:3 until then). The size comes with the photo itself: no second request.
  const activePhotoRatio = activeImageUrl ? photoRatios[activeImageUrl] : undefined;
  useEffect(() => {
    if (activePhotoRatio) setPostImageAspectRatio(activePhotoRatio);
  }, [activePhotoRatio]);

  const rememberPhotoRatio = (url: string, width: number, height: number) => {
    if (!(width > 0 && height > 0)) return;
    const ratio = width / height;
    setPhotoRatios((prev) => (prev[url] === ratio ? prev : { ...prev, [url]: ratio }));
  };

  useEffect(() => {
    if (!viewerVisible) return;
    const id = setTimeout(() => {
      fullscreenRef.current?.scrollToIndex({ index: viewerIndex, animated: false });
    }, 0);
    return () => clearTimeout(id);
  }, [viewerVisible, viewerIndex]);

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvt, (event) => {
      const h = event.endCoordinates?.height || 0;
      setKeyboardHeight(h);
    });
    const hideSub = Keyboard.addListener(hideEvt, () => setKeyboardHeight(0));

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  /**
   * Like, love and pray all work the same way: the icon and the count change the
   * moment they are tapped, and the server is told in the background. The rule
   * (one request at a time, the last tap wins, nobody counts twice) is in
   * lib/reactions.ts.
   */
  const reactionBook = useRef<ReactionBook>({});

  /**
   * What the member changed on this card: its comments (loaded, added or deleted) and
   * its words (edited). Reactions they tapped are in `reactionBook`.
   */
  const touchedRef = useRef({ comments: false, content: false });

  /**
   * The feed shows the saved copy of a post first and the server's a moment later.
   * The card takes the newer counts, words and comment numbers when they come, so
   * yesterday's likes do not stay on screen. Whatever the member changed on the card
   * keeps what they did from then on: a feed answer sent before their tap could
   * otherwise undo it.
   */
  const shownPostRef = useRef(post);
  useEffect(() => {
    if (shownPostRef.current === post) return;
    shownPostRef.current = post;
    const tapped = (name: string) => name in reactionBook.current;
    if (!tapped('post:like')) {
      setLiked(post.likes?.some((l: any) => l.church_userId === userId) || false);
      setLikeCount(post.likes?.length || 0);
    }
    if (!tapped('post:heart')) {
      setHearted(post.post_heart?.some((h: any) => h.church_userId === userId) || false);
      setHeartCount(post.post_heart?.length || 0);
    }
    if (!tapped('post:pray')) {
      setPrayed(post.post_praying?.some((p: any) => p.church_userId === userId) || false);
      setPrayCount(post.post_praying?.length || 0);
    }
    if (!touchedRef.current.comments) {
      const postComments = Array.isArray(post.comment) ? post.comment : [];
      setCommentCount(postComments.length);
      setReplyCount(countReplies(postComments));
    }
    if (!touchedRef.current.content && !showEditModal) setPostContent(stripHtml(post.content || ''));
  }, [post, userId, showEditModal]);

  const flipReaction = (key: string, shown: boolean, endpoint: string, show: (on: boolean) => void) =>
    toggleReaction(
      reactionBook.current,
      key,
      shown,
      {
        add: () => axios.post(endpoint, {}, { headers }),
        remove: () =>
          axios.delete(endpoint, { headers }).catch((error: any) => {
            // "Not found" means it is already off, which is what was asked for.
            if (error?.response?.status !== 404) throw error;
          }),
      },
      show
    );

  const handleLike = () =>
    flipReaction('post:like', liked, `${API_URL}/posts/${post.id}/like`, (on) => {
      setLiked(on);
      setLikeCount((c: number) => Math.max(0, c + (on ? 1 : -1)));
    });

  const handleHeart = () =>
    flipReaction('post:heart', hearted, `${API_URL}/posts/${post.id}/heart`, (on) => {
      setHearted(on);
      setHeartCount((c: number) => Math.max(0, c + (on ? 1 : -1)));
    });

  const handlePray = () =>
    flipReaction('post:pray', prayed, `${API_URL}/posts/${post.id}/pray`, (on) => {
      setPrayed(on);
      setPrayCount((c: number) => Math.max(0, c + (on ? 1 : -1)));
    });

  /** Like, love or pray on a comment or a reply. */
  const toggleCommentReaction = (item: any, kind: CommentReaction) => {
    const field = COMMENT_REACTION_FIELD[kind];
    const mine = !!item[field]?.some((r: any) => r.church_userId === userId);
    flipReaction(
      `comment:${item.id}:${kind}`,
      mine,
      `${API_URL}/posts/${post.id}/comments/${item.id}/${kind}`,
      (on) => {
        // A reply is held in two places (the comments list and the open reply thread), so both change.
        const change = (comment: any) => setReactionInThread(comment, item.id, field, userId, on);
        setComments((prev) => prev.map(change));
        setActiveParentComment((prev: any) => (prev ? change(prev) : prev));
      }
    );
  };

  const openReplyThread = (comment: any) => {
    setActiveParentComment(comment);
    setShowReplyThread(true);
  };

  /** Shows a list of comments (with their replies) and the counts that go with it. */
  const applyComments = (rows: any[]) => {
    commentsLoadedRef.current = true;
    touchedRef.current.comments = true;
    setComments(rows);
    setCommentCount(rows.length);
    const totalReplies = rows.reduce(
      (sum: number, row: any) => sum + (Array.isArray(row?.replies) ? row.replies.length : 0),
      0
    );
    setReplyCount(totalReplies);
  };

  /**
   * The comments open at once with the saved copy (loaded in the background for the
   * first Home posts, or saved the last time they were open) and refresh quietly.
   * Replies come in the same answer, so a reply thread opens at once too.
   */
  const openComments = async () => {
    setShowReplyThread(false);
    setActiveParentComment(null);
    setReplyText('');
    setShowComments(true);
    setCommentsOffline(false);
    const saved = queryClient.getQueryData<any[]>(savedKeys.comments(post.id));
    if (Array.isArray(saved)) applyComments(saved);
    // A post the feed says has no comments shows "No comments yet" at once, not a spinner.
    const knownEmpty = !Array.isArray(saved) && Array.isArray(post.comment) && post.comment.length === 0;
    setLoadingComments(!Array.isArray(saved) && !knownEmpty);
    try {
      // One try, as before: with no internet it fails at once and the sheet says so,
      // instead of a spinner waiting for the connection.
      const rows = await queryClient.fetchQuery({ ...commentsQuery(String(post.id), token), staleTime: 0, retry: false });
      applyComments(rows);
    } catch (e) {
      if (isNoConnectionError(e)) setCommentsOffline(true);
      else console.error(e);
    } finally {
      setLoadingComments(false);
    }
  };

  // Comments changed on this phone (a new comment, a reaction, an edit, a deletion):
  // the saved copy changes with them, so the next opening shows them.
  useEffect(() => {
    if (!commentsLoadedRef.current) return;
    queryClient.setQueryData(savedKeys.comments(post.id), comments);
  }, [comments, post.id, queryClient]);

  useEffect(() => {
    if (initialOpenComments && !autoOpenedRef.current) {
      autoOpenedRef.current = true;
      openComments();
    }
  }, [initialOpenComments]);

  useEffect(() => {
    if (!initialFocusCommentId || comments.length === 0) return;
    const idx = comments.findIndex((c) => c.id === initialFocusCommentId);
    if (idx >= 0) {
      setTimeout(() => {
        commentsListRef.current?.scrollToIndex({ index: idx, animated: true });
      }, 150);
    }
  }, [initialFocusCommentId, comments]);

  const sendComment = async (parentId?: string) => {
    if (isSubmittingComment) return;
    const draft = parentId ? replyText : newComment;
    if (!draft.trim()) return;
    setIsSubmittingComment(true);
    try {
      const res = await axios.post(
        `${API_URL}/posts/${post.id}/comments`,
        { content: draft, parentId: parentId || null },
        { headers }
      );

      if (parentId) {
        setComments((prev) =>
          prev.map((comment) => {
            if (comment.id !== parentId) return comment;
            const nextReplies = [...(comment.replies || []), res.data];
            return {
              ...comment,
              replies: nextReplies,
              _count: { ...(comment._count || {}), replies: nextReplies.length },
            };
          })
        );
        setActiveParentComment((prev: any) => {
          if (!prev || prev.id !== parentId) return prev;
          const nextReplies = [...(prev.replies || []), res.data];
          return {
            ...prev,
            replies: nextReplies,
            _count: { ...(prev._count || {}), replies: nextReplies.length },
          };
        });
        setReplyText('');
        setReplyingToCommentId(null);
        touchedRef.current.comments = true;
        setReplyCount((c) => c + 1);
      } else {
        setComments((prev) => [...prev, { ...res.data, replies: [], _count: { replies: 0 } }]);
        setNewComment('');
        touchedRef.current.comments = true;
        setCommentCount((c) => c + 1);
      }
    } catch (e) { console.error(e); }
    finally { setIsSubmittingComment(false); }
  };

  const handleSendPress = () => {
    const parentCommentId = showReplyThread ? activeParentComment?.id : undefined;
    sendComment(parentCommentId);
  };

  const isLong = postContent.length > 150;
  const displayContent = expanded || !isLong ? postContent : `${postContent.substring(0, 150)}...`;
  const sharedUrl = extractFirstUrl(postContent);
  const sharedHost = sharedUrl ? getHostFromUrl(sharedUrl) : '';

  const profilePic = post.church_users?.profile_picture_url;
  const postOwnerId = post.church_users?.id || post.church_user_id;
  const isOwnPost = postOwnerId === userId;
  const canDeletePost = isAdmin || isOwnPost;

  const submitEditPost = async () => {
    if (!editContent.trim()) return;
    try {
      await axios.patch(
        `${API_URL}/posts/${post.id}`,
        { content: editContent.trim() },
        { headers }
      );
      touchedRef.current.content = true;
      setPostContent(editContent.trim());
      setShowEditModal(false);
    } catch (error: any) {
      Alert.alert('Error', error?.response?.data?.message || 'Failed to update post.');
    }
  };

  /**
   * A deleted or reported post leaves the saved feeds too, so it never comes back at the
   * next launch. Only a feed that holds it changes, and it keeps the time it was loaded,
   * so it still refreshes when it should; a feed whose last answer was a refusal is left alone.
   */
  const forgetPost = () => {
    for (const feed of queryClient.getQueryCache().findAll({ queryKey: ['feed'] })) {
      if (feed.state.status !== 'success') continue;
      const rows = withoutPost(feed.state.data, post.id);
      if (rows === feed.state.data) continue;
      queryClient.setQueryData(feed.queryKey, rows, { updatedAt: feed.state.dataUpdatedAt });
    }
    queryClient.removeQueries({ queryKey: savedKeys.comments(post.id), exact: true });
  };

  const deletePost = async () => {
    try {
      await axios.delete(`${API_URL}/posts/${post.id}`, { headers });
      setPostDeleted(true);
      forgetPost();
    } catch (error: any) {
      Alert.alert('Error', error?.response?.data?.message || 'Failed to delete post.');
    }
  };

  const reportPost = async () => {
    try {
      await axios.post(`${API_URL}/posts/${post.id}/report`, {}, { headers });
      setPostDeleted(true);
      forgetPost();
      Alert.alert('Reported', 'Post was reported and hidden pending admin review.');
    } catch (error: any) {
      Alert.alert('Error', error?.response?.data?.message || 'Failed to report post.');
    }
  };

  const reportUser = async (targetUserId: string) => {
    try {
      await axios.post(`${API_URL}/user/${targetUserId}/report`, {}, { headers });
      Alert.alert('Reported', 'User was reported.');
    } catch (error: any) {
      Alert.alert('Error', error?.response?.data?.message || 'Failed to report user.');
    }
  };

  const openPostOptions = () => {
    const options: { text: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void }[] = [];

    if (isOwnPost) {
      options.push({
        text: 'Edit Post',
        onPress: () => {
          setEditContent(postContent);
          setShowEditModal(true);
        },
      });
    }

    if (canDeletePost) {
      options.push({
        text: 'Delete Post',
        style: 'destructive',
        onPress: () => {
          Alert.alert('Delete Post', 'Are you sure you want to delete this post?', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: deletePost },
          ]);
        },
      });
    }

    if (!isOwnPost && postOwnerId) {
      options.push({ text: 'Report Post', onPress: reportPost });
      options.push({ text: 'Report User', onPress: () => reportUser(postOwnerId) });
    }

    options.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert('Post Options', 'Choose an action', options);
  };

  const deleteComment = async (commentId: string) => {
    try {
      await axios.delete(`${API_URL}/posts/${post.id}/comments/${commentId}`, { headers });
      setComments((prev) => {
        let removedTopLevel = false;
        let removedTopLevelReplies = 0;
        let removedReply = false;
        const withoutTopLevel = prev.filter((c) => {
          const keep = c.id !== commentId;
          if (!keep) {
            removedTopLevel = true;
            removedTopLevelReplies = Array.isArray(c.replies) ? c.replies.length : 0;
          }
          return keep;
        });

        if (removedTopLevel) {
          touchedRef.current.comments = true;
          setCommentCount((c) => Math.max(0, c - 1));
          if (removedTopLevelReplies > 0) {
            setReplyCount((c) => Math.max(0, c - removedTopLevelReplies));
          }
          return withoutTopLevel;
        }

        const mapped = withoutTopLevel.map((comment) => {
          const before = (comment.replies || []).length;
          const nextReplies = (comment.replies || []).filter((r: any) => r.id !== commentId);
          if (before === nextReplies.length) return comment;
          removedReply = true;
          return {
            ...comment,
            replies: nextReplies,
            _count: { ...(comment._count || {}), replies: nextReplies.length },
          };
        });

        if (removedReply) {
          touchedRef.current.comments = true;
          setReplyCount((c) => Math.max(0, c - 1));
        }

        return mapped;
      });
      setActiveParentComment((prev: any) => {
        if (!prev) return null;
        const nextReplies = (prev.replies || []).filter((r: any) => r.id !== commentId);
        if ((prev.replies || []).length === nextReplies.length) return prev;
        return {
          ...prev,
          replies: nextReplies,
          _count: { ...(prev._count || {}), replies: nextReplies.length },
        };
      });
    } catch (error: any) {
      Alert.alert('Error', error?.response?.data?.message || 'Failed to delete comment.');
    }
  };

  const reportComment = async (commentId: string) => {
    try {
      await axios.post(`${API_URL}/posts/${post.id}/comments/${commentId}/report`, {}, { headers });
      Alert.alert('Reported', 'Comment was reported.');
    } catch (error: any) {
      Alert.alert('Error', error?.response?.data?.message || 'Failed to report comment.');
    }
  };

  const submitEditComment = async () => {
    if (!editingCommentId || !editCommentContent.trim()) return;
    try {
      const res = await axios.patch(
        `${API_URL}/posts/${post.id}/comments/${editingCommentId}`,
        { content: editCommentContent.trim() },
        { headers }
      );
      setComments((prev) =>
        prev.map((c) =>
          c.id === editingCommentId
            ? { ...c, ...res.data, content: editCommentContent.trim() }
            : c
        )
      );
      setActiveParentComment((prev: any) => {
        if (!prev) return null;
        if (prev.id === editingCommentId) {
          return { ...prev, ...res.data, content: editCommentContent.trim() };
        }
        const nextReplies = (prev.replies || []).map((r: any) => 
          r.id === editingCommentId ? { ...r, ...res.data, content: editCommentContent.trim() } : r
        );
        return { ...prev, replies: nextReplies };
      });
      setShowEditCommentModal(false);
      setEditingCommentId(null);
      setEditCommentContent('');
    } catch (error: any) {
      Alert.alert('Error', error?.response?.data?.message || 'Failed to update comment.');
    }
  };

  const openCommentOptions = (comment: any) => {
    const commentOwnerId = comment.church_user?.id || comment.church_userId;
    const isOwnComment = commentOwnerId === userId;
    const isReply = Boolean(comment.parentId);
    const canDeleteComment = isAdmin || isOwnComment;
    const options: { text: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void }[] = [];

    if (isOwnComment) {
      options.push({
        text: isReply ? 'Edit Reply' : 'Edit Comment',
        onPress: () => {
          setEditingCommentId(comment.id);
          setEditCommentContent(stripHtml(comment.content || ''));
          setEditCommentLabel(isReply ? 'Reply' : 'Comment');
          setShowEditCommentModal(true);
        },
      });
    }

    if (canDeleteComment) {
      options.push({
        text: isReply ? 'Delete Reply' : 'Delete Comment',
        style: 'destructive',
        onPress: () => {
          Alert.alert(
            isReply ? 'Delete Reply' : 'Delete Comment',
            isReply ? 'Are you sure you want to delete this reply?' : 'Are you sure you want to delete this comment?',
            [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: () => deleteComment(comment.id) },
            ]
          );
        },
      });
    }

    if (!isOwnComment && commentOwnerId) {
      options.push({ text: 'Report Comment', onPress: () => reportComment(comment.id) });
      options.push({ text: 'Report User', onPress: () => reportUser(commentOwnerId) });
    }

    options.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert('Comment Options', 'Choose an action', options);
  };

  const findCommentAuthorName = (commentId: string) => {
    const parentComment = comments.find((c) => c.id === commentId);
    return parentComment?.church_user?.name || 'this comment';
  };

  const formatCountLabel = (count: number, singular: string, plural: string) =>
    `${count} ${count === 1 ? singular : plural}`;
  const totalCommentCount = commentCount + replyCount;

  const openExternalLink = async (url: string) => {
    try {
      const supported = await Linking.canOpenURL(url);
      if (!supported) {
        Alert.alert('Unable to open link', 'This link is not supported on your device.');
        return;
      }
      await Linking.openURL(url);
    } catch (error) {
      Alert.alert('Unable to open link', 'Please try again.');
    }
  };

  useEffect(() => {
    let cancelled = false;

    if (!sharedUrl) {
      setLinkPreview(null);
      setLinkPreviewLoading(false);
      return () => {
        cancelled = true;
      };
    }

    // A preview saved earlier shows at once; only a new link says "Loading preview...".
    const saved = queryClient.getQueryData<LinkPreviewData | null>(savedKeys.linkPreview(sharedUrl));
    if (saved !== undefined) setLinkPreview(saved);
    setLinkPreviewLoading(saved === undefined);
    queryClient
      .fetchQuery(linkPreviewQuery(sharedUrl))
      .then((data) => {
        if (!cancelled) setLinkPreview(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLinkPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sharedUrl, queryClient]);

  // Every hook is above this line. Returning earlier than the last hook makes
  // React throw the moment a post is deleted or reported.
  if (postDeleted) return null;

  // Group posts carry the group back-referenced so the same card is never
  // mistaken between Home and a group feed, and can route back to the group.
  const groupName = post.groups?.name || post.group?.name || null;
  const groupId = post.group_id || post.groups?.id || post.group?.id || null;

  const commentLabel =
    totalCommentCount > 0 ? formatCountLabel(totalCommentCount, 'comment', 'comments') : 'Comment';
  const draft = showReplyThread ? replyText : newComment;
  const canSend = !isSubmittingComment && draft.trim().length > 0;

  const closeComments = () => {
    setShowComments(false);
    setShowReplyThread(false);
    setActiveParentComment(null);
    setReplyText('');
  };

  /** Like, love and pray under a comment or a reply. */
  const renderCommentReactions = (item: any) => {
    const isLiked = item.comment_likes?.some((l: any) => l.church_userId === userId);
    const isHearted = item.comment_hearts?.some((h: any) => h.church_userId === userId);
    const isPrayed = item.comment_praying?.some((p: any) => p.church_userId === userId);
    const likes = item.comment_likes?.length || 0;
    const hearts = item.comment_hearts?.length || 0;
    const prays = item.comment_praying?.length || 0;

    return (
      <View style={styles.commentReactions}>
        <TouchableOpacity
          style={styles.reactionItem}
          onPress={() => toggleCommentReaction(item, 'like')}
          hitSlop={REACTION_HIT_SLOP}
          accessibilityRole="button"
          accessibilityLabel={`Like, ${likes}`}
          accessibilityState={{ selected: !!isLiked }}
        >
          <MaterialIcons
            name={isLiked ? 'thumb-up' : 'thumb-up-off-alt'}
            size={19}
            color={isLiked ? accent.azure : colors.inkMuted}
          />
          {likes > 0 ? <Text style={styles.reactionCount}>{likes}</Text> : null}
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.reactionItem}
          onPress={() => toggleCommentReaction(item, 'heart')}
          hitSlop={REACTION_HIT_SLOP}
          accessibilityRole="button"
          accessibilityLabel={`Love, ${hearts}`}
          accessibilityState={{ selected: !!isHearted }}
        >
          <Ionicons
            name={isHearted ? 'heart' : 'heart-outline'}
            size={18}
            color={isHearted ? colors.love : colors.inkMuted}
          />
          {hearts > 0 ? <Text style={styles.reactionCount}>{hearts}</Text> : null}
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.reactionItem}
          onPress={() => toggleCommentReaction(item, 'pray')}
          hitSlop={REACTION_HIT_SLOP}
          accessibilityRole="button"
          accessibilityLabel={`Praying, ${prays}`}
          accessibilityState={{ selected: !!isPrayed }}
        >
          {/* The key makes a fresh image when the state flips, instead of changing one in place. */}
          <Image
            key={isPrayed ? 'praying' : 'not-praying'}
            source={isPrayed ? prayFilled : prayOutlineSmall}
            style={styles.prayIconSmall}
          />
          {prays > 0 ? <Text style={styles.reactionCount}>{prays}</Text> : null}
        </TouchableOpacity>
      </View>
    );
  };

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Avatar uri={profilePic} name={post.church_users?.name} size={40} />
        <View style={styles.headerText}>
          <Text style={styles.userName} numberOfLines={1}>
            {post.church_users?.name}
          </Text>
          <View style={styles.metaLine}>
            <Text style={styles.timeAgo}>{formatTimeDifference(post.created_at)}</Text>
            {groupName ? (
              <>
                <Text style={styles.metaSeparator}>·</Text>
                <TouchableOpacity
                  style={styles.groupBadgeBtn}
                  disabled={!groupId}
                  onPress={() => groupId && router.push(`/group/${groupId}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`Open group ${groupName}`}
                >
                  <Ionicons name="people" size={13} color={accent.azureText} />
                  <Text style={styles.groupBadge} numberOfLines={1}>
                    {groupName}
                  </Text>
                </TouchableOpacity>
              </>
            ) : null}
          </View>
        </View>
        <TouchableOpacity
          style={styles.optionsBtn}
          onPress={openPostOptions}
          accessibilityRole="button"
          accessibilityLabel="Post options"
        >
          <Ionicons name="ellipsis-horizontal" size={20} color={colors.inkMuted} />
        </TouchableOpacity>
      </View>

      {postContent ? (
        <View>
          <TextInput
            style={[styles.content, styles.readOnlySelectableText]}
            value={displayContent}
            editable={false}
            multiline
            scrollEnabled={false}
          />
          {isLong && (
            <TouchableOpacity onPress={() => setExpanded(!expanded)} style={styles.readMoreBtn}>
              <Text style={styles.readMore}>{expanded ? 'Show less' : 'Read more'}</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : null}

      {sharedUrl ? (
        <TouchableOpacity
          style={styles.linkPreviewCard}
          onPress={() => openExternalLink(sharedUrl)}
          activeOpacity={0.8}
          accessibilityRole="link"
        >
          <View style={styles.linkPreviewTextWrap}>
            <Text style={styles.linkPreviewLabel} numberOfLines={1}>
              {linkPreview?.siteName || sharedHost || 'Shared Link'}
            </Text>
            <Text style={styles.linkPreviewTitle} numberOfLines={2}>
              {linkPreview?.title || sharedUrl}
            </Text>
            {linkPreviewLoading ? (
              <Text style={styles.linkPreviewHint}>Loading preview...</Text>
            ) : linkPreview?.description ? (
              <Text style={styles.linkPreviewDescription} numberOfLines={2}>
                {linkPreview.description}
              </Text>
            ) : null}
          </View>
          <Ionicons name="open-outline" size={18} color={colors.inkMuted} />
        </TouchableOpacity>
      ) : null}

      {mediaItems.length > 0 && (
        <View style={styles.galleryWrap}>
          <FlatList
            ref={galleryRef}
            data={mediaItems}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(item, index) => `${item.id || item.media_url}-${index}`}
            // The photo in view and the next one load; the rest wait until swiped to.
            initialNumToRender={2}
            maxToRenderPerBatch={2}
            windowSize={3}
            onMomentumScrollEnd={(event) => {
              const index = Math.round(event.nativeEvent.contentOffset.x / MEDIA_WIDTH);
              setActiveMediaIndex(index);
            }}
            renderItem={({ item }) =>
              item.media_type?.startsWith('video/') ? (
                <View style={styles.postVideoWrap}>
                  <InlinePostVideo uri={item.media_url} style={styles.postVideo} />
                </View>
              ) : (
                <TouchableOpacity
                  activeOpacity={videoLink ? 0.8 : 0.95}
                  onPress={() => {
                    if (videoLink) {
                      openExternalLink(videoLink);
                      return;
                    }
                    const imageIndex = imageMedia.findIndex((media: any) => media.media_url === item.media_url);
                    if (imageIndex < 0) return;
                    setViewerIndex(imageIndex);
                    setViewerVisible(true);
                  }}
                  accessibilityRole={videoLink ? 'link' : 'button'}
                  accessibilityLabel={videoLink ? 'Open video' : 'View photo'}
                >
                  <RemoteImage
                    uri={item.media_url}
                    width={POST_PHOTO_PIXELS}
                    style={[styles.postImage, { aspectRatio: clampAspectRatio(postImageAspectRatio) }]}
                    contentFit="contain"
                    onLoad={(event) => rememberPhotoRatio(item.media_url, event.source.width, event.source.height)}
                  />
                  {videoLink ? (
                    <View style={[StyleSheet.absoluteFill, styles.videoLinkOverlay]} pointerEvents="none">
                      <View style={styles.videoLinkButton}>
                        <Ionicons name="open-outline" size={24} color={colors.ink} />
                      </View>
                    </View>
                  ) : null}
                </TouchableOpacity>
              )
            }
          />
          {mediaItems.length > 1 ? (
            <View style={styles.galleryDots} pointerEvents="none">
              {mediaItems.map((_: any, idx: number) => (
                <View key={`dot-${idx}`} style={[styles.dot, idx === activeMediaIndex && styles.dotActive]} />
              ))}
            </View>
          ) : null}
        </View>
      )}

      {/* One row: the three reactions with their counts, then comments. */}
      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={handleLike}
          accessibilityRole="button"
          accessibilityLabel={`Like, ${likeCount}`}
          accessibilityState={{ selected: liked }}
        >
          <MaterialIcons
            name={liked ? 'thumb-up' : 'thumb-up-off-alt'}
            size={23}
            color={liked ? accent.azure : colors.inkSoft}
          />
          {likeCount > 0 ? <Text style={[styles.actionCount, liked && styles.actionCountOn]}>{likeCount}</Text> : null}
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={handleHeart}
          accessibilityRole="button"
          accessibilityLabel={`Love, ${heartCount}`}
          accessibilityState={{ selected: hearted }}
        >
          <Ionicons
            name={hearted ? 'heart' : 'heart-outline'}
            size={23}
            color={hearted ? colors.love : colors.inkSoft}
          />
          {heartCount > 0 ? (
            <Text style={[styles.actionCount, hearted && styles.actionCountOn]}>{heartCount}</Text>
          ) : null}
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={handlePray}
          accessibilityRole="button"
          accessibilityLabel={`Praying, ${prayCount}`}
          accessibilityState={{ selected: prayed }}
        >
          <Image
            key={prayed ? 'praying' : 'not-praying'}
            source={prayed ? prayFilled : prayOutline}
            style={styles.prayIcon}
          />
          {prayCount > 0 ? <Text style={[styles.actionCount, prayed && styles.actionCountOn]}>{prayCount}</Text> : null}
        </TouchableOpacity>
        <View style={styles.actionsSpacer} />
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={openComments}
          accessibilityRole="button"
          accessibilityLabel={totalCommentCount > 0 ? `${commentLabel}, open comments` : 'Write a comment'}
        >
          <Ionicons name="chatbubble-outline" size={21} color={colors.inkSoft} />
          <Text style={styles.actionCount}>{commentLabel}</Text>
        </TouchableOpacity>
      </View>

      {/* Comments, and the replies to one comment, share this sheet. */}
      <Modal
        visible={showComments || showReplyThread}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => (showReplyThread ? setShowReplyThread(false) : closeComments())}
      >
        <View style={styles.sheetRoot}>
          <View style={[styles.commentModal, { paddingTop: Platform.OS === 'ios' ? 10 : insets.top + 6 }]}>
            <View style={styles.commentHeader}>
              {showReplyThread ? (
                <>
                  <CircleButton
                    icon="chevron-back"
                    onPress={() => setShowReplyThread(false)}
                    accessibilityLabel="Back to comments"
                  />
                  <Text style={styles.commentTitle}>Replies</Text>
                  <View style={styles.headerSpacer} />
                </>
              ) : (
                <>
                  <View style={styles.headerSpacer} />
                  <Text style={styles.commentTitle}>Comments</Text>
                  <CircleButton icon="close" onPress={closeComments} accessibilityLabel="Close comments" />
                </>
              )}
            </View>

            {/* No internet: the comments shown are the saved ones. */}
            {commentsOffline && comments.length > 0 ? <OfflineNotice /> : null}

            {showReplyThread && activeParentComment ? (
              <FlatList
                keyboardShouldPersistTaps="always"
                data={activeParentComment.replies || []}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.commentList}
                ListHeaderComponent={() => (
                  <View style={styles.replyParent}>
                    <Avatar
                      uri={activeParentComment.church_user?.profile_picture_url}
                      name={activeParentComment.church_user?.name}
                      size={36}
                    />
                    <View style={styles.commentBody}>
                      <View style={styles.commentNameRow}>
                        <Text style={styles.commentUser} numberOfLines={1}>
                          {activeParentComment.church_user?.name}
                        </Text>
                        <Text style={styles.commentTime}>{formatTimeDifference(activeParentComment.createdAt)}</Text>
                      </View>
                      <TextInput
                        style={[styles.commentContent, styles.readOnlySelectableText]}
                        value={stripHtml(activeParentComment.content || '')}
                        editable={false}
                        multiline
                        scrollEnabled={false}
                      />
                    </View>
                  </View>
                )}
                renderItem={({ item }) => (
                  <View style={styles.replyItem}>
                    <Avatar uri={item.church_user?.profile_picture_url} name={item.church_user?.name} size={30} />
                    <View style={styles.commentBody}>
                      <View style={styles.commentNameRow}>
                        <Text style={styles.commentUser} numberOfLines={1}>
                          {item.church_user?.name}
                        </Text>
                        <Text style={styles.commentTime}>{formatTimeDifference(item.createdAt)}</Text>
                        <TouchableOpacity
                          style={styles.commentOptionsBtn}
                          onPress={() => openCommentOptions(item)}
                          hitSlop={OPTIONS_HIT_SLOP}
                          accessibilityRole="button"
                          accessibilityLabel="Reply options"
                        >
                          <Ionicons name="ellipsis-horizontal" size={18} color={colors.inkMuted} />
                        </TouchableOpacity>
                      </View>
                      <TextInput
                        style={[styles.commentContent, styles.readOnlySelectableText]}
                        value={stripHtml(item.content || '')}
                        editable={false}
                        multiline
                        scrollEnabled={false}
                      />
                      <View style={styles.commentMetaRow}>{renderCommentReactions(item)}</View>
                    </View>
                  </View>
                )}
                ListEmptyComponent={<Text style={styles.emptyComments}>No replies yet. Be the first!</Text>}
              />
            ) : (
              <FlatList
                ref={commentsListRef}
                keyboardShouldPersistTaps="always"
                data={comments}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.commentList}
                onScrollToIndexFailed={() => {}}
                renderItem={({ item }) => {
                  const commentText = stripHtml(item.content || '');
                  const highlighted = initialFocusCommentId === item.id;
                  const replies = item._count?.replies || 0;

                  return (
                    <View style={[styles.commentItem, highlighted && styles.commentHighlighted]}>
                      <Avatar uri={item.church_user?.profile_picture_url} name={item.church_user?.name} size={36} />
                      <View style={styles.commentBody}>
                        <View style={styles.commentNameRow}>
                          <Text style={styles.commentUser} numberOfLines={1}>
                            {item.church_user?.name}
                          </Text>
                          <Text style={styles.commentTime}>{formatTimeDifference(item.createdAt)}</Text>
                          <TouchableOpacity
                            style={styles.commentOptionsBtn}
                            onPress={() => openCommentOptions(item)}
                            hitSlop={OPTIONS_HIT_SLOP}
                            accessibilityRole="button"
                            accessibilityLabel="Comment options"
                          >
                            <Ionicons name="ellipsis-horizontal" size={18} color={colors.inkMuted} />
                          </TouchableOpacity>
                        </View>
                        <TextInput
                          style={[styles.commentContent, styles.readOnlySelectableText]}
                          value={commentText}
                          editable={false}
                          multiline
                          scrollEnabled={false}
                        />

                        <View style={styles.commentMetaRow}>
                          {renderCommentReactions(item)}
                          <TouchableOpacity
                            style={styles.replyAction}
                            onPress={() => openReplyThread(item)}
                            hitSlop={REACTION_HIT_SLOP}
                            accessibilityRole="button"
                            accessibilityLabel={
                              replies > 0 ? `${formatCountLabel(replies, 'reply', 'replies')}, open replies` : 'Reply'
                            }
                          >
                            <Text style={styles.replyActionText}>
                              {replies > 0 ? formatCountLabel(replies, 'reply', 'replies') : 'Reply'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  );
                }}
                ListEmptyComponent={
                  loadingComments ? (
                    <ActivityIndicator style={styles.commentsLoading} color={accent.azure} />
                  ) : commentsOffline ? (
                    <Text style={styles.emptyComments}>
                      No internet connection. Check that Wi-Fi or mobile data is turned on, then open the comments again.
                    </Text>
                  ) : (
                    <Text style={styles.emptyComments}>No comments yet. Be the first!</Text>
                  )
                }
              />
            )}

            <View style={[styles.commentInputRow, keyboardHeight > 0 ? { paddingBottom: keyboardHeight + 30 } : null]}>
              <TextInput
                style={styles.commentInput}
                placeholder={showReplyThread ? 'Add a reply...' : 'Write a comment...'}
                placeholderTextColor={colors.inkFaint}
                value={draft}
                onChangeText={showReplyThread ? setReplyText : setNewComment}
                multiline
              />
              <Pressable
                onPress={handleSendPress}
                disabled={!canSend}
                hitSlop={{ top: 12, right: 12, bottom: 12, left: 12 }}
                style={[styles.sendBtn, canSend || isSubmittingComment ? null : styles.sendBtnDisabled]}
                accessibilityRole="button"
                accessibilityLabel={showReplyThread ? 'Send reply' : 'Send comment'}
              >
                {isSubmittingComment ? (
                  <ActivityIndicator size="small" color={colors.white} />
                ) : (
                  <Ionicons name="arrow-up" size={20} color={canSend ? colors.white : colors.inkFaint} />
                )}
              </Pressable>
            </View>

            {showEditCommentModal && (
              <View style={styles.inlineEditOverlay}>
                <View style={styles.editCard}>
                  <Text style={styles.editTitle}>Edit {editCommentLabel}</Text>
                  <TextInput
                    value={editCommentContent}
                    onChangeText={setEditCommentContent}
                    multiline
                    style={styles.editInput}
                    textAlignVertical="top"
                  />
                  <View style={styles.editActions}>
                    <Button
                      label="Cancel"
                      kind="quiet"
                      size="small"
                      style={styles.editButton}
                      onPress={() => {
                        setShowEditCommentModal(false);
                        setEditingCommentId(null);
                        setEditCommentContent('');
                      }}
                    />
                    <Button label="Save" size="small" style={styles.editButton} onPress={submitEditComment} />
                  </View>
                </View>
              </View>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={showEditModal} transparent animationType="fade" onRequestClose={() => setShowEditModal(false)}>
        <View style={styles.editOverlay}>
          <View style={styles.editCard}>
            <Text style={styles.editTitle}>Edit Post</Text>
            <TextInput
              value={editContent}
              onChangeText={setEditContent}
              multiline
              style={styles.editInput}
              textAlignVertical="top"
            />
            <View style={styles.editActions}>
              <Button
                label="Cancel"
                kind="quiet"
                size="small"
                style={styles.editButton}
                onPress={() => setShowEditModal(false)}
              />
              <Button label="Save" size="small" style={styles.editButton} onPress={submitEditPost} />
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={viewerVisible} animationType="fade" onRequestClose={() => setViewerVisible(false)}>
        <View style={styles.viewerContainer}>
          <View style={[styles.viewerHeader, { top: insets.top + 6 }]}>
            <Text style={styles.viewerCount}>
              {viewerIndex + 1} / {imageMedia.length}
            </Text>
            <CircleButton
              icon="close"
              kind="dark"
              onPress={() => setViewerVisible(false)}
              accessibilityLabel="Close photo"
            />
          </View>
          <FlatList
            ref={fullscreenRef}
            data={imageMedia}
            horizontal
            pagingEnabled
            keyExtractor={(item, index) => `full-${item.id || item.media_url}-${index}`}
            getItemLayout={(_, index) => ({ length: SCREEN_WIDTH, offset: SCREEN_WIDTH * index, index })}
            initialScrollIndex={viewerIndex}
            // The photo opened and its neighbours load; the rest wait until swiped to.
            initialNumToRender={1}
            maxToRenderPerBatch={1}
            windowSize={3}
            onMomentumScrollEnd={(event) => {
              const index = Math.round(event.nativeEvent.contentOffset.x / SCREEN_WIDTH);
              setViewerIndex(index);
            }}
            renderItem={({ item }) => (
              <View style={styles.viewerPage}>
                <RemoteImage
                  uri={item.media_url}
                  width={FULL_SCREEN_PHOTO_PIXELS}
                  previewWidth={POST_PHOTO_PIXELS}
                  style={styles.viewerImage}
                  contentFit="contain"
                />
              </View>
            )}
          />
        </View>
      </Modal>
    </View>
  );
};

const REACTION_HIT_SLOP = { top: 10, bottom: 10, left: 6, right: 6 };
const OPTIONS_HIT_SLOP = { top: 12, bottom: 12, left: 12, right: 12 };

const useStyles = themedStyles((accent) => StyleSheet.create({
  /* The post card. It brings its own side margins, so a list of cards only needs the grey page behind it. */
  card: {
    marginHorizontal: GUTTER,
    marginBottom: CARD_GAP,
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    overflow: 'hidden',
  },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 4, paddingTop: 12, paddingBottom: 8, gap: 10 },
  headerText: { flex: 1, minWidth: 0 },
  userName: { fontSize: 16, fontWeight: '600', letterSpacing: -0.2, color: colors.ink },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 1 },
  metaSeparator: { color: colors.inkMuted, fontSize: 13 },
  groupBadgeBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 170, minHeight: 20 },
  groupBadge: { color: accent.azureText, fontSize: 13, fontWeight: '600', flexShrink: 1 },
  timeAgo: { color: colors.inkMuted, fontSize: 13 },
  optionsBtn: { width: TAP, height: TAP, alignItems: 'center', justifyContent: 'center' },
  content: { fontSize: 16, lineHeight: 23, color: colors.ink, paddingHorizontal: 16, paddingTop: 0, marginBottom: 10 },
  readMoreBtn: { paddingHorizontal: 16, marginTop: -6, marginBottom: 10, minHeight: 28, justifyContent: 'center' },
  readMore: { color: accent.azureText, fontSize: 15, fontWeight: '500' },
  linkPreviewCard: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: radius.md,
    backgroundColor: colors.page,
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  linkPreviewTextWrap: { flex: 1 },
  linkPreviewLabel: { fontSize: 12, color: accent.azureText, fontWeight: '600' },
  linkPreviewTitle: { fontSize: 15, color: colors.ink, marginTop: 2, fontWeight: '600' },
  linkPreviewDescription: { fontSize: 13, color: colors.inkMuted, marginTop: 2 },
  linkPreviewHint: { fontSize: 13, color: colors.inkMuted, marginTop: 2 },
  galleryWrap: { marginBottom: 2 },
  postImage: { width: MEDIA_WIDTH, backgroundColor: colors.fillSoft },
  videoLinkOverlay: {
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.15)',
  },
  videoLinkButton: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  postVideoWrap: { width: MEDIA_WIDTH, backgroundColor: colors.black },
  postVideo: { width: MEDIA_WIDTH, aspectRatio: 16 / 9, backgroundColor: colors.black },
  videoStart: { alignItems: 'center', justifyContent: 'center' },
  galleryDots: {
    position: 'absolute',
    bottom: 10,
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.6)' },
  dotActive: { backgroundColor: colors.white, width: 8, height: 8, borderRadius: 4 },

  actions: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingVertical: 2 },
  actionBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TAP, minWidth: TAP, paddingHorizontal: 10, justifyContent: 'center' },
  actionsSpacer: { flex: 1 },
  actionCount: { fontSize: 14, fontWeight: '600', color: colors.inkSoft },
  actionCountOn: { color: colors.ink },
  prayIcon: { width: 25, height: 25 },
  prayIconSmall: { width: 20, height: 20 },

  /* Comments and replies */
  sheetRoot: { flex: 1, backgroundColor: colors.card },
  commentModal: { flex: 1, backgroundColor: colors.card },
  commentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  headerSpacer: { width: TAP, height: TAP },
  commentTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', letterSpacing: -0.2, color: colors.ink },
  commentList: { paddingVertical: 6, flexGrow: 1 },
  commentItem: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingHorizontal: 16, paddingVertical: 10 },
  commentHighlighted: { backgroundColor: accent.azureTint },
  commentBody: { flex: 1, minWidth: 0 },
  commentNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  commentOptionsBtn: { marginLeft: 'auto', paddingHorizontal: 2, paddingVertical: 2 },
  commentUser: { fontSize: 15, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  commentTime: { fontSize: 13, color: colors.inkMuted },
  commentContent: { fontSize: 16, lineHeight: 22, marginTop: 2, paddingTop: 0, color: colors.ink },
  commentMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, minHeight: 24 },
  commentReactions: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  reactionItem: { flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 24, minHeight: 24 },
  reactionCount: { color: colors.inkMuted, fontSize: 13, fontWeight: '600' },
  replyAction: { minHeight: 24, justifyContent: 'center' },
  replyActionText: { color: accent.azureText, fontSize: 14, fontWeight: '600' },
  replyParent: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginHorizontal: 12,
    marginTop: 6,
    marginBottom: 6,
    padding: 12,
    borderRadius: radius.lg,
    backgroundColor: colors.page,
  },
  replyItem: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingLeft: 40, paddingRight: 16, paddingVertical: 10 },
  emptyComments: { textAlign: 'center', paddingHorizontal: 32, paddingVertical: 44, color: colors.inkMuted, fontSize: 15 },
  commentsLoading: { paddingVertical: 44 },
  commentInputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 36 : 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    backgroundColor: colors.card,
  },
  commentInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 110,
    borderRadius: 20,
    backgroundColor: colors.fillSoft,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 10 : 8,
    paddingBottom: Platform.OS === 'ios' ? 10 : 8,
    fontSize: 16,
    color: colors.ink,
  },
  readOnlySelectableText: {
    includeFontPadding: false,
    backgroundColor: 'transparent',
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: accent.azure,
  },
  sendBtnDisabled: { backgroundColor: colors.fill },

  /* Edit a post, a comment or a reply */
  editOverlay: { flex: 1, backgroundColor: colors.scrim, justifyContent: 'center', padding: 20 },
  inlineEditOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.scrim,
    justifyContent: 'center',
    padding: 20,
  },
  editCard: { backgroundColor: colors.card, borderRadius: radius.xl, padding: 16 },
  editTitle: { fontSize: 17, fontWeight: '600', letterSpacing: -0.2, marginBottom: 12, color: colors.ink },
  editInput: {
    minHeight: 120,
    borderRadius: radius.md,
    backgroundColor: colors.fillSoft,
    padding: 12,
    fontSize: 16,
    lineHeight: 22,
    color: colors.ink,
  },
  editActions: { marginTop: 14, flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  editButton: { minHeight: 40, borderRadius: 20, paddingHorizontal: 20 },

  /* Full-screen photos */
  viewerContainer: { flex: 1, backgroundColor: colors.black },
  viewerHeader: {
    position: 'absolute',
    left: 12,
    right: 8,
    zIndex: 2,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  viewerCount: { color: colors.white, fontSize: 15, fontWeight: '600', marginLeft: 6 },
  viewerPage: { width: SCREEN_WIDTH, justifyContent: 'center', alignItems: 'center' },
  viewerImage: { width: SCREEN_WIDTH, height: '100%' },
}));
