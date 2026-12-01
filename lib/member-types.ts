import axios from 'axios';

/**
 * App admins and Group leaders, chosen from inside the app (T.J., 2026-12-01).
 * The same file is in both phone apps.
 *
 * The menu under the person's picture has "App admins" and "Group leaders" for App admins and
 * for the people who run the church (its owner and its Dashboard team). Nobody else sees them.
 *
 * WHO MAY DO WHAT IS DECIDED BY THE SERVER, not here (`lib/member-roles.ts` in the website's
 * repo). `GET /member-types` sends, with every member, `can`: the buttons this person may be
 * shown for them. This file only turns that into words, and holds the one rule the app needs
 * before it has asked the server anything: whether to show the two menu rows at all.
 *
 *   - App admins and the people who run the church add App admins and Group leaders, and
 *     remove Group leaders.
 *   - Only the people who run the church remove ANOTHER App admin.
 *   - An App admin can stop being one themselves.
 *   - A Group leader or a regular member sees neither option.
 */

export const API_URL = 'https://appmychurch.com/api/v1';

export type MemberType = 'member' | 'group_leader' | 'admin';
export type MemberTypeScreen = 'admins' | 'group_leaders';

export interface MemberTypeActions {
  make_admin: boolean;
  remove_admin: boolean;
  make_group_leader: boolean;
  remove_group_leader: boolean;
}

export interface ListedMember {
  id: string;
  name: string;
  email: string;
  profile_picture_url: string | null;
  type: MemberType;
  is_admin: boolean;
  is_group_leader: boolean;
  is_you: boolean;
  can: MemberTypeActions;
}

export interface MemberTypesViewer {
  id: string;
  is_admin: boolean;
  /** The church's owner, or on its Dashboard team. */
  runs_church: boolean;
  /** Only in the answer to a change: may they still open these screens? */
  can_manage?: boolean;
}

export interface MemberTypesPage {
  viewer: MemberTypesViewer;
  counts: { members: number; admins: number; group_leaders: number };
  matches: number;
  page: number;
  total_pages: number;
  has_more: boolean;
  members: ListedMember[];
}

/**
 * Show "App admins" and "Group leaders" in the menu? App admins, and the people who run the
 * church. A sign-in stored by an older version of the app has no `runs_church`, which reads
 * as false until the app next reads the person from the server.
 */
export function canManageMemberTypes(
  person: { is_admin?: boolean | null; runs_church?: boolean | null } | null | undefined
): boolean {
  return person?.is_admin === true || person?.runs_church === true;
}

/** What each screen is called and says about itself. */
export const SCREEN_WORDS: Record<
  MemberTypeScreen,
  { title: string; intro: string; one: string; many: string }
> = {
  admins: {
    title: 'App admins',
    intro:
      'App admins can post and comment at any time, add events and videos, remove posts and comments, and manage every group.',
    one: 'App admin',
    many: 'App admins',
  },
  group_leaders: {
    title: 'Group leaders',
    intro: 'Group leaders can create groups in the Groups tab. They run the groups they create.',
    one: 'Group leader',
    many: 'Group leaders',
  },
};

/** The small label beside a name. A regular member has none. */
export function typeLabel(type: MemberType | undefined | null): string | null {
  if (type === 'admin') return 'App admin';
  if (type === 'group_leader') return 'Group leader';
  return null;
}

export interface RowAction {
  /** The words on the button. */
  label: string;
  /** The type the member has after the button is pressed. */
  to: MemberType;
  kind: 'make' | 'remove';
}

/**
 * The one button a row shows on a screen, or null when there is nothing this person may do
 * with that member. It only ever offers what the server said is allowed (`member.can`).
 */
export function rowActionFor(screen: MemberTypeScreen, member: ListedMember | null | undefined): RowAction | null {
  const can = member?.can;
  if (!member || !can) return null;
  if (screen === 'admins') {
    if (can.remove_admin) return { label: member.is_you ? 'Remove me' : 'Remove admin', to: 'member', kind: 'remove' };
    if (can.make_admin) return { label: 'Make admin', to: 'admin', kind: 'make' };
    return null;
  }
  if (can.remove_group_leader) return { label: 'Remove leader', to: 'member', kind: 'remove' };
  if (can.make_group_leader) return { label: 'Make leader', to: 'group_leader', kind: 'make' };
  return null;
}

/** The question asked before a change, in plain words. */
export function confirmWordsFor(
  screen: MemberTypeScreen,
  member: ListedMember,
  action: RowAction
): { title: string; message: string; confirm: string } {
  const name = (member.name || '').trim() || 'this member';
  if (screen === 'admins') {
    if (action.kind === 'make') {
      return {
        title: `Make ${name} an App admin?`,
        message:
          'They will be able to post and comment at any time, add events and videos, remove posts and comments, and manage every group.',
        confirm: 'Make App admin',
      };
    }
    if (member.is_you) {
      return {
        title: 'Stop being an App admin?',
        message: 'You will be a regular member. Another App admin can make you an App admin again.',
        confirm: 'Remove me',
      };
    }
    return {
      title: `Remove ${name} as an App admin?`,
      message: 'They stay a member. They can no longer do what App admins do.',
      confirm: 'Remove App admin',
    };
  }
  if (action.kind === 'make') {
    return {
      title: `Make ${name} a Group leader?`,
      message:
        'They will be able to create groups in the Groups tab, and they run the groups they create. They need the newest version of the app.',
      confirm: 'Make Group leader',
    };
  }
  return {
    title: `Remove ${name} as a Group leader?`,
    message: 'They stay a member and keep the groups they already created. They can no longer create new groups.',
    confirm: 'Remove Group leader',
  };
}

/** "5 App admins · 80 members", or how many were found by a search. */
export function countLine(screen: MemberTypeScreen, page: MemberTypesPage | null, searching: boolean): string {
  if (!page) return '';
  if (searching) return page.matches === 1 ? '1 member found' : `${page.matches} members found`;
  const words = SCREEN_WORDS[screen];
  const holders = screen === 'admins' ? page.counts.admins : page.counts.group_leaders;
  const members = page.counts.members;
  return `${holders} ${holders === 1 ? words.one : words.many} · ${members} ${members === 1 ? 'member' : 'members'}`;
}

/**
 * Shown under the list on the App admins screen to an App admin who does not run the church,
 * so "why is there no Remove button on the other admins?" is answered on the screen.
 */
export const ADMIN_REMOVAL_NOTE =
  "Only your church's owner or a Dashboard team member can remove another App admin. You can remove yourself.";

/** What the server said, or a plain sentence when it said nothing a person can use. */
export function memberTypesErrorMessage(error: any, fallback: string): string {
  const message = error?.response?.data?.message;
  if (typeof message === 'string' && message.trim() && message !== 'Internal server error') return message;
  if (!error?.response) return 'Check your internet connection and try again.';
  return fallback;
}

/** The address after the "?": which type comes first, the page, and what was typed (if anything). */
export function memberTypesQuery(options: { screen: MemberTypeScreen; search?: string; page?: number }): string {
  const page = Number.isInteger(options.page) && (options.page as number) > 0 ? options.page : 1;
  const search = (options.search ?? '').trim();
  return `first=${options.screen}&page=${page}${search ? `&search=${encodeURIComponent(search)}` : ''}`;
}

const authHeaders = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

export const memberTypesApi = {
  /** One page of the church's members; the people who have the screen's type come first. */
  async list(
    token: string,
    options: { screen: MemberTypeScreen; search?: string; page?: number }
  ): Promise<MemberTypesPage> {
    const res = await axios.get(`${API_URL}/member-types?${memberTypesQuery(options)}`, authHeaders(token));
    return res.data;
  },

  /** Make one member a regular member, a Group leader or an App admin. */
  async setType(
    token: string,
    memberId: string,
    type: MemberType
  ): Promise<{ member: ListedMember; viewer: MemberTypesViewer }> {
    const res = await axios.patch(
      `${API_URL}/member-types/${encodeURIComponent(memberId)}`,
      { type },
      authHeaders(token)
    );
    return res.data;
  },
};
