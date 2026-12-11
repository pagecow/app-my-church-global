import React, { useCallback, useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAuth } from '../../context/AuthContext';
import { useFocusEffect, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { PostCard } from '../../components/PostCard';
import Navbar from '../../components/Navbar';
import { OfflineEmpty, OfflineNotice } from '../../components/OfflineNotice';
import { Avatar, Button, EmptyState, Loading } from '../../components/ui';
import { usePaginatedPosts } from '../../hooks/usePaginatedPosts';
import { loadInBackground } from '../../lib/background-load';
import { savedKeys } from '../../lib/saved-data-rules';
import { homeFeedEndpoint } from '../../lib/server-data';
import { useAccent } from '../../lib/churchColor';
import { CARD_GAP, colors, GUTTER, radius, shapes, text } from '../../lib/theme';

const REFRESH_KEY = 'needsHomeRefresh';

export default function HomeScreen() {
  const accent = useAccent();
  const { user, token, appData, appId, features, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();

  // The tab layout above this screen already sends a signed-out person to the
  // login or search screen. This screen used to do the same, which made two
  // navigations for one event.

  // The home feed is church-wide: it never carries a groupId, and the backend
  // filters on posts.group_id IS NULL. Group posts live at /groups/:id/posts.
  // Its first page is saved on the phone: it shows at once and refreshes quietly.
  const endpoint = token && appId ? homeFeedEndpoint(appId) : null;

  const {
    posts,
    isPostsLoading,
    isLoadingMore,
    isRefreshing,
    hasMore,
    onRefresh,
    onEndReached,
    markScrollable,
    consumeRefreshFlag,
    isUpdating,
    loadedAt,
    offline,
    reload,
  } = usePaginatedPosts({
    endpoint,
    cacheKey: appId ? savedKeys.homeFeed(appId) : null,
    token,
    refreshKey: REFRESH_KEY,
    enabled: !authLoading,
  });

  // Once Home is showing and up to date, the other tabs and the comments of these
  // posts load in the background, one request at a time (lib/background-load.ts).
  const tokenRef = useRef(token);
  tokenRef.current = token;
  useEffect(() => {
    if (authLoading || !token || !appId || !loadedAt || isUpdating || offline) return;
    const session = token;
    void loadInBackground(
      queryClient,
      { token, appId, features },
      () => tokenRef.current === session
    );
  }, [authLoading, token, appId, loadedAt, isUpdating, offline, features, queryClient]);

  useFocusEffect(
    useCallback(() => {
      consumeRefreshFlag();
    }, [consumeRefreshFlag])
  );

  const handleShare = () => {
    router.push('/share');
  };

  if (authLoading) {
    return <Loading />;
  }

  if (!token) return null;

  if (isPostsLoading && !isRefreshing) {
    return <Loading />;
  }

  const canPost = appData?.canAllUsersPost || user?.is_admin;

  const ListHeader = () => (
    <>
      {canPost && (
        <View style={styles.composer}>
          <Avatar uri={user?.profile_picture_url} name={user?.name} size={36} />
          <TouchableOpacity
            style={styles.composerField}
            onPress={() => router.push('/create-post')}
            accessibilityRole="button"
            accessibilityLabel="Write a post"
          >
            <Text style={styles.composerPlaceholder} numberOfLines={1}>
              Write a post
            </Text>
          </TouchableOpacity>
          {/* Words, not an icon: not everyone knows what a share icon means. */}
          <Button label="Share App" kind="tinted" size="small" onPress={handleShare} style={styles.shareButton} />
        </View>
      )}
    </>
  );

  const ListFooter = () => (
    <>
      {isLoadingMore && (
        <View style={styles.footerLoader}>
          <ActivityIndicator size="small" color={accent.azure} />
          <Text style={styles.footerText}>Loading more posts...</Text>
        </View>
      )}
      {!hasMore && posts.length > 0 && (
        <View style={styles.footerLoader}>
          <Text style={styles.footerText}>No more posts</Text>
        </View>
      )}
    </>
  );

  // No internet and nothing saved yet: say so, instead of "No posts yet".
  if (offline && posts.length === 0) {
    return (
      <View style={shapes.page}>
        <Navbar />
        <OfflineEmpty onTryAgain={reload} />
      </View>
    );
  }

  return (
    <View style={shapes.page}>
      <Navbar />
      {offline ? <OfflineNotice /> : null}
      <FlatList
        data={posts}
        renderItem={({ item }) => (
          <PostCard
            post={item}
            userId={user?.id || ''}
            token={token}
            isAdmin={Boolean(user?.is_admin)}
          />
        )}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor={colors.inkMuted} />}
        ListHeaderComponent={ListHeader}
        ListFooterComponent={ListFooter}
        onEndReached={onEndReached}
        onScrollBeginDrag={markScrollable}
        onMomentumScrollBegin={markScrollable}
        onEndReachedThreshold={0.3}
        ListEmptyComponent={
          <EmptyState icon="chatbubbles-outline" title="No posts yet" hint="Be the first to share something." />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  listContent: { paddingTop: 4, paddingBottom: 24 },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: GUTTER,
    marginBottom: CARD_GAP,
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 10,
    backgroundColor: colors.card,
    borderRadius: radius.xl,
  },
  composerField: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.page,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  composerPlaceholder: { fontSize: 16, color: colors.inkMuted },
  shareButton: { minHeight: 36, borderRadius: 18, paddingHorizontal: 14 },
  footerLoader: { padding: 16, alignItems: 'center' },
  footerText: { ...text.footnote, marginTop: 4 },
});
