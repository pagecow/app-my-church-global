import React, { useCallback, useRef, useState } from 'react';
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../context/AuthContext';
import Navbar from '../../components/Navbar';
import { OfflineEmpty, OfflineNotice } from '../../components/OfflineNotice';
import { Button, Chip, EmptyState, Loading, Notice, SectionTitle, Tile } from '../../components/ui';
import { Group, groupsApi, groupsErrorMessage } from '../../lib/groups';
import { canCreateGroups, joinsAtOnce } from '../../lib/group-permissions';
import { colors, GUTTER, shapes, text } from '../../lib/theme';
import { isNoConnectionError, savedKeys } from '../../lib/saved-data-rules';
import { useOnline } from '../../lib/saved-data';
import { groupsQuery } from '../../lib/server-data';

interface Section {
  title: string;
  data: Group[];
}

/** How often the Groups tab may re-read the person's member type when it comes into view. */
const MEMBER_TYPE_CHECK_INTERVAL_MS = 30_000;

const stateLabel = (group: Group) => {
  if (group.membership_state === 'active') {
    return group.my_role === 'owner' ? 'Owner' : group.my_role === 'admin' ? 'Admin' : 'Member';
  }
  if (group.membership_state === 'pending') return 'Request pending';
  if (group.membership_state === 'invited') return 'Invited';
  if (group.has_pending_request) return 'Request pending';
  return group.visibility === 'private' ? 'Request to join' : 'Join';
};

export default function GroupsScreen() {
  const { token, user, refreshUser, appId } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const online = useOnline();
  const signedIn = Boolean(token && appId);

  // Saved on the phone and loaded in the background after Home: the list shows at once
  // and refreshes quietly (lib/saved-data.ts).
  const groupsAnswer = useQuery({ ...groupsQuery(appId, token), enabled: signedIn });
  const groups: Group[] = Array.isArray(groupsAnswer.data) ? groupsAnswer.data : [];
  const offline =
    !online || groupsAnswer.isPaused || (groupsAnswer.isError && isNoConnectionError(groupsAnswer.error));
  const loading = groupsAnswer.isPending && signedIn && !offline;
  const error =
    groupsAnswer.isError && !isNoConnectionError(groupsAnswer.error)
      ? groupsErrorMessage(groupsAnswer.error, 'Could not load groups.')
      : null;
  const [refreshing, setRefreshing] = useState(false);
  const [requestingId, setRequestingId] = useState<string | null>(null);

  // App admins and Group Leaders create groups (lib/group-permissions.ts).
  const canCreate = canCreateGroups(user);
  const lastTypeCheck = useRef(0);

  // A church makes someone a Group Leader (or an App admin) in its dashboard while they have
  // the app open. Coming to this tab reads their member type again, so the "Create group"
  // button appears without restarting the app. Only for someone who cannot create yet, and
  // no more than once in a while.
  useFocusEffect(
    useCallback(() => {
      if (!token || canCreate) return;
      if (Date.now() - lastTypeCheck.current < MEMBER_TYPE_CHECK_INTERVAL_MS) return;
      lastTypeCheck.current = Date.now();
      void refreshUser();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [token, canCreate])
  );

  /** Asks for the groups again (pulled down, Retry, or after asking to join). */
  const load = useCallback(async () => {
    try {
      if (signedIn) await groupsAnswer.refetch();
    } finally {
      setRefreshing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, groupsAnswer.refetch]);

  // Coming back to this tab reads the groups again, as it always has: joining, leaving
  // or making a group happens on other screens. The saved list shows meanwhile, and a
  // read already on its way is not asked twice.
  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      void queryClient.refetchQueries(
        { queryKey: savedKeys.groups(appId ?? ''), exact: true },
        { cancelRefetch: false }
      );
    }, [queryClient, signedIn, appId])
  );

  if (loading && !refreshing) {
    return <Loading />;
  }

  const mine = groups.filter((g) => g.membership_state === 'active');
  const rest = groups.filter((g) => g.membership_state !== 'active');

  const sections: Section[] = [];
  if (mine.length) sections.push({ title: 'My groups', data: mine });
  if (rest.length) sections.push({ title: 'More groups', data: rest });

  const requestAccess = async (group: Group) => {
    if (!token) return;
    setRequestingId(group.id);
    try {
      const answer = await groupsApi.requestToJoin(token, group.id);
      // A public group lets the person in at once ("approved"); a private one waits for an
      // owner or admin ("pending"). Show what the server said, not "Requested" for both.
      const joined = answer.status === 'approved';
      queryClient.setQueryData<Group[]>(savedKeys.groups(appId ?? ''), (prev) =>
        (prev ?? []).map((g) => {
          if (g.id !== group.id) return g;
          if (!joined) return { ...g, has_pending_request: true, membership_state: 'pending' };
          return {
            ...g,
            membership_state: 'active',
            has_pending_request: false,
            my_role: g.my_role ?? 'member',
            member_count:
              typeof g.member_count === 'number' && !answer.already_member ? g.member_count + 1 : g.member_count,
          };
        })
      );
      // The next read confirms it from the server.
      void load();
    } catch (e: any) {
      Alert.alert('Could not request access', groupsErrorMessage(e, 'Please try again.'));
    } finally {
      setRequestingId(null);
    }
  };

  const renderRow = (group: Group) => {
    const label = stateLabel(group);
    const isMember = group.membership_state === 'active';
    const isPrivate = group.visibility === 'private';
    // An App admin is let in to any group at once, so they "Join" a private group too.
    const mustAsk = !joinsAtOnce(group, user);
    return (
      <TouchableOpacity
        style={[styles.row, isMember ? styles.rowMember : null]}
        activeOpacity={0.75}
        onPress={() => router.push(`/group/${group.id}`)}
      >
        <Tile uri={group.cover_image_url} name={group.name} tinted={isMember} />
        <View style={styles.rowText}>
          <Text style={text.headline} numberOfLines={1}>
            {group.name}
          </Text>
          <View style={styles.meta}>
            {isPrivate ? <Ionicons name="lock-closed" size={13} color={colors.inkMuted} /> : null}
            <Text style={[text.secondary, styles.metaText]} numberOfLines={1}>
              {typeof group.member_count === 'number'
                ? `${isPrivate ? 'Private · ' : ''}${group.member_count} member${
                    group.member_count === 1 ? '' : 's'
                  }`
                : isPrivate
                ? 'Private group'
                : 'Public group'}
            </Text>
          </View>
        </View>
        {isMember ? (
          <View style={styles.trailing}>
            {/* Everyone under "My groups" is a member; only a role worth knowing gets a label. */}
            {label === 'Member' ? null : <Chip label={label} />}
            <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} />
          </View>
        ) : group.has_pending_request || group.membership_state === 'pending' ? (
          <Chip label="Requested" />
        ) : (
          <Button
            label={mustAsk ? 'Ask to join' : 'Join'}
            kind={mustAsk ? 'tinted' : 'primary'}
            size="small"
            loading={requestingId === group.id}
            onPress={() => requestAccess(group)}
            style={styles.joinButton}
          />
        )}
      </TouchableOpacity>
    );
  };

  return (
    <View style={shapes.page}>
      <Navbar
        title="Groups"
        onAdd={canCreate ? () => router.push('/group/create') : undefined}
        addLabel="Create group"
      />
      {offline && groups.length > 0 ? <OfflineNotice /> : null}
      {error ? (
        <Notice message={error} actionLabel="Retry" onAction={load} style={styles.notice} />
      ) : null}
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={colors.inkMuted}
          />
        }
      >
        {sections.length === 0 && offline ? (
          <OfflineEmpty onTryAgain={() => void load()} />
        ) : sections.length === 0 ? (
          <EmptyState
            icon="people-outline"
            title={error ? 'Groups could not be loaded.' : 'No groups yet.'}
            hint={canCreate && !error ? 'Tap the plus button above to create the first group.' : undefined}
          />
        ) : null}
        {sections.map((section, sectionIndex) => (
          <View key={section.title}>
            <SectionTitle style={sectionIndex === 0 ? styles.firstTitle : styles.nextTitle}>
              {section.title}
            </SectionTitle>
            {/* One white block per section, with a line between its rows. */}
            <View style={shapes.group}>
              {section.data.map((group, index) => (
                <React.Fragment key={String(group.id)}>
                  {index > 0 ? <View style={[shapes.divider, styles.divider]} /> : null}
                  {renderRow(group)}
                </React.Fragment>
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { marginTop: 4, marginBottom: 8 },
  content: { paddingHorizontal: GUTTER, paddingBottom: 24 },
  firstTitle: { marginTop: 10 },
  nextTitle: { marginTop: 22 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 68,
    paddingVertical: 11,
    paddingHorizontal: 12,
  },
  rowMember: { paddingRight: 10 },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { flexShrink: 1 },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  /* Clears the group's picture: 12 (row padding) + 46 (picture) + 12 (gap). */
  divider: { marginLeft: 70 },
  joinButton: { minWidth: 60 },
});
