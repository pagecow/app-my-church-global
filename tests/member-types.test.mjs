// "App admins" and "Group leaders" in the menu under the person's picture (lib/member-types.ts).
// Run with `npm test`. The same file is in both phone apps.
//
// T.J., 2026-12-01: App admins and the people who run the church (its owner and Dashboard team)
// choose App admins and Group leaders from the app. Only the people who run the church remove
// ANOTHER App admin; an App admin can stop being one themselves; a Group leader or a regular
// member sees neither option. The server decides who may do what and sends, with every member,
// the buttons to show (`can`). This file checks what the app does with that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ADMIN_REMOVAL_NOTE,
  SCREEN_WORDS,
  canManageMemberTypes,
  confirmWordsFor,
  countLine,
  memberTypesErrorMessage,
  memberTypesQuery,
  rowActionFor,
  typeLabel,
} from '../lib/member-types.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const code = (path) => read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const nothing = { make_admin: false, remove_admin: false, make_group_leader: false, remove_group_leader: false };
const person = (type, can = {}, extra = {}) => ({
  id: 'm1',
  name: 'Amber Cook',
  email: 'amber@example.org',
  profile_picture_url: null,
  type,
  is_admin: type === 'admin',
  is_group_leader: type === 'group_leader',
  is_you: false,
  can: { ...nothing, ...can },
  ...extra,
});

// ------------------------------------------------------------- who sees the menu rows

test('App admins and the people who run the church see the two menu rows; nobody else does', () => {
  assert.equal(canManageMemberTypes({ is_admin: true, runs_church: false }), true);
  assert.equal(canManageMemberTypes({ is_admin: false, runs_church: true }), true);
  // A Group leader and a regular member.
  assert.equal(canManageMemberTypes({ is_admin: false, is_group_leader: true, runs_church: false }), false);
  assert.equal(canManageMemberTypes({ is_admin: false, runs_church: false }), false);
});

test('an older server, or a sign-in stored before the update, reads as not running the church', () => {
  // `runs_church` is simply missing there. An App admin still sees the rows.
  assert.equal(canManageMemberTypes({ is_admin: false }), false);
  assert.equal(canManageMemberTypes({ is_admin: true }), true);
  assert.equal(canManageMemberTypes({}), false);
  assert.equal(canManageMemberTypes(null), false);
  assert.equal(canManageMemberTypes(undefined), false);
});

test('the menu shows the rows by that rule, with words, and only then', () => {
  const navbar = code('components/Navbar.tsx');
  assert.match(navbar, /const canChooseTypes = canManageMemberTypes\(user\);/);
  assert.match(navbar, /\{canChooseTypes \? \(/);
  assert.match(navbar, /label="App admins" onPress=\{\(\) => go\('\/app-admins'\)\}/);
  assert.match(navbar, /label="Group leaders" onPress=\{\(\) => go\('\/group-leaders'\)\}/);
  // Both rows are inside the one block that is only drawn for someone who may choose.
  const block = navbar.slice(navbar.indexOf('{canChooseTypes ? ('), navbar.indexOf('appData?.apple_app_store_link || appData?.google_app_store_link'));
  assert.ok(block.includes('label="App admins"') && block.includes('label="Group leaders"'));
  // A church without the Groups tab has no Group leaders row.
  assert.match(block, /\{hasGroups \? \(/);
  assert.match(navbar, /features\?\.groups !== false/);
  assert.doesNotMatch(navbar, /user\?\.is_admin/);
});

test('someone just made an App admin gets the rows without restarting the app', () => {
  const navbar = code('components/Navbar.tsx');
  // Opening the menu reads the member type again, for someone who cannot choose yet.
  assert.match(navbar, /onPress=\{openMenu\}/);
  assert.match(navbar, /if \(token && !canChooseTypes && Date\.now\(\) - lastTypeCheckAt\.current > MEMBER_TYPE_CHECK_INTERVAL_MS\)/);
  assert.match(navbar, /void refreshUser\(\);/);
  // Read at app start and on every refresh, and kept with the rest of the sign-in: both go
  // through the one place that turns the server's answer into the member the app keeps.
  const context = code('context/AuthContext.tsx');
  const memberFrom = context.slice(context.indexOf('const memberFrom'), context.indexOf('const loadStoredData'));
  assert.match(memberFrom, /runs_church: fullUser\.runs_church === true,/);
  assert.equal(context.match(/memberFrom\(fullUser\)/g)?.length, 2, 'at app start and in refreshUser');
});

// ------------------------------------------------------------- the one button on a row

test('the App admins screen: the button is whatever the server allows, in words', () => {
  assert.deepEqual(rowActionFor('admins', person('member', { make_admin: true, make_group_leader: true })), {
    label: 'Make admin',
    to: 'admin',
    kind: 'make',
  });
  // A Group leader can be made an App admin from this screen.
  assert.equal(rowActionFor('admins', person('group_leader', { make_admin: true, remove_group_leader: true }))?.label, 'Make admin');
  // Someone who runs the church looking at an App admin.
  assert.deepEqual(rowActionFor('admins', person('admin', { remove_admin: true })), {
    label: 'Remove admin',
    to: 'member',
    kind: 'remove',
  });
  // An App admin looking at ANOTHER App admin: the server allows nothing, so there is no button.
  assert.equal(rowActionFor('admins', person('admin')), null);
  // Themselves.
  assert.equal(rowActionFor('admins', person('admin', { remove_admin: true }, { is_you: true }))?.label, 'Remove me');
});

test('the Group leaders screen: make, remove, and nothing for an App admin', () => {
  assert.deepEqual(rowActionFor('group_leaders', person('member', { make_admin: true, make_group_leader: true })), {
    label: 'Make leader',
    to: 'group_leader',
    kind: 'make',
  });
  assert.deepEqual(rowActionFor('group_leaders', person('group_leader', { make_admin: true, remove_group_leader: true })), {
    label: 'Remove leader',
    to: 'member',
    kind: 'remove',
  });
  // An App admin can already do all a Group leader can; even someone who may remove them as
  // an admin is not offered anything about them on this screen.
  assert.equal(rowActionFor('group_leaders', person('admin', { remove_admin: true })), null);
});

test('a row with nothing to go on has no button', () => {
  assert.equal(rowActionFor('admins', null), null);
  assert.equal(rowActionFor('admins', undefined), null);
  assert.equal(rowActionFor('group_leaders', { id: 'x', name: 'X' }), null);
  // The app never offers what the server did not: every flag false means no button, either screen.
  for (const type of ['member', 'group_leader', 'admin']) {
    assert.equal(rowActionFor('admins', person(type)), null);
    assert.equal(rowActionFor('group_leaders', person(type)), null);
  }
});

// ------------------------------------------------------------- the words

test('every change asks first, and says what it means', () => {
  const make = confirmWordsFor('admins', person('member'), { label: 'Make admin', to: 'admin', kind: 'make' });
  assert.equal(make.title, 'Make Amber Cook an App admin?');
  assert.match(make.message, /manage every group/);
  assert.equal(make.confirm, 'Make App admin');

  const remove = confirmWordsFor('admins', person('admin'), { label: 'Remove admin', to: 'member', kind: 'remove' });
  assert.equal(remove.title, 'Remove Amber Cook as an App admin?');
  assert.match(remove.message, /stay a member/);

  const me = confirmWordsFor('admins', person('admin', {}, { is_you: true }), { label: 'Remove me', to: 'member', kind: 'remove' });
  assert.equal(me.title, 'Stop being an App admin?');
  assert.match(me.message, /Another App admin can make you an App admin again/);

  const leader = confirmWordsFor('group_leaders', person('member'), { label: 'Make leader', to: 'group_leader', kind: 'make' });
  assert.equal(leader.title, 'Make Amber Cook a Group leader?');
  assert.match(leader.message, /create groups in the Groups tab/);

  const noLeader = confirmWordsFor('group_leaders', person('group_leader'), { label: 'Remove leader', to: 'member', kind: 'remove' });
  assert.equal(noLeader.title, 'Remove Amber Cook as a Group leader?');
  assert.match(noLeader.message, /keep the groups they already created/);

  // A member with no name is still asked about in a sentence.
  assert.equal(confirmWordsFor('admins', person('member', {}, { name: '  ' }), { label: 'x', to: 'admin', kind: 'make' }).title, 'Make this member an App admin?');
});

test('the label beside a name, and the line above the list', () => {
  assert.equal(typeLabel('admin'), 'App admin');
  assert.equal(typeLabel('group_leader'), 'Group leader');
  assert.equal(typeLabel('member'), null);
  assert.equal(typeLabel(undefined), null);

  const page = { counts: { members: 80, admins: 5, group_leaders: 1 }, matches: 80 };
  assert.equal(countLine('admins', page, false), '5 App admins · 80 members');
  assert.equal(countLine('group_leaders', page, false), '1 Group leader · 80 members');
  assert.equal(countLine('group_leaders', { counts: { members: 1, admins: 1, group_leaders: 0 }, matches: 1 }, false), '0 Group leaders · 1 member');
  // While searching it says how many were found.
  assert.equal(countLine('admins', { ...page, matches: 2 }, true), '2 members found');
  assert.equal(countLine('admins', { ...page, matches: 1 }, true), '1 member found');
  assert.equal(countLine('admins', null, false), '');
});

test('nothing the app says here mentions plans, prices or paying', () => {
  const everything = [
    ADMIN_REMOVAL_NOTE,
    ...Object.values(SCREEN_WORDS).flatMap((w) => Object.values(w)),
    read('components/MemberTypeScreen.tsx'),
  ].join('\n');
  assert.doesNotMatch(everything, /\b(plan|plans|price|prices|upgrade|subscription|pay|paid)\b|\$\d/i);
  assert.doesNotMatch(everything, /appmychurch\.com/i);
});

test('an error is said in words a person can use', () => {
  const refused = { response: { status: 403, data: { message: "Only your church's owner or a Dashboard team member can remove another App admin." } } };
  assert.match(memberTypesErrorMessage(refused, 'Please try again.'), /Dashboard team member/);
  assert.equal(memberTypesErrorMessage({ response: { status: 500, data: { message: 'Internal server error' } } }, 'Please try again.'), 'Please try again.');
  assert.equal(memberTypesErrorMessage({ response: { status: 500, data: {} } }, 'Please try again.'), 'Please try again.');
  // No answer at all: the phone is offline.
  assert.equal(memberTypesErrorMessage(new Error('Network Error'), 'Please try again.'), 'Check your internet connection and try again.');
});

// ------------------------------------------------------------- talking to the server

test('the list is asked for by screen, page and what was typed', () => {
  assert.equal(memberTypesQuery({ screen: 'admins' }), 'first=admins&page=1');
  assert.equal(memberTypesQuery({ screen: 'group_leaders', page: 3 }), 'first=group_leaders&page=3');
  assert.equal(memberTypesQuery({ screen: 'admins', search: '  Lotz & Co ' }), 'first=admins&page=1&search=Lotz%20%26%20Co');
  assert.equal(memberTypesQuery({ screen: 'admins', search: '   ' }), 'first=admins&page=1');
  assert.equal(memberTypesQuery({ screen: 'admins', page: 0 }), 'first=admins&page=1');
  // The church is never sent: the server uses the signed-in member's own.
  assert.doesNotMatch(code('lib/member-types.ts'), /appId/);
});

test('the screen shows only what the server allows, asks before a change, and reads the list again after', () => {
  const screen = code('components/MemberTypeScreen.tsx');
  assert.match(screen, /const action = rowActionFor\(kind, item\);/);
  assert.match(screen, /\{action \? \(/);
  assert.match(screen, /onPress=\{\(\) => ask\(item, action\)\}/);
  assert.match(screen, /const question = confirmWordsFor\(kind, member, action\);/);
  assert.match(screen, /Alert\.alert\(question\.title, question\.message,/);
  assert.match(screen, /memberTypesApi\.setType\(token, member\.id, action\.to\)/);
  assert.match(screen, /await load\(searchRef\.current\);/);
  // Someone who stopped being an App admin themselves leaves the screen, and the app knows.
  assert.match(screen, /if \(member\.is_you\) \{\s*await refreshUser\(\);\s*if \(answer\.viewer\?\.can_manage === false\) \{\s*router\.back\(\);/);
  // The search box, and a sentence instead of a blank screen for someone who may not be here.
  assert.match(screen, /placeholder="Search by name or email"/);
  assert.match(screen, /Only App admins can open this/);
  // An App admin who does not run the church is told why other admins have no button, above
  // the list (in the header), where those admins are.
  assert.match(screen, /kind === 'admins' && page\?\.viewer\?\.is_admin === true && page\?\.viewer\?\.runs_church !== true/);
  const header = screen.slice(screen.indexOf('ListHeaderComponent='), screen.indexOf('renderItem='));
  assert.match(header, /\{showRemovalNote \? <Text style=\{\[text\.footnote, styles\.note\]\}>\{ADMIN_REMOVAL_NOTE\}<\/Text> : null\}/);
  // While a search is on its way the line above the list says so, not the old number.
  assert.match(header, /searching \? 'Searching…' : countLine\(kind, page, isSearching\)/);
});

test('both screens exist and are the same screen with a different list first', () => {
  assert.match(read('app/app-admins.tsx'), /<MemberTypeScreen kind="admins" \/>/);
  assert.match(read('app/group-leaders.tsx'), /<MemberTypeScreen kind="group_leaders" \/>/);
  const layout = read('app/_layout.tsx');
  assert.match(layout, /<Stack\.Screen name="app-admins" \/>/);
  assert.match(layout, /<Stack\.Screen name="group-leaders" \/>/);
});
