import type { Group } from './groups';

/**
 * What the person using the app may do in a group, and what the group screen says.
 *
 * The server decides every one of these for real; this file only decides what is shown.
 * A plain module (no React Native imports) so `npm test` can run it. The same file is in
 * both phone apps.
 */

/** The few things about a group these rules read. */
type GroupFacts = Partial<
  Pick<Group, 'membership_state' | 'status' | 'visibility' | 'my_role' | 'member_count' | 'has_pending_request'>
>;

/**
 * The few things about the signed-in person these rules read: their member type in the
 * church. `is_admin` is an App admin; `is_group_leader` is a Group Leader, one step below
 * (set in the church's dashboard, and sent by the server beside `is_admin`).
 */
type PersonFacts = { is_admin?: boolean | null; is_group_leader?: boolean | null };

const isChurchAdmin = (person: PersonFacts | null | undefined) => person?.is_admin === true;

/**
 * May the person create a group? App admins and Group Leaders may; a plain member may not.
 * This is what shows the "Create group" button on the Groups tab. The server enforces the
 * same rule (`canCreateGroups` in the website's `lib/member-types.ts`), and whoever creates
 * a group is its owner, which is what gives a Group Leader full control of their groups.
 */
export function canCreateGroups(person: PersonFacts | null | undefined): boolean {
  return person?.is_admin === true || person?.is_group_leader === true;
}

/**
 * May the person manage this group (its settings, members and requests, and deleting what
 * is posted in it)? The group's owner and group admins, and an App admin in any group of
 * their church, joined or not: App admins have full authority over every group, including
 * the ones Group Leaders create. Being a Group Leader gives nothing in someone else's group.
 */
export function canManageGroup(
  group: GroupFacts | null | undefined,
  person: PersonFacts | null | undefined
): boolean {
  if (!group) return false;
  return group.my_role === 'owner' || group.my_role === 'admin' || isChurchAdmin(person);
}

const isMember = (group: GroupFacts | null | undefined) => group?.membership_state === 'active';
const isArchived = (group: GroupFacts | null | undefined) => group?.status === 'archived';
const hasPendingRequest = (group: GroupFacts | null | undefined) =>
  group?.membership_state === 'pending' || Boolean(group?.has_pending_request);

/**
 * May the person post inside this group?
 *
 * Yes for every active member: owner, group admin and plain member alike. The church's
 * own "All app users can post in the app" setting (`appData.canAllUsersPost`) only decides
 * who may post on the Home feed, so a church that keeps it off still has its members
 * posting inside the groups they belong to. An archived group takes no new posts (the
 * server answers 400), so it is not offered. The server enforces the same rule
 * (`canPostInGroup` on the website's `/api/v1/groups/:id/posts`).
 */
export function canPostInGroup(group: GroupFacts | null | undefined): boolean {
  return isMember(group) && !isArchived(group);
}

/**
 * Does joining let this person in at once? Yes for a public group, and yes for an App admin
 * in any group: the server lets a church admin in without anyone's approval
 * (`joinsWithoutApproval` on the website). Everyone else asks, and waits, for a private one.
 */
export function joinsAtOnce(
  group: GroupFacts | null | undefined,
  person?: PersonFacts | null
): boolean {
  return group?.visibility !== 'private' || isChurchAdmin(person);
}

/**
 * The button that lets someone who is not in the group in: "Join group" when the server lets
 * them in at once (a public group, or an App admin in any group) and "Ask to join" for a
 * private one (an owner or admin approves). `null` when there is nothing to press: they are
 * already in, they already asked, or the group is archived and takes no new members.
 */
export function joinActionFor(
  group: GroupFacts | null | undefined,
  person?: PersonFacts | null
): { label: string; kind: 'primary' | 'tinted' } | null {
  if (!group || isMember(group) || isArchived(group) || hasPendingRequest(group)) return null;
  return joinsAtOnce(group, person)
    ? { label: 'Join group', kind: 'primary' }
    : { label: 'Ask to join', kind: 'tinted' };
}

/** The grey note at the top of a group, or `null` when there is nothing to say. */
export function groupNotice(group: GroupFacts | null | undefined, person?: PersonFacts | null): string | null {
  if (!group) return null;
  if (isMember(group)) {
    return isArchived(group) ? 'This group is archived. It no longer takes new posts or new members.' : null;
  }
  if (isArchived(group)) return 'This group is archived and no longer takes new members.';
  if (hasPendingRequest(group)) return 'Your request to join is waiting for approval.';
  return joinsAtOnce(group, person)
    ? 'Join this group to see the feed.'
    : 'This is a private group. Ask to join to see the feed.';
}

/** Whether the group screen offers "Leave group": only to someone who is in the group. */
export function canLeaveGroup(group: GroupFacts | null | undefined): boolean {
  return isMember(group);
}

/**
 * What to tell someone who taps "Leave group". The server hands the group to another member
 * when its owner leaves, but a group whose only member is its owner would be left empty, so
 * that owner is pointed to "Delete group" in the settings instead.
 */
export function leaveGroupMessage(group: GroupFacts | null | undefined): { blocked: boolean; message: string } {
  const again =
    group?.visibility === 'private' ? 'You will need to ask to join again.' : 'You can join again any time.';
  if (group?.my_role === 'owner') {
    if (typeof group.member_count === 'number' && group.member_count <= 1) {
      return {
        blocked: true,
        message: 'You are the only member. To close this group, delete it in the group settings.',
      };
    }
    return { blocked: false, message: `Another member will become the owner. ${again}` };
  }
  return { blocked: false, message: `You will stop getting this group's posts. ${again}` };
}
