import React, { useCallback, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View, Text, TouchableOpacity, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { useFocusEffect, useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Avatar, CircleButton, IconName, Tile } from './ui';
import { canManageMemberTypes } from '../lib/member-types';
import { colors, GUTTER, shapes, TAP, text } from '../lib/theme';
import { savedKeys } from '../lib/saved-data-rules';
import { unreadQuery } from '../lib/server-data';

const MEMBER_TYPE_CHECK_INTERVAL_MS = 30_000;

/**
 * The top of every tab.
 *
 * Home passes no `title` and gets the church's logo and name. Every other tab
 * passes its own title ("Events"). `onAdd` shows the round plus button (in the church's colour),
 * which screens pass for admins only.
 */
export default function Navbar({
  title,
  onAdd,
  addLabel = 'Add',
}: {
  title?: string;
  onAdd?: () => void;
  addLabel?: string;
}) {
  const { user, appData, token, logout, refreshUser } = useAuth();
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [copied, setCopied] = useState('');
  const queryClient = useQueryClient();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const nnSubId = user?.native_notify_indie_id;

  // "App admins" and "Group leaders" are for App admins and the people who run the church
  // (its owner and Dashboard team). Everyone else never sees the two rows.
  const canChooseTypes = canManageMemberTypes(user);
  // A church without the Groups tab has no use for Group leaders. The server says so in the
  // church's `features.groups`; anything but `false` means the tab is there.
  const hasGroups = (appData as { features?: { groups?: boolean } | null } | null)?.features?.groups !== false;
  const lastTypeCheckAt = useRef(0);

  const openMenu = () => {
    setDrawerVisible(true);
    // Someone who was just made an App admin gets the two rows without restarting the app:
    // opening the menu reads their member type again, at most every half minute.
    if (token && !canChooseTypes && Date.now() - lastTypeCheckAt.current > MEMBER_TYPE_CHECK_INTERVAL_MS) {
      lastTypeCheckAt.current = Date.now();
      void refreshUser();
    }
  };

  /**
   * The badge is fed by our own backend, not by a push receipt. A failed or
   * missing endpoint just leaves the bell unbadged - it never blocks the header.
   * The count is saved with the rest (lib/saved-data.ts), so the bell shows it at
   * once, and every tab's header shares it.
   */
  const unread = useQuery({ ...unreadQuery(nnSubId, token), enabled: Boolean(token && nnSubId) });
  const unreadCount = token && nnSubId && !unread.isError && typeof unread.data === 'number' ? unread.data : 0;

  // Coming to a tab reads the count again, as it always has. A read already on its way
  // is not asked twice.
  useFocusEffect(
    useCallback(() => {
      if (!token || !nnSubId) return;
      void queryClient.refetchQueries(
        { queryKey: savedKeys.unread(nnSubId), exact: true },
        { cancelRefetch: false }
      );
    }, [queryClient, token, nnSubId])
  );

  const handleLogout = async () => {
    setDrawerVisible(false);
    await logout();
    router.replace('/find-church');
  };

  const copyLink = async (type: 'apple' | 'google') => {
    const link = type === 'apple' ? appData?.apple_app_store_link : appData?.google_app_store_link;
    if (link) {
      await Clipboard.setStringAsync(link);
      setCopied(type);
      setTimeout(() => setCopied(''), 2000);
    }
  };

  const handleShare = () => {
    setDrawerVisible(false);
    router.push('/share');
  };

  const go = (path: '/profile' | '/about' | '/app-admins' | '/group-leaders') => {
    setDrawerVisible(false);
    router.push(path);
  };

  const churchName = appData?.name || 'App My Church';
  const logoUrl = typeof appData?.logo_url === 'string' && appData.logo_url.trim() ? appData.logo_url : null;

  return (
    <View style={[styles.navbar, { paddingTop: insets.top + 6 }]}>
      {title ? (
        <Text style={[text.largeTitle, styles.title]} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
      ) : (
        <>
          {/* Only a logo the church uploaded. Initials in a box said nothing the name beside it does not. */}
          {logoUrl ? <Tile uri={logoUrl} name={churchName} size={38} fit="contain" /> : null}
          <ChurchName name={churchName} afterLogo={Boolean(logoUrl)} />
        </>
      )}

      {onAdd ? <CircleButton icon="add" kind="accent" size={32} onPress={onAdd} accessibilityLabel={addLabel} /> : null}

      <TouchableOpacity
        style={styles.iconBtn}
        onPress={() => router.push('/notifications')}
        accessibilityLabel={unreadCount > 0 ? `Notifications, ${unreadCount} new` : 'Notifications'}
        accessibilityRole="button"
      >
        <Ionicons name="notifications-outline" size={25} color={colors.ink} />
        {unreadCount > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : String(unreadCount)}</Text>
          </View>
        ) : null}
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.iconBtn}
        onPress={openMenu}
        accessibilityLabel="Your profile and menu"
        accessibilityRole="button"
      >
        <Avatar uri={user?.profile_picture_url} name={user?.name} size={36} />
      </TouchableOpacity>

      <Modal visible={drawerVisible} animationType="slide" transparent onRequestClose={() => setDrawerVisible(false)}>
        <TouchableOpacity style={styles.overlay} activeOpacity={1} onPress={() => setDrawerVisible(false)}>
          <View
            style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}
            onStartShouldSetResponder={() => true}
          >
            <View style={styles.grabber} />

            <View style={styles.me}>
              <Avatar uri={user?.profile_picture_url} name={user?.name} size={52} />
              <View style={styles.meText}>
                <Text style={text.headline} numberOfLines={1}>
                  {user?.name || 'Your account'}
                </Text>
                <Text style={text.secondary} numberOfLines={1}>
                  {churchName}
                </Text>
              </View>
              <CircleButton icon="close" onPress={() => setDrawerVisible(false)} accessibilityLabel="Close menu" />
            </View>

            {/* The menu scrolls if a small phone cannot show every row. */}
            <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
            <View style={shapes.group}>
              <MenuRow icon="person-outline" label="Profile" onPress={() => go('/profile')} />
              <View style={[shapes.divider, styles.rowDivider]} />
              <MenuRow icon="business-outline" label="About Our Church" onPress={() => go('/about')} />
              <View style={[shapes.divider, styles.rowDivider]} />
              <MenuRow icon="share-outline" label="Share App" onPress={handleShare} />
            </View>

            {canChooseTypes ? (
              <View style={[shapes.group, styles.groupGap]}>
                <MenuRow icon="shield-checkmark-outline" label="App admins" onPress={() => go('/app-admins')} />
                {hasGroups ? (
                  <>
                    <View style={[shapes.divider, styles.rowDivider]} />
                    <MenuRow icon="people-outline" label="Group leaders" onPress={() => go('/group-leaders')} />
                  </>
                ) : null}
              </View>
            ) : null}

            {appData?.apple_app_store_link || appData?.google_app_store_link ? (
              <View style={[shapes.group, styles.groupGap]}>
                {appData?.apple_app_store_link ? (
                  <MenuRow
                    icon="logo-apple"
                    label={copied === 'apple' ? 'Copied!' : 'Copy Apple Link'}
                    trailing="copy-outline"
                    onPress={() => copyLink('apple')}
                  />
                ) : null}
                {appData?.apple_app_store_link && appData?.google_app_store_link ? (
                  <View style={[shapes.divider, styles.rowDivider]} />
                ) : null}
                {appData?.google_app_store_link ? (
                  <MenuRow
                    icon="logo-google-playstore"
                    label={copied === 'google' ? 'Copied!' : 'Copy Google Link'}
                    trailing="copy-outline"
                    onPress={() => copyLink('google')}
                  />
                ) : null}
              </View>
            ) : null}

            <View style={[shapes.group, styles.groupGap]}>
              <MenuRow icon="log-out-outline" label="Log Out" danger onPress={handleLogout} />
            </View>
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const NAME_SIZE = 24;
/** A long name is drawn smaller to stay on one line, but never smaller than this share of full size. */
const NAME_MIN_SCALE = 0.75;

/**
 * The church's name at the top of Home, on one line.
 *
 * A long name is drawn smaller so it fits. The size is worked out here (the
 * name is measured once at full size, out of sight) instead of with
 * `adjustsFontSizeToFit`: that shrinks the letters but keeps the full-size
 * line, which left the name sitting below the middle of the row.
 */
function ChurchName({ name, afterLogo }: { name: string; afterLogo: boolean }) {
  const [room, setRoom] = useState(0);
  const [fullWidth, setFullWidth] = useState(0);
  const measured = room > 0 && fullWidth > 0;
  const scale = measured ? Math.max(NAME_MIN_SCALE, Math.min(1, room / fullWidth)) : 1;
  // Rounded down to half a point, so the name can never come out a hair too wide.
  const fontSize = Math.floor(NAME_SIZE * scale * 2) / 2;

  return (
    <View
      style={[styles.churchNameBox, afterLogo ? styles.churchNameAfterLogo : null]}
      onLayout={(event) => setRoom(event.nativeEvent.layout.width)}
    >
      <View
        style={styles.churchNameRuler}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Text
          style={[styles.churchName, styles.churchNameRulerText]}
          numberOfLines={1}
          onLayout={(event) => setFullWidth(event.nativeEvent.layout.width)}
        >
          {name}
        </Text>
      </View>
      <Text
        style={[styles.churchName, { fontSize, opacity: measured ? 1 : 0 }]}
        numberOfLines={1}
        accessibilityRole="header"
      >
        {name}
      </Text>
    </View>
  );
}

function MenuRow({
  icon,
  label,
  onPress,
  trailing = 'chevron-forward',
  danger = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  trailing?: IconName;
  danger?: boolean;
}) {
  const color = danger ? colors.red : colors.ink;
  return (
    <TouchableOpacity style={styles.row} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={22} color={danger ? colors.red : colors.inkSoft} />
      <Text style={[styles.rowText, { color }]} numberOfLines={1}>
        {label}
      </Text>
      {danger ? null : <Ionicons name={trailing} size={18} color={colors.inkFaint} />}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  navbar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: GUTTER,
    paddingRight: 8,
    paddingBottom: 6,
    backgroundColor: colors.page,
    gap: 2,
  },
  title: { flex: 1 },
  churchNameBox: { flex: 1, minHeight: TAP, justifyContent: 'center' },
  churchNameAfterLogo: { marginLeft: 8 },
  // No fixed line height: the line is as tall as the letters, so the row centres it exactly.
  churchName: { ...text.title, lineHeight: undefined },
  // Wide enough that the name is never cut while it is being measured.
  churchNameRuler: { position: 'absolute', left: 0, top: 0, width: 3000, opacity: 0 },
  churchNameRulerText: { alignSelf: 'flex-start' },
  iconBtn: { width: TAP, height: TAP, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: 4,
    right: 3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.red,
    borderWidth: 2,
    borderColor: colors.page,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 3,
  },
  badgeText: { color: colors.white, fontSize: 10, fontWeight: '700' },

  overlay: { flex: 1, backgroundColor: colors.scrim, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.page,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: GUTTER,
    paddingTop: 8,
    // Never taller than the screen: the rows scroll inside it instead.
    maxHeight: '92%',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.grabber,
    marginBottom: 10,
  },
  me: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  meText: { flex: 1, gap: 2 },
  groupGap: { marginTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 54, paddingHorizontal: 16 },
  rowText: { flex: 1, fontSize: 17 },
  rowDivider: { marginLeft: 52 },
});
