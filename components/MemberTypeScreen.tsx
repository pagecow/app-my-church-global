import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '../context/AuthContext';
import { Avatar, Button, Chip, EmptyState, Loading, SectionTitle, StackHeader } from './ui';
import {
  ADMIN_REMOVAL_NOTE,
  ListedMember,
  MemberTypeScreen as ScreenKind,
  MemberTypesPage,
  RowAction,
  SCREEN_WORDS,
  canManageMemberTypes,
  confirmWordsFor,
  countLine,
  memberTypesApi,
  memberTypesErrorMessage,
  rowActionFor,
  typeLabel,
} from '../lib/member-types';
import { useAccent } from '../lib/churchColor';
import { colors, GUTTER, radius, shapes, text } from '../lib/theme';

/**
 * "App admins" and "Group leaders", opened from the menu under the person's picture
 * (T.J., 2026-12-01). The same file is in both phone apps.
 *
 * Every member of the church with a search box. The people who already have the type are
 * listed first; each row has one button, in words, for the one thing this person may do with
 * that member, or no button when there is nothing. Which buttons there are comes from the
 * server with the list (lib/member-types.ts), so this screen holds no rules of its own.
 */

const SEARCH_DELAY_MS = 300;

const RowSeparator = () => (
  <View style={styles.separator}>
    <View style={[shapes.divider, styles.rowDivider]} />
  </View>
);

export default function MemberTypeScreen({ kind }: { kind: ScreenKind }) {
  const accent = useAccent();
  const router = useRouter();
  const { token, user, refreshUser } = useAuth();
  const words = SCREEN_WORDS[kind];

  const [page, setPage] = useState<MemberTypesPage | null>(null);
  const [members, setMembers] = useState<ListedMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  // The newest request wins: a slow answer to an older search never replaces a newer one.
  const requestNumber = useRef(0);
  const searchRef = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const allowed = canManageMemberTypes(user);

  const load = useCallback(
    async (query: string) => {
      if (!token) {
        // Nothing to ask for: stop the spinner instead of waiting for an answer that never comes.
        setLoading(false);
        return;
      }
      const mine = ++requestNumber.current;
      try {
        const answer = await memberTypesApi.list(token, { screen: kind, search: query, page: 1 });
        if (mine !== requestNumber.current) return;
        setPage(answer);
        setMembers(answer.members);
        setLoadError('');
      } catch (e: any) {
        if (mine !== requestNumber.current) return;
        setLoadError(memberTypesErrorMessage(e, 'We could not load your members. Please try again.'));
      } finally {
        if (mine === requestNumber.current) {
          setLoading(false);
          setSearching(false);
        }
      }
    },
    [token, kind]
  );

  // Read again each time the screen comes into view, with whatever is in the search box.
  useFocusEffect(
    useCallback(() => {
      load(searchRef.current);
    }, [load])
  );

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  const onSearchChange = (value: string) => {
    setSearch(value);
    searchRef.current = value;
    setSearching(true);
    if (timer.current) clearTimeout(timer.current);
    // A moment after the last letter, so the server is asked once and not for every key.
    timer.current = setTimeout(() => load(value), SEARCH_DELAY_MS);
  };

  const loadMore = async () => {
    if (!token || !page?.has_more || loadingMore || searching || loading) return;
    const mine = requestNumber.current;
    setLoadingMore(true);
    try {
      const answer = await memberTypesApi.list(token, { screen: kind, search: searchRef.current, page: page.page + 1 });
      // A new search started while this was on its way: its answer replaces the list instead.
      if (mine !== requestNumber.current) return;
      setPage(answer);
      setMembers((prev) => [...prev, ...answer.members.filter((m) => !prev.some((p) => p.id === m.id))]);
    } catch {
      // The list already on screen stays; reaching the end again tries once more.
    } finally {
      setLoadingMore(false);
    }
  };

  const change = async (member: ListedMember, action: RowAction) => {
    if (!token || busyId) return;
    setBusyId(member.id);
    try {
      const answer = await memberTypesApi.setType(token, member.id, action.to);
      if (member.is_you) {
        // Their own type changed: the rest of the app (and the menu) must know.
        await refreshUser();
        if (answer.viewer?.can_manage === false) {
          router.back();
          return;
        }
      }
      // Read the list again: the counts, the order and everyone's buttons may have changed.
      await load(searchRef.current);
    } catch (e: any) {
      Alert.alert('That did not work', memberTypesErrorMessage(e, 'Please try again.'));
    } finally {
      setBusyId(null);
    }
  };

  const ask = (member: ListedMember, action: RowAction) => {
    const question = confirmWordsFor(kind, member, action);
    Alert.alert(question.title, question.message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: question.confirm,
        style: action.kind === 'remove' ? 'destructive' : 'default',
        onPress: () => change(member, action),
      },
    ]);
  };

  if (loading) return <Loading />;

  // Someone who is no longer an App admin (it was taken away while the app was open), or who
  // got here some other way: say so, in words, instead of an empty screen.
  if (!allowed || (loadError && !page)) {
    return (
      <View style={shapes.page}>
        <StackHeader title={words.title} onBack={() => router.back()} />
        <EmptyState
          icon="people-outline"
          title={allowed ? 'We could not load your members' : 'Only App admins can open this'}
          hint={allowed ? loadError : 'Ask an App admin of your church if you need a change here.'}
        >
          {allowed ? (
            <Button
              label="Try again"
              kind="tinted"
              style={styles.retry}
              onPress={() => {
                setLoading(true);
                load(searchRef.current);
              }}
            />
          ) : null}
        </EmptyState>
      </View>
    );
  }

  const isSearching = search.trim().length > 0;
  const showRemovalNote = kind === 'admins' && page?.viewer?.is_admin === true && page?.viewer?.runs_church !== true;

  return (
    <View style={shapes.page}>
      <StackHeader title={words.title} onBack={() => router.back()} />

      <FlatList
        data={members}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        ItemSeparatorComponent={RowSeparator}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <View style={styles.listHeader}>
            <Text style={[text.secondary, styles.intro]}>{words.intro}</Text>
            <View style={[shapes.input, styles.searchField]}>
              <Ionicons name="search" size={18} color={colors.inkFaint} />
              <TextInput
                style={styles.searchInput}
                value={search}
                placeholder="Search by name or email"
                placeholderTextColor={colors.inkFaint}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                clearButtonMode="while-editing"
                accessibilityLabel="Search your members by name or email"
                onChangeText={onSearchChange}
              />
              {searching ? <ActivityIndicator size="small" color={accent.azure} /> : null}
            </View>
            {/* While the answer to a search is on its way, the old number would be wrong. */}
            <SectionTitle style={styles.count}>{searching ? 'Searching…' : countLine(kind, page, isSearching)}</SectionTitle>
            {/* Said above the list, beside the admins it is about: why they have no button. */}
            {showRemovalNote ? <Text style={[text.footnote, styles.note]}>{ADMIN_REMOVAL_NOTE}</Text> : null}
          </View>
        }
        renderItem={({ item, index }) => {
          const action = rowActionFor(kind, item);
          const label = typeLabel(item.type);
          return (
            <View
              style={[
                styles.row,
                index === 0 ? styles.rowFirst : null,
                index === members.length - 1 ? styles.rowLast : null,
              ]}
            >
              <Avatar uri={item.profile_picture_url} name={item.name} size={40} />
              <View style={styles.rowText}>
                <Text style={text.headline} numberOfLines={1}>
                  {item.name}
                  {item.is_you ? ' (you)' : ''}
                </Text>
                {item.email ? (
                  <Text style={text.secondary} numberOfLines={1}>
                    {item.email}
                  </Text>
                ) : null}
                {label ? (
                  <View style={styles.chipLine}>
                    <Chip label={label} kind={item.type === 'admin' ? 'accent' : 'success'} />
                  </View>
                ) : null}
              </View>
              {action ? (
                <Button
                  label={action.label}
                  size="small"
                  kind={action.kind === 'remove' ? 'quiet' : 'tinted'}
                  loading={busyId === item.id}
                  disabled={busyId !== null && busyId !== item.id}
                  onPress={() => ask(item, action)}
                  style={styles.rowButton}
                  accessibilityLabel={`${action.label}: ${item.name}`}
                />
              ) : null}
            </View>
          );
        }}
        ListEmptyComponent={
          <EmptyState
            icon="people-outline"
            title={isSearching ? 'Nobody matches that search.' : 'No members yet.'}
            hint={isSearching ? 'Check the spelling, or type part of the name or the email address.' : undefined}
          />
        }
        ListFooterComponent={
          <View style={styles.footer}>{loadingMore ? <ActivityIndicator color={accent.azure} /> : null}</View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  listContent: { paddingBottom: 40 },
  listHeader: { paddingHorizontal: GUTTER },
  intro: { marginTop: 8, marginBottom: 14 },
  searchField: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 0 },
  searchInput: { flex: 1, minHeight: 52, paddingVertical: 0, fontSize: 17, color: colors.ink },
  count: { marginTop: 22 },
  retry: { marginTop: 16, alignSelf: 'stretch' },

  /* The members are one white block: the list draws it row by row, so the first and the
     last row carry the rounded corners. */
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 64,
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 12,
    marginHorizontal: GUTTER,
    backgroundColor: colors.card,
  },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  chipLine: { flexDirection: 'row', marginTop: 4 },
  rowButton: { minWidth: 96 },
  rowFirst: { borderTopLeftRadius: radius.group, borderTopRightRadius: radius.group },
  rowLast: { borderBottomLeftRadius: radius.group, borderBottomRightRadius: radius.group },
  separator: { marginHorizontal: GUTTER, backgroundColor: colors.card },
  /* Clears the row's picture: 12 (row padding) + 40 (picture) + 12 (gap). */
  rowDivider: { marginLeft: 64 },

  footer: { paddingHorizontal: GUTTER, paddingTop: 14 },
  note: { marginBottom: 12 },
});
