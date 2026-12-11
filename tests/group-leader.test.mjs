// Group Leaders and App admins in the Groups tab (lib/group-permissions.ts). Run with `npm test`.
// The same file is in both phone apps.
//
// A Group Leader is a member type one step below an App admin: they may create groups and
// have full control of the groups they create. App admins keep full authority over every
// group, including those. The server enforces all of it; this is what the app shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  canCreateGroups,
  canManageGroup,
  canPostInGroup,
  groupNotice,
  joinActionFor,
  joinsAtOnce,
} from '../lib/group-permissions.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const code = (path) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const plainMember = { is_admin: false, is_group_leader: false };
const groupLeader = { is_admin: false, is_group_leader: true };
const appAdmin = { is_admin: true, is_group_leader: false };

const privateGroup = { membership_state: 'none', visibility: 'private', status: 'active' };
const publicGroup = { membership_state: 'none', visibility: 'public', status: 'active' };
const asOwner = { membership_state: 'active', visibility: 'private', status: 'active', my_role: 'owner' };
const asGroupAdmin = { ...asOwner, my_role: 'admin' };
const asMember = { ...asOwner, my_role: 'member' };

// ------------------------------------------------------------ creating groups

test('App admins and Group Leaders see "Create group"; a plain member does not', () => {
  assert.equal(canCreateGroups(appAdmin), true);
  assert.equal(canCreateGroups(groupLeader), true);
  assert.equal(canCreateGroups(plainMember), false);
});

test('an older server, or a stored sign-in from before the update, reads as not a Group Leader', () => {
  // `is_group_leader` is simply missing there. An App admin still creates groups, as before.
  assert.equal(canCreateGroups({ is_admin: false }), false);
  assert.equal(canCreateGroups({ is_admin: true }), true);
  assert.equal(canCreateGroups({}), false);
  assert.equal(canCreateGroups(null), false);
  assert.equal(canCreateGroups(undefined), false);
});

test('the Groups tab and the New Group screen both go by that rule', () => {
  const tab = code('app/(tabs)/groups.tsx');
  assert.match(tab, /const canCreate = canCreateGroups\(user\);/);
  assert.match(tab, /onAdd=\{canCreate \? \(\) => router\.push\('\/group\/create'\) : undefined\}/);
  // The button has words for a screen reader, and the empty list tells them where it is.
  assert.match(tab, /addLabel="Create group"/);
  assert.doesNotMatch(tab, /user\?\.is_admin/);

  const create = code('app/group/create.tsx');
  assert.match(create, /const canCreate = canCreateGroups\(user\);/);
  assert.match(create, /if \(!canCreate\)/);
  assert.match(create, /Only church admins and group leaders can create groups\./);
});

test('someone just made a Group Leader gets the button without restarting the app', () => {
  // Coming to the Groups tab reads the member type again, for someone who cannot create yet.
  const tab = code('app/(tabs)/groups.tsx');
  assert.match(tab, /if \(!token \|\| canCreate\) return;/);
  assert.match(tab, /void refreshUser\(\);/);
  for (const app of ['context/AuthContext.tsx']) {
    const context = code(app);
    // Read at app start and on every refresh, and kept with the rest of the sign-in: both go
    // through the one place that turns the server's answer into the member the app keeps.
    const memberFrom = context.slice(context.indexOf('const memberFrom'), context.indexOf('const loadStoredData'));
    assert.match(memberFrom, /is_group_leader: fullUser\.is_group_leader === true,/);
    assert.equal(context.match(/memberFrom\(fullUser\)/g)?.length, 2, 'at app start and in refreshUser');
  }
});

// ------------------------------- a Group Leader runs the groups they created

test('a Group Leader manages a group they own, and only that', () => {
  assert.equal(canManageGroup(asOwner, groupLeader), true);
  assert.equal(canManageGroup(asGroupAdmin, groupLeader), true);
  // Someone else's group: a plain member there, or not in it at all.
  assert.equal(canManageGroup(asMember, groupLeader), false);
  assert.equal(canManageGroup(privateGroup, groupLeader), false);
  assert.equal(canManageGroup(publicGroup, groupLeader), false);
  assert.equal(canManageGroup(null, groupLeader), false);
});

test('a Group Leader asks to join someone else\'s private group like any member', () => {
  assert.equal(joinsAtOnce(privateGroup, groupLeader), false);
  assert.deepEqual(joinActionFor(privateGroup, groupLeader), { label: 'Ask to join', kind: 'tinted' });
  assert.match(groupNotice(privateGroup, groupLeader), /private group\. Ask to join/);
});

// ------------------------------------- App admins: full authority everywhere

test('an App admin manages every group, joined or not, whoever created it', () => {
  for (const group of [privateGroup, publicGroup, asMember, asOwner]) {
    assert.equal(canManageGroup(group, appAdmin), true);
  }
  assert.equal(canManageGroup(null, appAdmin), false);
});

test('an App admin joins a private group at once, so they are not told to ask', () => {
  assert.equal(joinsAtOnce(privateGroup, appAdmin), true);
  assert.deepEqual(joinActionFor(privateGroup, appAdmin), { label: 'Join group', kind: 'primary' });
  assert.equal(groupNotice(privateGroup, appAdmin), 'Join this group to see the feed.');
  // Nothing changes for anyone else, or when nobody is passed in.
  assert.deepEqual(joinActionFor(privateGroup, plainMember), { label: 'Ask to join', kind: 'tinted' });
  assert.deepEqual(joinActionFor(privateGroup), { label: 'Ask to join', kind: 'tinted' });
  assert.deepEqual(joinActionFor(publicGroup, plainMember), { label: 'Join group', kind: 'primary' });
  assert.match(groupNotice(privateGroup), /private group\. Ask to join/);
});

test('an App admin still has to be in a group to post in it', () => {
  assert.equal(canPostInGroup(privateGroup), false);
  assert.equal(canPostInGroup(asMember), true);
});

test('the group screen opens its menu to whoever manages the group', () => {
  const screen = code('app/group/[id]/index.tsx');
  assert.match(screen, /const canManage = canManageGroup\(group, user\);/);
  assert.match(screen, /const joinAction = joinActionFor\(group, user\);/);
  assert.match(screen, /const notice = groupNotice\(group, user\);/);
  // Members, Requests and Settings show for a member, and for an App admin who has not joined.
  assert.match(screen, /\{isMember \|\| canManage \? \(/);
  // "Leave group" stays for people who are in the group.
  assert.match(screen, /canLeaveGroup\(group\) \?/);
});

test('whoever manages a group may delete what is posted in it', () => {
  const screen = code('app/group/[id]/index.tsx');
  // PostCard's `isAdmin` is what offers "Delete" on other people's posts and comments.
  assert.match(screen, /isAdmin=\{canManage\}/);
  const card = code('components/PostCard.tsx');
  assert.match(card, /const canDeletePost = isAdmin \|\| isOwnPost;/);
  assert.match(card, /const canDeleteComment = isAdmin \|\| isOwnComment;/);
});

test('the Groups list offers an App admin "Join", not "Ask to join", on a private group', () => {
  const tab = code('app/(tabs)/groups.tsx');
  assert.match(tab, /const mustAsk = !joinsAtOnce\(group, user\);/);
  assert.match(tab, /label=\{mustAsk \? 'Ask to join' : 'Join'\}/);
});
