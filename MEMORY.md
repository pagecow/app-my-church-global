# Project memory

Durable lessons recorded by coding agents working in this project. The engine reads this file at the start of every session and shows it to the next agent — append anything the next session should know.


## 2026-11-09 21:29:38

## Groups feature — app side implemented (backend still missing)

**The backend is NOT in this repo.** The app talks to `https://appmychurch.com/api/v1` (hardcoded `API_URL` in ~12 files). No backend source is present in any known project folder. So the plan's "Groups 1 · Schema & API" and most of "Groups 2 · Push Wiring" cannot be written from here — they need the server repo.

**Built here (Groups 3 + the flag):**
- `lib/groups.ts` — typed client for the agreed contract (`/groups`, `/groups/:id/members|invites|requests|posts`). Calls 404 until the backend lands.
- `hooks/usePaginatedPosts.ts` — the pagination state machine extracted from Home. Home and the group feed now share it. Three behaviours are load-bearing: `canLoadMoreOnEndReachedRef` (FlatList fires onEndReached on mount — without it the feed prefetches to the end), dedupe-by-id (offset shift duplicates a row), and the 5-minute AppState background refresh.
- Screens: `app/(tabs)/groups.tsx`, `app/group/create.tsx`, `app/group/[id]/{index,members,requests,settings}.tsx`.
- Route shape: `app/group/[id]/index.tsx` (folder + index) rather than `app/group/[id].tsx`, to avoid a file/directory collision with the nested screens.

**Rollout flag:** everything is gated on `appData.groups_enabled` (added as optional to `AppData`). When false the Groups tab is `href: null`, the Notifications tab keeps its old slot, and the Navbar bell is hidden — so the release is inert for church 23468 etc. The server must actually start sending the field.

**Pre-existing bug fixed:** `app/create-post.tsx` had `as const` on a ternary (`bucket: (cond ? 'a' : 'b') as const`), which is TS1355 and broke `tsc --noEmit` for the whole project. Replaced with the union it intended.

**Verification done:** `npx tsc --noEmit` clean; `npx expo export --platform ios` bundles (4.39 MB hbc). NOT verified: any live API behaviour — no endpoint exists yet. Do not claim end-to-end works until the backend ships.

## 2026-11-09 21:33:48

## Supabase IS the App My Church database (connected 2026-11-09)

Project: **ddxltcnayzszuxnyabqj** ("App My Church", us-west-2, PG 17), org `thbgiczxhafvdaslkcsd` (McCarty Ventures). 32 tables matching the app exactly (`apps`, `church_users`, `posts`, `post_media`, `likes`, `comments`, …).

**But there are ZERO Edge Functions.** The HTTP layer at `https://appmychurch.com/api/v1` is a separate service that is NOT in this repo and NOT in Supabase. So Supabase gives the DATABASE only — the endpoint work in "Groups 1 · Schema & API" (cards 2-7) and "Groups 2 · Push Wiring" still has no codebase here. Writing them as Supabase Edge Functions would be a new architecture decision, not a refactor.

**Schema conventions (match these in any new migration):** ids are `text` with no default (server supplies); `app_id` = the church (Native Notify's "app" means 23936, this app's means a church); `timestamp without time zone`; snake_case. `apps` already carries per-church `native_notify_app_id` + `native_notify_app_token`, so push credentials ARE server-side already — the problem is only the client's `FALLBACK_NN_APP_TOKEN`.

**Applied:** `supabase/migrations/20261109000000_groups.sql` — groups, group_members, group_invites, group_join_requests + `posts.group_id` + `idx_posts_group` (partial, `where group_id is not null`). Verified after: 4 tables at 0 rows, posts still 1476, `posts_with_group` = 0, so every existing post stayed church-wide. No data touched.

**Critical, unresolved:** RLS is DISABLED on all 32 public tables (Supabase advisory `rls_disabled`, level ERROR), including `users` and `church_users` which hold password columns. Do NOT run the remediation `ALTER TABLE … ENABLE ROW LEVEL SECURITY` blindly — with no policies it blocks everything, and if the API server connects with the anon key rather than service_role it would take the whole app down. This needs a deliberate decision, not a lint fix.

## 2026-11-10 14:21:45

## Groups device-test church (created 2026 — delete when done)

A dedicated throwaway church exists so the Groups push test never touches a live church.

```
app id          736377ff-419e-42ac-8713-5eac8ee8bb44   ("Groups Test")
church_user id  70ea7758-55c5-4cb6-8bea-b2f0e478a099
email           tj+groups@nativenotify.com
password        (removed from this file on 2026-11-19: this repo is public. Ask T.J.)
indie id        c20645a4-307a-48f3-8bfc-8cdc42449ff4
Native Notify   23936  (classic)
groups_enabled  true   <- the ONLY app with the flag on
```

- `POST /api/v1/login` verified live: 200 + JWT for these credentials.
- Password hashing is `SHA256(password).toString()` from crypto-js (lowercase hex) — `encode(sha256('X'::bytea),'hex')` in Postgres produces the same value.
- `apps.userId` is NOT NULL and references `public.users.id`, so a church needs three rows: users -> apps -> church_users.
- AppMyChurch.com (`6a41a4c6…`) had the flag for the first attempt; it is now OFF and its test group `c6599e00…` is deleted. Native Notify topic `grp-c6599e00…` may still exist server-side.
- Cleanup: delete church_users, then apps, then users for that app id; drop any groups rows.

## 2026-11-10 14:48:56

## Native Notify classic topic subscribe — the field is `followerSubID`

Verified live against app 23936 (2026-11-10).

```
POST https://app.nativenotify.com/api/post/follower
{ "appId": 23936, "appToken": "...", "followerSubID": "<indie id>", "masterSubID": "grp-<groupId>" }
→ 201 "Follower Indie ID posted!"
```

**Trap:** sending `subID` instead of `followerSubID` is silently ignored and answers
`201 "Follower sub id already exists"`. The topic does NOT gain the subscriber — count stays
at its previous value while the response reads like success. Always confirm with
`GET /api/topic/group/<topic>/<appId>/<appToken>` and compare `topic_group_sub_count` to the
active member count. Never trust the subscribe response.

`lib/groups/native-notify.ts` in `app-my-church` already uses the correct field name, so this
only bites hand-rolled probes.

Topic created by `POST /api/post/follow/master` with `isTopicGroup: true` + `masterSubID`
automatically includes the creator as the first subscriber.

## 2026-11-10 15:37:31

## EAS builds — four traps, in the order they bit (learned the hard way)

**1. The global `eas` on this machine is 12.3.0 — SDK 49 era. Do not use it.**
It bundles `@expo/prebuild-config@6.7.3` + `expo-modules-autolinking@1.11.2`, and
line 36 of its `importExpoModulesAutolinking.js` throws
"The 'expo-modules-autolinking' package has been found, but it seems to be
incompatible with '@expo/prebuild-config'" against this SDK 54 project.

The trap: `eas build --platform all` **queues the Android build, then dies on the
iOS half** — so you get a real Android build plus a confusing error, and no iOS
build at all. The message appears *before* upload, right after "Loaded env
configuration", which is the tell that it is a local CLI failure, not a build.

Workaround that works: `npx --yes eas-cli@latest build --platform ios ...`
Permanent fix: `npm install -g eas-cli@latest`.

**2. `babel-preset-expo` was never declared.** `babel.config.js` references it
but it survived only as a hoisted transitive copy. `npm dedupe` (needed for the
next trap) removed it, and every Metro bundle failed with
"Cannot find module 'babel-preset-expo'". Now declared at `~54.0.10`.

**3. Duplicate native module.** `expo-font` was installed twice (14.0.12 under
`node_modules/expo/node_modules/`, 14.0.11 at root). Native builds allow one
copy. `npm dedupe` fixes it.

**4. `expo-video@55.0.10` (SDK 55) sat inside an SDK 54 project.** Fixed to
`~3.0.16` via `npx expo install --fix` — which then fails at the very end with
"Cannot automatically write to dynamic config at app.config.js"; the version
fix still applies, only the cosmetic plugin step is skipped.

**Verification that works locally (no device, no queue):**
`npx expo export --platform android` / `--platform ios` reproduces the exact
"Bundle JavaScript" failure EAS reports. Do this before spending a 20-minute
build. `npx expo prebuild --platform android --no-install` reproduces the native
side (remember to `rm -rf android` and `git checkout -- .` afterwards).

**`eas build:view --json` is unsupported**; `eas build:list --json` works and is
the reliable way to poll status by id.

Builds at commit `f2853470`: Android `3706c899`, iOS `33d380d2`.

## 2026-11-10 19:15:52

## Two repos, two jobs — do not confuse them

- **`app-my-church`** = Next.js server at appmychurch.com. It hosts the **website** AND the **`/api/v1` REST API that the Expo apps call**. Editing it is not "editing the iframe"; it is editing the backend.
- **`app-my-church-global`** (this repo) and **`amc-central-community-church`** = the actual Expo apps. They talk to that API directly. `API_URL` is hardcoded to `https://appmychurch.com/api/v1` in ~12 files.
- EAS project `app-my-church-global`, bundle `com.amc.appmychurchglobal`, ascAppId `6736629497`.

## Signup bug — root cause and where the fix actually lives

The Expo signup screen is **`app/signup.tsx`** (this repo). Its guard was already correct: `if (!name || !email || !password)` and `if (birthDate && !isAtLeast13(birthDate))`. It sends `birth_date: birthDate ? formatDateForApi(birthDate) : ''` — an **empty string** when the date is skipped.

The server did `if (!name || !email || !password || !appId || !birth_date)` — `''` is falsy → 400 "Missing required fields", after OTP verify. That was the bug.

**Fixed server-side** (commit `629d6b1`, on `main`): dropped `birth_date` from the check, deleted the 13+ gate, kept a guarded parse. **The Expo client needed no change.** `components/appuser/Signup.tsx` (web form) was also patched — harmless, but not the path the mobile user hits.

## Deploy gap — the live blocker (as of 2026-11-10)

`main` is at `629d6b1` on GitHub, but **Vercel has not rebuilt**:
- `GET /api/v1/groups` → **404 with an HTML body** (Next 404 page, route absent)
- `GET /api/v1/app/:id` → `groups_enabled` **absent**
- homepage response header `age` ≈ 1,815,555s (~3 weeks)

Consequences while undeployed: the app sees no flag, so **no Groups tab and no bell** (correct behaviour against old server). And the deployed `/posts` predates `group_id`, so a group post **leaks into the church home feed** — verified live with the "Device test" post. Check the Vercel project for a failed build on `629d6b1`; I cannot see it from here.

## 2026-11-10 22:03:55

## Age gate reversed: 13+ is mandatory again (2026-11-10)

The earlier decision to REMOVE the 13+ gate is reversed. Apple now requires age assurance for apps with social/UGC features ("Declared Age Range API called before enabling social media features"), so the owner asked for age to be required and under-13 signups refused.

**Shipped:**
- `app-my-church` `a2dc850`: `/api/v1/signup` rejects a missing birth date (400) and a real date under 13 (403). Check is elapsed-ms based (`13 * 365.25 * 86400000`), not calendar-year subtraction, so a leap day cannot move the boundary. `isAtLeast13` helper is local to that route.
- `app-my-church-global` `416501a`: `app/signup.tsx` requires the date, labels it `Birth Date *`, and re-checks at the OTP step (which also narrows `Date | null` for the payload).
- `app-my-church-global` `c93ff73`: `lib/ageRange.ts` + `com.apple.developer.declared-age-range` entitlement.

**NOT yet enforced:** `app/api/registerChurchUser` (web signup) still writes `birth_date` straight through with no gate, and `components/appuser/Signup.tsx` still treats the field as optional. Anyone signing up on the website can still be under 13.

**expo-age-range on SDK 54 — the open risk.** The package is versioned with Expo SDKs; `58.0.2` is what npm installs today and there is NO SDK 54 line (first release postdates it). Installed anyway because its podspec pins no Expo version, its iOS code is plain `ExpoModulesCore` + `AsyncFunction`, and it guards the framework with `#available(iOS 26.0, *)` returning an empty response below that. Prebuild resolves it cleanly. **The native compile has never run** — CocoaPods is not installed on this machine (`pod: command not found`), so `pod install`/xcodebuild could not be attempted locally. Only an EAS build can settle it.

**Entitlement signing risk:** adding `ios.entitlements` forces EAS to regenerate the provisioning profile. If the App ID lacks the Declared Age Range capability, the build fails at signing rather than at compile. Expect that as the first failure mode, not a Swift error.

**Local toolchain:** Xcode 27.2 (27B52) is installed; CocoaPods is not. `npx expo prebuild --platform ios --no-install` works in a scratch copy with `node_modules` symlinked.

## 2026-11-10 22:42:46

## expo-age-range on SDK 54 — three walls, two solved, one not

Apple's App Store requirement (age assurance) forces `expo-age-range` (Declared Age Range). It is versioned **58.x for SDK 58**; this app is on SDK 54. Forcing it in failed on both platforms in build 1.3.0, each for a different reason.

**Android wall 1 — schema.** `expo-age-range/expo-module.config.json` has `android.publication` with no `version`. SDK 54's expo-module gradle plugin treats that field as REQUIRED and throws while evaluating settings.gradle, before compiling anything. EAS reports only "Gradle build failed with unknown error". Real text:

```
Field 'version' is required for type with serial name
'expo.modules.plugin.configuration.Publication',
but it was missing at path: $.modules[1].projects[0].publication
```

**Android wall 2 — AAR metadata.** After adding `version`, the next failure is that the AAR is built against API 37 while SDK 54 compiles against 35:

```
requires libraries and applications that depend on it to compile against
version 37 or later of the Android APIs
```

**Resolution (committed `a560e02`).** `scripts/patch-expo-age-range.js` runs from `postinstall` and rewrites the config to `platforms: ["apple"]`, deleting the android block. Verified: local `./gradlew :app:assembleRelease` → BUILD SUCCESSFUL, 488 tasks. Declared Age Range is an App Store requirement, Play Age Signals is irrelevant to Apple review, and `lib/ageRange.ts` returns 'unknown' on Android before importing — so nothing is lost. **The postinstall is essential**: EAS does not upload node_modules, it reinstalls on the builder, and without the script the patch vanishes and the build fails again.

**iOS wall — the provisioning profile, not the code.** Adding `ios.entitlements` in app.json makes the build fail:

```
Provisioning profile "*[expo] com.amc.appmychurchglobal AppStore 2024-10-07T16:32:32.424Z"
doesn't include the com.apple.developer.declared-age-range entitlement
```

The profile dates from **2024-10-07** — still valid, so EAS reuses it forever. Enabling the capability on the App ID does NOT regenerate it. `eas credentials` is interactive-only (no non-interactive removal): run it, Production → Provisioning Profile → Remove, then rebuild.

**Unverified:** the Swift has never compiled. No CocoaPods here (system Ruby 2.6, no Homebrew, brew install needs sudo). The API surface checks out — `AsyncFunction`, `Field`, `Module`, `ModuleDefinition`, `Record` all exist in SDK 54's expo-modules-core, and the podspec pins no Expo version — but that is inspection, not compilation.

**Also:** `eas.json` build images were pinned to `macos-sequoia-15.6-xcode-26.2` because `import DeclaredAgeRange` needs the iOS 26 SDK. Xcode 16 images cannot compile it.

**EAS log access:** `~/.expo/state.json` sessionSecret is rejected by api.expo.dev (`AUTHENTICATION_ERROR`); `build:view --json` fails too. There is no programmatic way to read a failed build's Gradle log from here — reproduce locally instead (Android SDK is at `~/Library/Android/sdk`, Xcode 27.2 is installed).

## 2026-11-17 19:20:00

## 1.4.0 — "Church App", plans, the locked screen

- **Home Screen name is "Church App"** (`expo.name`). Slug, scheme, bundle id, Android package, owner and EAS project id are unchanged. The store listings are being renamed to "Church App by App My Church" by hand in App Store Connect and the Play Console.
- **The app must never mention plans, prices, upgrading, unlocking or paying, and must link to nothing that sells.** The app stores do not allow an app to steer people to a purchase outside the store. The one outside link is the button on the church search screen, "Create a Church App" with an external-link icon (one line; it was "Create a Church Group at AppMyChurch.com" in the unreleased 1.4.0 build, which T.J. found ugly), which opens the FREE sign-up page `https://appmychurch.com/Signup` in the phone's browser. A church is created and paid for on the website only.
- The server (repo `app-my-church`, see its `CLAUDE.md` → "Plans") decides everything. The app reads four optional fields on the church object (`GET /app/:appId` at the top level, `GET /user` inside `app`): `plan`, `features` ({groups, videos, events}), `locked`, `lock_message`. A missing `features` value means the tab shows. `plan` is never shown to anyone.
- `context/AuthContext.tsx` sends **`X-AMC-Client: <platform>/<version>` on every request to our API** (an axios request interceptor scoped to `API_URL`). `GET /user` depends on it: for a locked church the server answers 401 without the header (older versions sign out) and 200 with `app.locked = true` with it. Never remove the header.
- `app/locked.tsx` shows the server's `lock_message`, "Try again" (`refreshChurch()`) and "Log out". `(tabs)/_layout.tsx` redirects there when signed in and locked. The church is re-read when the app returns to the foreground (at most every 30 s) and at once when any API call is refused with `403 { code: "church_locked" }` (a response interceptor).
- Not verified on a device: the locked screen, tab hiding and the foreground refresh were checked by `tsc`, both `expo export` bundles and against the live API's answers, not by running the app.
- The CC Church app (`amc-central-community-church`) has none of this. Its church is on Pro, so nothing changes for it.

## 2026-11-19 09:15:00

## 1.5.0 — what shipped, and how it was built and submitted from this Mac (no EAS Build, no EAS Submit)

**This file is in a PUBLIC GitHub repo (`pagecow/app-my-church-global`).** Never write a password, key, token, Key ID, Issuer ID or service-account address in it. Those are kept outside git: see "Where the private details are" below.

### Where 1.5.0 stands (2026-11-19)
- Built from commit `13b1566` on `main`. `app.json`: version 1.5.0, iOS build "1.5.0", Android versionCode 26.
- **Google Play** (`com.amc.appmychurchglobal`): 1.5.0 (26) put on the **production** track on 2026-11-19 (production had 25). Google reviews it before it goes live; that status cannot be read from the terminal.
- **Apple** ("App My Church", Apple id 6736629497, bundle `com.amc.appmychurchglobal`): 1.5.0 sent for App Review on 2026-11-19 at 14:58 UTC, set to release by itself when approved. 1.4.2 had been waiting for review since 2026-11-18; with T.J.'s OK it was withdrawn and the same version record was turned into 1.5.0. **1.4.2 was never released on iPhone** (the live iPhone version was 1.3.3). 1.5.0 contains everything 1.4.0 to 1.4.2 had.
- "What's New" used (T.J. approved the wording): `- fresh new look` / `- events can repeat weekly or monthly` / `- bug fixes`.
- Not checked by an AI on a signed-in phone: reactions on comments, uploads, video, push, and Android behind the login. T.J. tests these himself.

### What 1.5.0 changed
- **Expo SDK 58** (expo 58.0.26, React Native 0.88.1, expo-router 58, React 19.3, TypeScript 6). It needs Xcode 26.4 or newer and supports iOS 16.4 or newer. This Mac has Xcode 27.2, which cannot build the old SDK 54 project, so the upgrade is what made local builds possible. `.env` sets `EXPO_PUBLIC_USE_RN_FETCH=1` (keeps React Native's own fetch for photo and video uploads); `.npmrc` has `legacy-peer-deps=true`.
- **New look**, matching the website: every colour, text size and shape comes from `lib/theme.ts`, and screens are built from the parts in `components/ui.tsx`. A colour written directly in a screen is a mistake.
- **Events** has an Upcoming list and a Calendar, and an event can repeat weekly, every two weeks, monthly or yearly. The date rules are in `lib/events.ts`. Event times are stored as typed, with no time zone (read them from the UTC fields). No RSVP on a repeating event.
- **Like, love and pray fill in the moment they are tapped**, on posts, comments and replies. The rule is in `lib/reactions.ts`: show at once, tell the server in the background, one request at a time per reaction, the last tap wins, go back if the server refuses. Before this, comments waited 1 to 2 seconds and a second tap counted the member twice.
- **The praying-hands icon is three ready-coloured pictures** (`assets/pray-*.png`). Never recolour an image with `tintColor`: on iPhone the icon vanished when it changed and did not draw at all in the comments sheet.
- **"Didn't get your code?"** card under the code box on sign-up and forgot-password (`CodeHelp` in `components/ui.tsx`): it shows the typed address again in bold, has a "Fix My Email" button that goes back with everything still filled in, and says to look in spam. Reason: people mistype their email (`gmail.coom`), never get the code, and phone him thinking the app is broken. Back on the code step now returns to the form too.
- Home has a "Share App" button in words, and the thumbs-up is the plain Material one (`thumb-up`).

### Checks before a build
- `npx tsc --noEmit` and `npm test` must pass. `npm test` runs the Events date rules in three time zones and the reaction rules (`tests/events.test.mjs`, `tests/reactions.test.mjs`).
- **These files are the same in both phone apps and must stay the same:** `lib/theme.ts`, `components/ui.tsx`, `lib/events.ts`, `lib/reactions.ts`, `components/PostCard.tsx`, `components/EventFormSheet.tsx`, `components/EventDetailSheet.tsx`, and the two test files. Change one app, copy to the other, check with `diff -q`.
- To try a change on the iPhone simulator (Expo Go can no longer open the project since SDK 58): from the app folder, `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 npx expo run:ios --configuration Release --no-bundler --device <simulator udid>`. It makes a git-ignored `ios/` folder and installs a real build. Reinstalling keeps the sign-in.
- Nobody but T.J. signs in on the simulator: an AI must not type a password. Screens before the login (church search, login, sign-up, the code screen) can be checked without one. To reach the sign-up code screen without emailing a real person, use the mail service's test address `delivered@resend.dev` on the Example Church, stop at the code screen, and delete the `church_user_otp` row afterwards.

### Build the store files on this Mac
- Bump `version`, `ios.buildNumber` and `android.versionCode` in `app.json` first (`eas.json` has `appVersionSource: local`). The Android versionCode must be higher than the one on Play production.
- Commit and push, then from this app's folder:
  ```
  export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 EAS_BUILD_NO_EXPO_GO_WARNING=true
  eas build --platform ios --profile production --local --non-interactive --output <folder>/church-app-<version>.ipa
  GOOGLE_SERVICES_JSON=$PWD/google-services.json eas build --platform android --profile production --local --non-interactive --output <folder>/church-app-<version>.aab
  ```
- Each takes about 5 to 15 minutes. An iPhone build and an Android build can run side by side. Run them detached (`nohup ... &`) and wait on a status file; `tmp/store-submit/build-all.sh` in the projects folder builds all four files for both apps this way.
- **`LANG` and `LC_ALL` must be UTF-8** or CocoaPods crashes ("Unicode Normalization not appropriate for ASCII-8BIT") and fastlane complains.
- `eas` here is the globally installed CLI (27.10.0 on 2026-11-19). `--local` builds on this Mac but still reads the signing certificates stored in the Expo account, so `eas whoami` must show a signed-in account. No cloud build minutes are used.
- The Android build of this app fails without `GOOGLE_SERVICES_JSON` (the file is git-ignored here).
- Before uploading, check the file really holds the new code: unzip it and search `main.jsbundle` (ipa) or `base/assets/index.android.bundle` (aab) for a string you added.

### Submit to Google Play (production)
Run from a folder that has no Fastfile, with the UTF-8 settings above:
```
fastlane supply --aab <file>.aab --track production --package_name com.amc.appmychurchglobal --json_key <this repo>/google-account.json --skip_upload_metadata true --skip_upload_images true --skip_upload_screenshots true --skip_upload_changelogs true --rescue_changes_not_sent_for_review false
```
- Check afterwards (read-only): `fastlane run google_play_track_version_codes package_name:com.amc.appmychurchglobal track:production json_key:<path>` and `google_play_track_release_names`.
- **"Successfully finished the upload to Google Play" does not mean it was sent for review**, and neither does the track read-back. When Google will not send an update for review automatically, fastlane (2.241) by default commits it with `changesNotSentForReview=true` and prints nothing about it: the release sits on the production track as "Changes not yet sent for review" and members never get it. That is why the command has `--rescue_changes_not_sent_for_review false`: Google's refusal ("Changes cannot be sent for review automatically...") then stops the upload with an error and nothing is saved. If that happens, run it again with `--changes_not_sent_for_review true` (saves it without sending) and tell T.J. at once that he must send it: Play Console → the app → Publishing overview → "Send changes for review". This happened to CC Church's 1.5.7 and 1.5.8 on 2026-12-11.
- The version members can install is on the public store page: "About this app" (the arrow) → Version and "Updated on". It changes only after Google approves the update.
- The key file belongs to a Google service account that T.J. invited in Play Console on 2026-11-19 with release permission for both apps. "The caller does not have permission" means that invite is missing for the app.
- On 2026-11-19 build 26 first went to the internal track and was then promoted (`--track internal --track_promote_to production --version_code 26 --skip_upload_aab true`). That detour is not wanted: upload straight to production.

### Submit to Apple (upload, then send for review)
1. Upload: `xcrun altool --upload-app -f <file>.ipa -t ios --api-key <KEY ID> --api-issuer <ISSUER ID>`. It prints "UPLOAD SUCCEEDED" and a delivery id; `xcrun altool --build-status --delivery-id <id> ...` shows when Apple has finished processing (a few minutes).
2. Send for review through the App Store Connect API with the same key (scripts in `tmp/store-submit/` in the projects folder): `POST /v1/appStoreVersions` (platform IOS, versionString, releaseType AFTER_APPROVAL, with the app and the build) → `PATCH /v1/appStoreVersionLocalizations/{id}` to set `whatsNew` → `POST /v1/reviewSubmissions` → `POST /v1/reviewSubmissionItems` (the submission plus the version) → `PATCH /v1/reviewSubmissions/{id}` with `submitted: true`. The version then reads WAITING_FOR_REVIEW.
3. If a version is already waiting for review, Apple takes no second one. With T.J.'s OK: `PATCH /v1/reviewSubmissions/{id}` with `canceled: true`, wait about 10 seconds until the version reads DEVELOPER_REJECTED, then rename it (`PATCH /v1/appStoreVersions/{id}`, `versionString`), give it the new build (`PATCH /v1/appStoreVersions/{id}/relationships/build`) and submit again.
- The key is an **App Store Connect API team key** named "Mac upload" (App Manager), made by T.J. on 2026-11-19. Its file is `~/.appstoreconnect/private_keys/AuthKey_<KEY ID>.p8`, where `altool` finds it by itself.
- `~/Documents/APN-Key-Native-Notify/AuthKey_*.p8` is a different thing: the push-notification key Native Notify uses. App Store Connect answers 401 to it. Leave that file where it is.
- The builds declare `usesNonExemptEncryption=false`, so Apple asks no export question.

### Where the private details are
- The Apple Key ID and Issuer ID, the Google service account's address, and the full log of this release: `/Users/thetjmccarty/Documents/app-my-church-projects/MEMORY.md` (the projects folder is not a git repo) and `tmp/store-submit/` beside it.
- Keys themselves: `~/.appstoreconnect/private_keys/` (Apple) and `google-account.json` in this repo (Google; git-ignored here). Never print their contents.

### T.J.'s rules for a release
- **Submit straight to production.** No internal-testing or TestFlight-only step: "i always just want submission to be to production ... i test locally and you do, i'll just test again in production."
- **Ask T.J. first** before writing the App Store "What's New" text (it is public) and before pulling anything he already submitted. Sending the build itself needs no question.
- His "What's New" style is one to three short dash lines, for example `- Groups design upgrades`.
- Commit and push before building, so what is in the stores is always in git.
- Buttons members use are labelled with words, not only icons, and a screen where an ordinary mistake can leave someone stuck says in words what to check (many members are older; they phone T.J. when stuck).
- The app never mentions plans, prices, upgrading or paying, and links to nothing that sells.

## 2026-11-19 10:30:00

## 1.5.1 — the notifications bell, tapped push notifications, the Home header (replaced 1.5.0 in both stores)

T.J. found in TestFlight that the bell did nothing, so 1.5.0 was replaced the same day before it was released.

### Where 1.5.1 stands (2026-11-19)
- Built from commit `0dd05a4`. `app.json`: version 1.5.1, iOS build "1.5.1", Android versionCode 27.
- **Google Play** (`com.amc.appmychurchglobal`): 1.5.1 (27) uploaded straight to the **production** track (it had 26, which was still in Google's review).
- **Apple** (Apple id 6736629497): 1.5.0 was withdrawn from review and the same version record was turned into 1.5.1 with the new build. State: WAITING_FOR_REVIEW, releases by itself when approved. **1.5.0 was never released on iPhone.** "What's New" is unchanged from 1.5.0 (T.J. approved that wording for this release).
- How the resubmission was done: `node asc-replace-in-review.mjs 6736629497 1.5.1` in `tmp/store-submit/` of the projects folder (after `xcrun altool --upload-app` and a few minutes of processing). For Google, uploading a higher versionCode to production replaces the release that is in review.

### What was wrong, and the rule to keep
- **A hidden tab cannot be opened any more.** Notifications was a tab with `href: null` (no button in the tab bar), opened by the bell with `router.push('/notifications')`. That worked on Expo SDK 54. On SDK 58 the router treats `href: null` as "hidden" and redirects to the first tab: a spinner, then Home again. **A screen that must be reachable but is not a tab belongs outside `app/(tabs)/`**, as a screen of the root stack (`app/notifications.tsx`, listed in `app/_layout.tsx`), like Profile. `href: null` is still right for a tab the church does not have (Groups, Videos, Events on some plans): those must not be reachable.
- **Tapping a push notification opened nothing.** The server's group push says "Tap to open the group", but no code listened for the tap. `components/PushTapHandler.tsx` (mounted in `app/_layout.tsx`, inside the sign-in provider) now opens the target, both while the app runs and when the tap starts it. It forgets the tap once handled, so a normal launch lands on Home.
- **One rule for where a notification leads:** `lib/notifications.ts` (`notificationTarget`), used by the rows of the Notifications screen and by the push tap, with tests in `tests/notifications.test.mjs`. "Added to a group" (`group_added`, older `group_invite`) opens `/group/[id]`; `group_request` opens the group's requests; anything with a `postId` opens `/notification-thread`. On iPhone the data of a push is the APNs payload's `body` object (`content.data`).
- **Home header** (`components/Navbar.tsx`): the church's icon shows only when the church uploaded a logo, never an initials box. The church name is sized by measuring it once at full size out of sight (`ChurchName`), not with `adjustsFontSizeToFit`: that shrank the letters inside a full-height line and left the name 3 points below the middle of the row.
- The same three files as before stay identical in both apps, plus `lib/notifications.ts`, `components/PushTapHandler.tsx`, `app/notifications.tsx` and `tests/notifications.test.mjs`.

### How it was checked
- On the iPhone simulator, signed in by T.J.: the bell opens Notifications; the row "… added you to <group>" opens the group; Back returns to Notifications, then Home; the header was measured on a screenshot (capital letters level with the bell).
- **A pretend push on the simulator:** write a file like `{"aps":{"alert":{"title":"…","body":"…"}},"body":{"type":"group_added","groupId":"<a real group id>"}}` and run `xcrun simctl push <udid> <bundle id> <file>`. Nothing is sent by the server. The banner only shows if the simulator has notification permission, and the app never asks for it on a simulator (Native Notify registers real devices only). To get the prompt once, add `Notifications.requestPermissionsAsync()` to a throwaway build, tap Allow, and remove the line again before committing. Tested this way: tap with the app open, tap with the app fully closed, then a normal launch.
- Not checked: the push tap on Android, and a real push from the server on a real phone.
- `npx expo run:ios` reuses the git-ignored `ios/` folder, so the simulator copy keeps the version number it was first made with. Delete `ios/` to refresh it. Store builds are not affected.

### From T.J., same day
- "Always make sure you're git commit and push after making updates." Commit and push every change without being asked.

## 2026-11-19 12:30:00

## 1.5.2 — the app takes its colour from the church (replaced 1.5.1 in both stores)

### What it is
- A church can pick one colour on the dashboard (the "Logo and colors" page of the website project). The app paints its buttons, links, selected tab, the round plus, the Like thumb, "Share App", the selected day and similar marks with that colour. A church that has not picked one looks exactly as before (the standard blue).
- The colour arrives as the optional field `theme_color` ("#rrggbb" or null) of the church: inside `GET /user` (`app`), on `GET /app/:appId`, and on each row of the church search (`GET /churches`). A missing field means the same as null.

### The rules to keep
- **There is no fixed blue in the app any more.** `lib/theme.ts` has no `azure`, `azureText`, `azureTint`, `azureTintText` or `like`, and `text` has no `link`. That is on purpose: a screen that tries to use them does not compile.
  - Inside a component: `const accent = useAccent();` then `accent.azure`, `accent.azureText`, `accent.azureTint`, `accent.azureTintText`.
  - A StyleSheet that needs the colour: `const useStyles = themedStyles((accent) => StyleSheet.create({ ... }));` and `const styles = useStyles();` as the FIRST lines of each component in the file, before any early `return` (PostCard once crashed with "Rendered fewer hooks" for that mistake).
  - Link text: `linkText(accent)` from `lib/theme.ts`.
- `lib/accent.ts` works out the four shades from the one colour, and darkens a colour that is too light for white words. **The same file is in the other phone app and in the website (`app-my-church/lib/accent.ts`): all three must stay identical**, or the dashboard's preview will not match the app. Its tests are `tests/accent.test.mjs` (part of `npm test`).
- `lib/churchColor.ts` holds the shades in use (one small store, nothing wrapped around the screens):
  - `setChurchColor(church.theme_color)` wherever the app learns about a church (`context/AuthContext.tsx`, and picking a church in the Church App's `app/find-church.tsx`);
  - `showStandardColor()` on a screen that belongs to no church ("Find your church"): it paints the standard blue without forgetting the church's colour;
  - `loadChurchColor()` once at start, so the first screen is already in the colour seen last time (kept in AsyncStorage under `churchThemeColor`).
- Love (red) and pray (gold) keep their own colours. Red and green keep their meaning.
- The website draws a preview of the Home screen for the dashboard (`components/dash/AppHomePreview.tsx` there). If Home or its header changes here, change that drawing too.
- Identical in both apps, on top of the earlier list: `lib/accent.ts`, `lib/churchColor.ts`, `lib/theme.ts`, `tests/accent.test.mjs`.

### Not painted in the church's colour
- The text cursor and selection handles, system alerts, and Android's date and time picker dialogs (they take the phone's own colour).
- The app's own icon, shown on the login screens when a church has no logo.
- CC Church on a fresh install: its login screen does not ask the server about the church, so it is blue until the first sign-in. After that the remembered colour is used.

### How it was checked
- iPhone simulator, signed in by T.J. to the Grace Church demo (colour set to the teal of its logo, `#127668`): Home, the comments sheet, Events (list and calendar), Groups, Videos and Give are all teal. Later the same day the demo's colour was cleared again (T.J. wanted the demo in App My Church's own blue for the landing page): after reopening the app, every tab was back in the standard blue. In the Church App, "Find your church" stays blue and the login screen of the church picked there is teal.
- CC Church with this code starts on the simulator and shows its login screen in the standard blue (Central Community has no colour set).
- `npm run typecheck` and `npm test` pass in both apps.
- Not checked: Android, and a church changing its colour while the app is open (the church is re-read each time the app comes to the front, so it should change then).

### Where 1.5.2 stands (2026-11-19)
- Built from commit `c169988`. `app.json`: version 1.5.2, iOS build "1.5.2", Android versionCode 28.
- **Google Play** (`com.amc.appmychurchglobal`): 1.5.2 (28) uploaded straight to the **production** track.
- **Apple** (Apple id 6736629497): 1.5.1 was withdrawn from review and the same version record was turned into 1.5.2 with the new build (`node asc-replace-in-review.mjs 6736629497 1.5.2` in `tmp/store-submit/` of the projects folder, after `xcrun altool --upload-app` and about four minutes of processing). State: WAITING_FOR_REVIEW, releases by itself when approved. **1.5.0 and 1.5.1 were never released on iPhone.** "What's New" is unchanged (the text T.J. approved for 1.5.0).
- The four store files are in `tmp/builds/` of the projects folder (`church-app-1.5.2.*`, `cc-church-1.5.2.*`); `tmp/store-submit/build-all.sh` builds all four (change the version in its file names first).
- A colour only shows in app versions from 1.5.2, and only after the website has the `theme_color` field (it has, since 2026-11-19).

## 2026-11-20 07:00:00

## 1.5.3 — Groups: a group you have not joined opens, join and leave buttons, every member can post (replaced 1.5.2)

### What was wrong, and the rules to keep
- **A group you had not joined showed a spinner forever.** Tapping a row under "More groups" opened the group on a spinner that never stopped. `usePaginatedPosts` starts with `isPostsLoading = true` and only a finished fetch clears it; the group screen gave the hook no feed address for a non-member (the server answers 403 to a non-member's feed), so no fetch ever ran.
  - **Rule:** a feed whose caller is `enabled` but has no endpoint is never "loading" (`feedHasNothingToLoad`, `lib/feed-state.ts`, used by the hook). The hook also ends a refresh that has nothing to read, instead of leaving its spinner on.
  - `groupFeedEndpoint` (`lib/group-feed.ts`) builds the feed address from the group's own `church_id`, not from the church id stored on the phone, so a member never waits on a stored value.
- **The group screen told a non-member to "request to join" and had no button.** It shows "Join group" (public: the server lets the person in at once) or "Ask to join" (private: an owner or admin approves), and nothing when they already asked or the group is archived (`joinActionFor`, `groupNotice`, `lib/group-permissions.ts`).
- **"Leave group"**: a red row for members (`leaveGroupMessage`: an owner is told another member takes over; a group's only member, who is also its owner, is pointed to Delete in the settings). The server's own push says "You can leave it any time"; nothing in the app could.
- **Every member may post in their groups**, even when the church keeps "All app users can post in the app" off (that setting is the Home feed's): `canPostInGroup`. An archived group offers no post box (the server answers 400). The server's matching rule is `canPostInGroup` in the website's `lib/groups/access-rules.ts`; app versions before 1.5.3 only show the box to a group's owner and admins.
- **Groups list:** joining a public group no longer shows "Requested" (the server answers `status: "approved"`), and a pull to refresh cannot spin forever when there is no sign-in.
- **Members:** the list refreshes after an invite (the server adds the person at once); a plain member tapping another member gets nothing, instead of a dialog that only says Cancel.
- **Ages:** the age on a join request reads the birth date in UTC. The server keeps a day as midnight UTC, and read in a US time zone that is the day before, so the age went up a day early.
- **The "Delete group" warning says the posts go too.** A group's posts are tied to it in the database, so deleting the group removes them (the server now hides them for good when it deletes a group). Archive is the choice that keeps them.
- **The "New Group" note** no longer says a group is announced only if it is public: everyone in the church sees a private group's name and can ask to join it.
- Identical in both apps: `lib/groups.ts`, `lib/group-permissions.ts`, `lib/group-feed.ts`, `lib/feed-state.ts`, `hooks/usePaginatedPosts.ts`, `app/(tabs)/groups.tsx`, `app/group/*`, `tests/groups.test.mjs`, `tests/group-posting.test.mjs`. `npm test` runs `tests/groups.test.mjs` in three time zones.

### The server changes that go with it (website repo, pushed 2026-11-20 before the store files were uploaded)
- A banned or deleted member leaves every group (roster, push topic, open requests; an owned group goes to the next member).
- Deleting a group that had comments, likes or photos used to fail with a 500 after its push topic was destroyed. It now works.
- A private group's push no longer carries the post's words, and a comment on a group post is pushed only to people still in the group.
- Reporting or editing a group post (or its comments) by id requires membership. The roster lists the owner first.
- Details: `lib/groups/README.md` in the website repo.

### How it was checked
- iPhone simulator, signed in by T.J. to the Grace Church demo: before the fix, "Youth Leaders" (a private group the demo member had asked to join) spun forever; after it, the group opens with "Your request to join is waiting for approval." Looked at (not tapped, so the demo church's data was not changed): "Prayer Team" shows "Ask to join"; "Men's Breakfast" shows Members, Requests, Settings, "Leave group" and the post box; Home still loads.
- `npm run typecheck` and `npm test` pass in both apps. The store files were searched for the new wording before upload.
- Not checked: Android, "Join group" on a public group and "Leave group" end to end (they write to the demo church), and the server's group delete against real data (it was reasoned from the database's foreign keys).

### Not changed, for T.J. to decide
- **Delete account: fixed on the server the same day (2026-11-20, website commit `64a0849`), no app release needed.** `DELETE /api/v1/user` used to fail with a 500 for anyone whose posts were reacted to, commented on, or had a photo: it deleted only the person's own reactions and comments, and the database refuses to delete a post that other people's likes, comments or photos still point to. One routine (`purgeChurchUser`, website `lib/account-purge.ts`) now does the apps' Delete Account, the dashboard's Delete user and deleting a church, in one transaction. It was proved against an in-memory database with the live database's foreign keys, **and then run for real on the Example Church the same day** (throwaway "ZZ Delete Test" members with posts, reactions, comments, replies, a prayer and a group, then cleaned up): the old sequence was refused by the real database (`comment_likes_commentId_fkey`), the new routine succeeded, ownership of the group was handed on, the storage count came back to where it started, and the church's data was identical afterwards. The route's HTTP layer (sign-in token, storage clean-up) was not exercised, only smoke-tested (401 without a token).
- A group's push topic is named after its id, and the push credentials are in every member's phone, so a church member who is not in a private group could put themselves on its topic. That is why a private group's push carries no post text now. An unguessable topic name would close it (the existing topics would have to be renamed).
- A group owner or admin who is not a church admin cannot delete another member's post (only the author and church admins can); members can report it.

### Where 1.5.3 stands (2026-11-20)
- Built from commit `7434a5d`. `app.json`: version 1.5.3, iOS build "1.5.3", Android versionCode 29.
- **Google Play** (`com.amc.appmychurchglobal`): 1.5.3 (29) uploaded straight to the **production** track (it had 28).
- **Apple** (Apple id 6736629497): 1.5.2 was withdrawn from review (T.J. said to replace it) and the same version record was turned into 1.5.3 with the new build (`node asc-replace-in-review.mjs 6736629497 1.5.3` in `tmp/store-submit/` of the projects folder, after `xcrun altool --upload-app` and about three minutes of processing). State: WAITING_FOR_REVIEW, releases by itself when approved. **1.5.0, 1.5.1 and 1.5.2 were never released on iPhone**; the live iPhone version is still 1.3.3.
- "What's New" (T.J. approved the wording for this release): `- fresh new look` / `- events can repeat weekly or monthly` / `- join, leave and post in groups`.
- The four store files are in `tmp/builds/` of the projects folder (`church-app-1.5.3.*`, `cc-church-1.5.3.*`). `tmp/store-submit/build-all.sh` builds all four. `asc-replace-in-review.mjs` now takes the "What's New" text from the `WHATS_NEW` environment variable (one dash line per line, e.g. `WHATS_NEW=$'- line one\n- line two' node asc-replace-in-review.mjs <apple id> <version>`); without it, it uses the text in `asc-submit.mjs`.
- Two things that cost time: **read an upload's output, not its exit code.** A command piped through `tail` exits 0 even when `altool` printed an error (the first Apple upload failed because the Key ID was read with the wrong quotes); look for "UPLOAD SUCCEEDED" and "Successfully finished the upload to Google Play". And **this repo's remote is SSH** (`git@github.com:pagecow/app-my-church-global.git`), which does not authenticate from a Claude session: push with `git push https://github.com/pagecow/app-my-church-global.git main`.

## 2026-11-30 19:30:00

## 1.5.4 — Group Leaders create groups; App admins manage every group

T.J., 2026-11-30: a new member type, **Group Leader**, "one below an App Admin": it lets a member create groups in the Groups tab, with full control of the groups they create, while App admins keep full authority over all groups, including those. The church picks a member's type in the dashboard (Members, Edit, "Member type").

### What changed in the app, and the rules to keep
- **The member's type comes from the server**: `is_group_leader` beside `is_admin`, in the answers of log-in, sign-up and `GET /user`. `context/AuthContext.tsx` keeps it on `user` (an older server sends nothing, which reads as false). Nothing in the app sets it.
- **"Create group" shows to App admins and Group Leaders** (`canCreateGroups`, `lib/group-permissions.ts`), on the Groups tab's plus button and on the New Group screen. Whoever creates a group is its owner on the server, and the owner's menu (Members, Requests, Settings, delete) was already there, so a Group Leader needs nothing more to run their groups.
- **The button appears without restarting the app.** Coming to the Groups tab re-reads the member's type (`refreshUser`) for someone who cannot create yet, at most once every 30 seconds. Before this the type was only read when the app started, so a member who had just been made a Group Leader saw nothing change.
- **An App admin and a private group they are not in.** The app used to offer them "Ask to join" and they waited for the owner; the group's menu only showed to members. Now the server lets a church admin in at once, so the app offers "Join" / "Join group" (`joinsAtOnce`, `joinActionFor(group, user)`, `groupNotice(group, user)`), and the group screen shows Members, Requests and Settings to whoever manages the group, joined or not (`canManageGroup`). They still have to join to see or post in the feed.
- **Whoever manages a group can delete posts and comments in it**: the group screen passes `isAdmin={canManage}` to `PostCard` (its owner, its group admins, App admins). The server allows the same people. On the Home feed nothing changed.
- A Group Leader gets nothing in a group someone else created, and nothing outside Groups (no "Add video", no events).
- Identical in both apps: `lib/group-permissions.ts`, `app/(tabs)/groups.tsx`, `app/group/create.tsx`, `app/group/[id]/index.tsx`, `tests/groups.test.mjs`, `tests/group-leader.test.mjs` (new, part of `npm test`). `context/AuthContext.tsx` differs between the apps and got the same three lines in each.

### The server changes that go with it (website repo, deployed 2026-11-30 before the store files were built)
- `POST /api/v1/groups` accepts App admins and Group Leaders ("Only church admins and group leaders can create groups" for everyone else).
- A church admin's request to join any group is approved at once. Installed versions before 1.5.4 get this too: their "Ask to join" lets an App admin straight in.
- A group's owner and group admins may delete posts and comments in their group.
- Details: `lib/groups/README.md` and "Member types" in `CLAUDE.md` in the website repo.

### How it was checked
- `npm run typecheck` and `npm test` pass in both apps.
- The server rules were run end to end against the live site with throwaway members in the Example Church (32 checks: a plain member is refused, a Group Leader creates and runs a group, an App admin joins at once, manages and deletes it), then cleaned up.
- A Release build of this code on the iPhone 16 Pro simulator, in a signed-in App admin's session at the Grace Church demo: the Groups tab ("Join" on a private group), a private group not joined (the note, "Join group", Members, Requests, Settings), its roster, a joined group, the New Group screen. Looked at, nothing joined or created.
- **Not checked on a device: a Group Leader's own view** (it is the same rule that shows an admin's plus button), **Android, and the CC Church app.**

### Where 1.5.4 stands (2026-11-30)
- Built from commit `cae7f57`. `app.json`: version 1.5.4, iOS build "1.5.4", Android versionCode 30.
- **Google Play** (`com.amc.appmychurchglobal`): 1.5.4 (30) uploaded straight to the **production** track (it had 29).
- **Apple** (Apple id 6736629497): 1.5.3 was live and nothing was in review, so version 1.5.4 was created with the new build (`node asc-replace-in-review.mjs 6736629497 1.5.4` in `tmp/store-submit/` of the projects folder, after `xcrun altool --upload-app`). State: WAITING_FOR_REVIEW, releases by itself when approved.
- "What's New": `- group leaders can create groups` / `- bug fixes`. Written without asking, because T.J. had said to push everything to production without his approval; he was told the wording.
- The four store files are in `tmp/builds/` of the projects folder (`church-app-1.5.4.*`, `cc-church-1.5.4.*`); the 1.5.3 files are in `tmp/builds/superseded/1.5.3-released/`.
- Three things that cost time. **Apple processed one build in about four minutes and the other in more than ten.** Until then `asc-replace-in-review.mjs` stops with "no processed build ... (none uploaded)" (exit code 3): wait and run it again, never upload a second time. `node asc-builds.mjs <apple id>` (read-only, same folder) lists what Apple holds; `node asc-state.mjs` lists each app's versions, "What's New" and open reviews. **In zsh never name a loop variable `path`**: it is tied to `PATH`, and every command after it is "command not found". **`strings` reading from a pipe found nothing on this Mac**: write the bundle to a file first (`unzip -p <aab> base/assets/index.android.bundle > file`), then search it.

## 2026-12-01 06:45:00

## 1.5.5 — App admins and Group leaders are chosen from the menu

T.J., 2026-12-01: "in the apps in the menu in the top right corner that you can click of your user icon, in that popup menu, i want admin users and church owners to be able to add App admins and Group leaders from the app itself too, only church group owners / Dashboard team members should be able to remove an App admin from within the app, App admins should be able to remove themselves and Group leaders from the app, but Group leaders should not have the ability to add or remove App admins or other Group leaders, and only Dashboard team members and App admins should see the App admins and Group leaders option in the click the user face popup, for all other user types, those options should be hidden."

### What changed in the app, and the rules to keep
- **Two new rows in the menu under the person's picture** (`components/Navbar.tsx`): "App admins" and "Group leaders". They show to App admins and to the people who run the church (its owner and its Dashboard team), and to nobody else: `canManageMemberTypes(user)` in `lib/member-types.ts`, which is `is_admin` or `runs_church`. A church without the Groups tab has no "Group leaders" row (my decision: there is nothing a Group leader could do there, and the app never explains plans).
- **`runs_church` comes from the server**, beside `is_admin` and `is_group_leader`, in the answers of log-in, sign-up and `GET /user`. `context/AuthContext.tsx` keeps it on `user`. An older server, or a sign-in stored by an older version, has none, which reads as false. Nothing in the app sets it.
- **Both screens are one component** (`components/MemberTypeScreen.tsx`, opened by `app/app-admins.tsx` and `app/group-leaders.tsx`): every member of the church with a search box (name or email, asked of the server a moment after the last letter), the people who already have the type first, more loaded as the list is scrolled. Each row has ONE button, in words: Make admin, Remove admin, Remove me, Make leader, Remove leader. Every change asks first, in a sentence that says what it means.
- **The app holds no copy of who-may-do-what.** `GET /member-types` sends, with every member, `can` (`make_admin`, `remove_admin`, `make_group_leader`, `remove_group_leader`), and `rowActionFor` only turns that into a button. So an App admin sees no button on another App admin (only the people who run the church may remove one), and a line above the list says so: "Only your church's owner or a Dashboard team member can remove another App admin. You can remove yourself." The server refuses anything else anyway. Do not add rules here; change them in the website's `lib/member-roles.ts`.
- An App admin shows on the Group leaders screen with the label "App admin" and no button: making them a Group leader would take their admin rights away.
- **Someone who stops being an App admin themselves** is sent back out of the screen, and the app reads their member type again so the menu rows go too.
- **Someone just made an App admin gets the rows without restarting the app**: opening the menu reads the member type again for a person who cannot choose yet, at most every 30 seconds.
- The menu now scrolls inside its sheet (it has up to eight rows; a small phone could not show them all).
- Nothing on these screens mentions plans or prices, and nothing links to the website (`tests/member-types.test.mjs` checks the wording).
- Identical in both apps: `lib/member-types.ts`, `components/MemberTypeScreen.tsx`, `app/app-admins.tsx`, `app/group-leaders.tsx`, `tests/member-types.test.mjs` (new, part of `npm test`). `components/Navbar.tsx`, `context/AuthContext.tsx` and `app/_layout.tsx` differ a little between the apps and got the same edits.

### The server changes that go with it (website repo, deployed 2026-12-01 before the store files were built)
- `GET /api/v1/member-types` (the caller's own church, searched and paged; 403 for anyone who is not an App admin and does not run the church) and `PATCH /api/v1/member-types/:memberId` (`{ "type": "admin" | "group_leader" | "member" }`).
- "Runs the church" is decided by the member's login, never by an email address. Taking App admin away also takes the address off the church's admin emails.
- The dashboard got a "Group leaders" page, a member list with search on the App admins page, and a search box on Members.
- Details: "Member types" in `CLAUDE.md` and `lib/member-roles.ts` in the website repo.

### How it was checked
- `npm run typecheck` and `npm test` pass in both apps.
- The server rules were run end to end against the live site with five throwaway members in the Example Church (48 checks: who may open the screens, search and pages, the buttons each person is offered, every allowed and refused change), then cleaned up.
- A Release build of this code on the iPhone 16 Pro simulator, in a signed-in App admin's session at the Grace Church demo (an App admin who does not own that church): the menu with the two rows, the App admins list ("Remove me" on their own row, no button on the other two admins, the line that says why, "Make admin" on members), a search that found one member, the question before "Make admin" (Cancel was pressed), and the Group leaders list. Looked at; nothing in the demo church was changed.
- **Not checked on a device: the view of someone who runs the church** (the same screen with "Remove admin" on every admin; the rule was run against the live server), **actually pressing a change in the app, Android, and the CC Church app.**

### Where 1.5.5 stands (2026-12-01, about 06:45 Central)
- Built from commit `8ee61a6`. `app.json`: version 1.5.5, iOS build "1.5.5", Android versionCode 31.
- **Google Play** (`com.amc.appmychurchglobal`): 1.5.5 (31) uploaded straight to the **production** track (it had 30).
- **Apple** (Apple id 6736629497): the 1.5.5 build was uploaded (`xcrun altool --upload-app`, "UPLOAD SUCCEEDED") and held, because 1.5.4 was still WAITING_FOR_REVIEW (about twelve hours) and sending 1.5.5 means withdrawing it and starting the wait again. T.J. was asked and answered **"Replace now"**. So `WHATS_NEW=... node asc-replace-in-review.mjs 6736629497 1.5.5` (in `tmp/store-submit/` of the projects folder) withdrew 1.5.4, renamed that version to 1.5.5, attached the new build and sent it. State, read back from Apple: 1.5.5 WAITING_FOR_REVIEW since 14:12 UTC, releases by itself when approved. **1.5.4 was never released on iPhone**: iPhones go from 1.5.3 straight to 1.5.5, which holds everything 1.5.4 had.
- "What's New": `- app admins can add app admins and group leaders in the app` / `- bug fixes`. Proposed to T.J. with "I will use that unless you give me other wording"; he chose "Replace now" without changing it. It does not have 1.5.4's line (`- group leaders can create groups`), and it cannot be edited while the version waits for review.
- The store files are in `tmp/builds/` of the projects folder (`church-app-1.5.5.ipa`, `church-app-1.5.5.aab`), the 1.5.4 files are in `tmp/builds/superseded/1.5.4-replaced-in-apple-review/`. Each was checked before upload: version 1.5.5 in the iPhone file, and the new screens' words in both files' JavaScript.
- One thing that cost time: **a background command in a Claude session is cut off after ten minutes**, and the four builds take about seventeen. Start them with `nohup zsh tmp/store-submit/build-all.sh > tmp/builds/build-all.out 2>&1 &` and watch `tmp/builds/build-status.txt` for "ALL DONE".

## 2026-12-09 06:45:00

## 1.5.6 — Groups is the fourth tab; a video's Home picture opens its link

T.J., 2026-12-09: the tabs are Home, Videos, Events, Groups, Give. And when the Videos screen makes a Home post, the post's picture must open the same external video as the Videos screen instead of opening the picture full screen.

### What changed
- Both apps' tab layouts now use the new order. `app-my-church/components/dash/AppHomePreview.tsx` and the website's `APP_TABS` / plan wording were changed to match. `tests/post-video-link.test.mjs` reads the tab order in each app.
- `PostCard.tsx` asks `videoLinkOfPost(post)` (`lib/post-video-link.ts`, identical in both apps). A picture with a link opens it with the existing `openExternalLink` and shows the same white open-link badge as the Videos screen. An ordinary post keeps opening its picture full screen.
- The server sends `video_link`. `app-my-church/lib/server/post-video-links.ts` matches a post's `post_media` picture to `videos.imageUrl` for the same app, then `videoLinkOf` returns the external link. No schema change and no backfill: old video posts work, including a post whose words were edited. `GET /api/v1/posts`, `GET /api/v1/posts/:id` and `PATCH /api/v1/posts/:id` attach it; older app versions ignore the extra field.
- Website commit `2c84df9` deployed first. Verified live against Life in Him's public feed: a video post returns its YouTube link and ordinary posts return null.
- App commits: this repo `e987df3`, CC Church `b69d143`. Both `app.json` now version 1.5.6, iOS build 1.5.6; Android versionCode 32 here and 48 in CC Church.

### Where 1.5.6 stands
- **Google Play** (`com.amc.appmychurchglobal`): production 1.5.6 (32), read back from the production track.
- **Apple** (Apple id 6736629497): 1.5.6 WAITING_FOR_REVIEW since 12:39 UTC, release AFTER_APPROVAL, build 1.5.6.
- "What's New" (T.J. chose): `- videos now open from the Home feed` / `- Groups tab moved after Events` / `- bug fixes`.
- Store files: `tmp/builds/church-app-1.5.6.ipa` and `church-app-1.5.6.aab`. Each bundle was opened and checked for `video_link` and `Open video`; the iPhone Info.plist says 1.5.6.
- Checks: both apps' `npm run typecheck` and `npm test` (62 tests each), website `npx tsc --noEmit`, `npm test` (585 tests) and `npm run build`; iOS Expo export for both apps. **Not checked on a phone:** actually tapping a video thumbnail.
- The four builds came from `tmp/store-submit/build-all-1.5.6.sh`. It needs `PATH=/opt/homebrew/bin:$PATH` (fastlane) and `ANDROID_HOME=$HOME/Library/Android/sdk`; the old script had neither on this shell's path.

## 2026-12-11 12:00:00

## 1.5.7 — speed release 1: small pictures, kept on the phone

T.J., 2026-12-11: the apps "take forever to load". He approved a plan in two app releases: first small pictures (this one), then saved data and background loading of the other tabs and of comments. It went to the stores as 1.5.7 (see "Stores" below). The same day the website's server was moved next to the database, in Oregon, which made every request about 2 s faster with no app update (CC's Home feed: 2.4 s to 0.3 s). Both apps have the same change; the files below are identical in both.

### What changed
- `expo-image` and `expo-image-manipulator` added with `npx expo install` (SDK 58); `expo-image` is in `app.json` plugins. They are native modules: a store build prebuilds every time and picks them up; a local `ios/` folder needs `pod install` (`npx expo run:ios` runs it).
- `components/RemoteImage.tsx` draws every remote picture: Avatar and Tile (`components/ui.tsx`), post photos and the full-screen viewer, video thumbnails, event pictures. It loads `resizedImageUrl(url, width)` from `lib/images.ts`: `https://appmychurch.com/_next/image?url=<address>&w=<width>&q=75`, only for the two upload buckets, the width rounded up to one Next.js 14 accepts, asking for WebP. HEIC is fetched straight from storage (the resizer sends it back whole). On any error it loads the original address, as before. Pictures stay in memory and on disk (`cachePolicy="memory-disk"`). The praying hands keep React Native's `Image`.
- Widths: post photos, event pictures and thumbnails 1080 on every phone (more on an iPad); full screen 1920, showing the 1080 copy while it loads; profile pictures, logos and group covers three times their size, at least 128 (so a member's picture is one download at 30 to 40 points).
- PostCard: a photo's shape comes from the loaded picture (`onLoad`), not `Image.getSize`; a post's gallery loads the photo in view and the next one only. A feed video shows a "Play video" button, and the player is made only after the tap.
- Uploads (`lib/upload-picture.ts`): post photos, event pictures and video thumbnails become JPEGs at most 1600 pixels long, profile pictures 400 x 400, quality 0.75. File names are unchanged apart from the extension (`jpg`); the server still needs `<member id>-` at the start. If the copy cannot be made, the picture is sent as chosen. `media_size` is now the size actually uploaded.
- The Videos tab asks for its list once when it opens (it asked twice).
- `tests/images.test.mjs`, in `npm test`.

### Measured through the resizer (2026-12-11, from T.J.'s Mac)
- A 2.6 MB JPEG feed photo: 219 KB JPEG at w=1080, 147 KB as WebP. First request about 0.9 s, then 0.2 s from Vercel's cache.
- A 1.2 MB PNG: 242 KB at w=1080. A 295 KB profile picture: 8 KB at w=128.
- A 2.4 MB HEIC: answered 200 with the same 2.4 MB HEIC, which is why the app skips the resizer for HEIC.
- Copies are kept 31 days since website commit `23f21e0` (`images.minimumCacheTTL`; until then Vercel made each one again after storage's one hour). A new copy takes about 0.8 s, a kept one 0.2 s.

### Depends on the website
- The website's `next.config.mjs` lets the resizer read only `https://storage.googleapis.com/amc_image_bucket/**` and `.../amc_video_bucket/**` (commit `23f21e0`) and keeps Next.js's default widths. Its `tests/picture-resizer.test.ts` imports this app's `lib/images.ts` and fails if it would refuse `RESIZER_WIDTHS` (128 and up), `RESIZER_QUALITY` or `RESIZER_URL`. A refused picture falls back to the full-size original.

### Checked, 2026-12-11
- Both apps: `npm run typecheck` and `npm test` pass (the new file adds 14 tests); the website's `npm test` passes (587, including the test that reads both apps' upload code); the CC Church app bundles for iOS (`npx expo export`).
- This app as a Release build on the iPhone 16 Pro simulator, signed in to the Grace Church demo: Home photos arrive as 1080-pixel WebP copies (22 to 48 KB in the phone's picture cache) and take their own shape; a photo opens full screen; an event's picture shows; the Videos tab's thumbnails (YouTube pictures for that church) load as they are.
- A throwaway screen in a Release build of this app on the iPhone 16 Pro simulator (deleted, never committed): a 3024 x 4032 test photo stored sideways with EXIF orientation 6, as an iPhone camera stores a portrait shot, became a 1200 x 1600 JPEG of 69 KB with a post's limit (300 x 400, 11 KB with the profile picture's), upright. "Play video" showed in words on a black box, and one tap played Apple's public test stream. With the resizer's address deliberately broken for one picture, `RemoteImage` loaded the original instead.
- Android: a release build on the Pixel 5 emulator (Android 16), not signed in. The app starts, and "Find your church" shows a church's logo (a 500 KB PNG with spaces in its file name; the resizer answers 1 to 3 KB of WebP).
- The four store files were checked before upload: 1.5.7 in each, "Play video" and the resizer's address in the JavaScript, and on iPhone the ExpoImage, ExpoImageManipulator and SDWebImage WebP frameworks.
- **Not checked:** a real upload to the server (the simulator is signed in to the Grace Church demo, whose data is not changed; the upload links and file names are as before, only the files are smaller JPEGs), the Home feed and "Play video" on Android signed in.

### Stores (2026-12-11)
- Commits: Church App `aba60b7` (code), `85cc4e6` (1.5.7); CC Church `6f4fedf` (code), `389a4a1` (1.5.7). versionCode 33 (Church App), 49 (CC Church); iPhone build 1.5.7.
- Google Play production: 1.5.7 for both, read back as [33] and [49]. Uploaded without asking, as always, with no release notes (`--skip_upload_changelogs`). **Correction, later on 2026-12-11:** only the Church App's was sent for review. CC Church's was saved on the production track but never sent (see "1.5.8", Stores).
- Apple: both 1.5.7 builds were sent for review on 2026-12-11 at 14:11 UTC, after T.J. OKed the wording ("Yes, send it"). State read back: WAITING_FOR_REVIEW, release AFTER_APPROVAL (it goes live by itself once approved). "What's New": `- pictures load faster and use less data` / `- photos post faster` / `- bug fixes`. 1.5.6 was live with nothing in review, so `WHATS_NEW=... node asc-replace-in-review.mjs <apple id> 1.5.7` (in `tmp/store-submit/` of the projects folder; Church App 6736629497, CC Church 6673885598) created version 1.5.7.
- Store files: `tmp/builds/*-1.5.7.*` of the projects folder, made by `tmp/store-submit/build-all-1.5.7.sh` (about 21 minutes for all four); the 1.5.6 files are in `tmp/builds/superseded/1.5.6-released/`.
- The git-ignored `ios/` and `android/` folders were made from this code. Delete them to start fresh after a native change.

## 2026-12-11 (afternoon)

## 1.5.8 — speed release 2: screens open at once with what was saved

T.J. approved release 2 of the speed plan on 2026-12-11 ("Yes, start it"): save what was loaded, ask for the member and the posts at the same time, load the other tabs and Home's comments in the background, wipe saved data whenever a session ends or starts, and say "No internet connection. Showing what was saved." instead of a spinner. Built on TanStack Query. Both apps have the same change. The files below are identical in both apps, except `context/AuthContext.tsx`, `app/(tabs)/index.tsx`, `app/_layout.tsx` and `components/Navbar.tsx`, which each app keeps in its own shape (CC Church has one fixed church).

### What changed
- `@tanstack/react-query` 5.108.7 and `expo-network` ~58.0.6, added with `npx expo install`. `expo-network` is native (a new build is needed); on Android it declares ACCESS_NETWORK_STATE and ACCESS_WIFI_STATE.
- `lib/saved-data.ts`: the app's one QueryClient (kept 7 days, fresh for 30 s, retries by `shouldRetry`, no refetch on window focus, refetch on reconnect, network mode `offlineFirst`), told online/offline by `expo-network` (unknown counts as online). The saved copy is our own code on top of `dehydrate`/`hydrate`, in one AsyncStorage key, `savedData`: `{version, owner, savedAt, queries}`, owner `<member id>|<church id>`, written at most every 2 s, at most 1,000,000 characters (Android cannot read back an entry over about 2 MB). Not the persist-client package: our wipe waits for a write in progress and the write re-checks the owner, so nothing lands after Log out.
- `lib/saved-data-rules.ts` (no React Native, all tested): the name of each saved thing; what is saved (loaded things, or their copy when a refresh found no internet; errors are dropped before writing, because they can hold the Authorization header); limits per kind (comments 30, link previews 100, group feeds 10, groups 20, video lists 6, newest first; Home's feed always stays); what goes first when it is too big (comments, group feeds, link previews, videos, notifications); restoring only for the same owner, version 1 and under 7 days; the retry rule; the background steps; `withoutPost`.
- `lib/server-data.ts`: one loader per thing, shared by the screens and the background loading, so each finds what the other loaded.
- `lib/background-load.ts`: once Home's own refresh has answered, one request at a time: Events, playlists, Videos, Groups, then up to 5 groups the member is in (the group, then its first posts), then the comments of Home's first posts that have any (up to 10; replies come in the same answer). At most once every 5 minutes per sign-in. Stops before its next step when the session ends or starts (`resetBackgroundLoad` raises a counter) or the phone goes offline.
- `context/AuthContext.tsx`: at launch the sign-in, the church and the saved data are read under the splash screen; `GET /user` is asked at the same time as the screens ask for their lists, and its answer is applied when it comes (ignored if the session changed meanwhile; a 401 still signs out). The saved data is wiped by `clearStoredAuth` (Log out, Delete Account, a refused sign-in) and at every sign-in (`beginSession`).
- `app/_layout.tsx`: the QueryClientProvider; the splash screen stays up until the saved data is read, 4 s at most.
- Screens: Home and the group feeds (`hooks/usePaginatedPosts.ts`: page 1 is the saved one, later pages load as before), Events, Videos, Groups, a group, Notifications, the bell (`components/Navbar.tsx`: one count shared by every header), comments and link previews (`components/PostCard.tsx`).
- `components/OfflineNotice.tsx`: the line "No internet connection. Showing what was saved." over a saved copy, and a "No internet connection" screen with a "Try again" button when nothing is saved.
- `tests/saved-data.test.mjs` (21 tests), in `npm test`. Four older source checks were changed to read the new code (groups, images, group leader, member types).

### Decisions (keep them)
- **Notifications are not loaded ahead.** `GET /notifications` marks the whole inbox read on the server, and the server's unread count answers 0 when it could not check, so "nothing unread" cannot be trusted. The screen shows its saved list at once and still reads the server every time it opens.
- **Every screen re-reads when it opens or is visited, as before** (the Groups tab, a group, the bell on every tab, Notifications); the saved copy shows meanwhile. "Fresh for 30 s" only stops the background loading and a screen's first opening from asking twice.
- **A failed load is not retried while the phone says it is offline.** A retry would wait for the connection, and a pull-to-refresh spinner with it. Coming back online refreshes what is on screen by itself.
- **A post card follows a newer feed** (counts, words, comment numbers) **except what the member changed on that card**: a reaction they tapped, comments loaded, added or deleted, an edit. A feed answer sent before their tap must not undo it.
- **A deleted or reported post** becomes `{id, removedOnThisPhone: true}` in the saved feeds that hold it (never shown), so it does not come back at the next launch, and page 1 still counts as full so loading more continues. Only feeds that hold it change, and they keep their loaded time.
- A locked church or a blocked member: the saved copy shows only until the server answers; then the locked screen, a sign-out (401), or hidden posts (403, 404).

### Checked, 2026-12-11
- Both apps: `npx tsc --noEmit` clean; `npm test` passes (97, plus 37 in each of three time zones).
- An independent review (a subagent given the code, not my conclusions) found no way for one person's or one church's saved data to reach another, and nothing secret saved. It found five bugs and one smaller issue, all fixed before the store build:
  1. With the phone offline, a pull to refresh spun until it was back online (the retry waited for the connection). Now no retry while the phone says it is offline.
  2. The Groups tab, a group and Notifications re-read only when older than 30 s, so a group left, renamed or archived on another screen kept showing. Now they re-read on every visit, as before.
  3. The notification list was loaded ahead when the unread count said 0, but the server answers 0 when it could not check, and reading the list marks everything read. Now it is never loaded ahead.
  4. A feed answer sent before a member's tap could undo their reaction, new comment or edit. Now a card keeps what the member changed on it.
  5. Taking a deleted post out of the saved feeds marked every feed as just loaded (and could revive a refused group feed). Now only feeds that hold it change, and they keep their loaded time.
  6. A group with no saved posts said "No posts in this group yet." offline. Now it says "No internet connection" with "Try again".
- This app as a Release build on the iPhone 16 Pro simulator, signed in to the Grace Church demo, with a throwaway request log and offline switch (deleted, never committed):
  - Relaunch: Home's posts and photo on screen 1.2 s after launch, no spinner.
  - Requests at launch: `/user`, the bell count and `/posts` within 31 ms of each other. After Home's answer, one at a time: events, playlists, videos, groups, three groups with their posts, then five comment lists; all done within about 4 s.
  - Events, Videos, Groups, a group with its posts, a post's comments and their replies all opened at once.
  - Saved data on the phone: 61 KB, with no token, no Authorization header and no error.
  - Offline the way airplane mode is (the phone says offline): Home, Events, Groups and comments show their saved copy under the line; a pull to refresh tries once and stops within 2 s. Back online, Home, the bell and Events refreshed by themselves and the line went away. Offline while the phone thinks it is online (requests fail): the line shows after the two retries, about 3 s.
  - Log out: `savedData`, `accessToken` and `userData` gone from the phone's storage, and "Find your church" showed. The simulator's sign-in was put back from a copy afterwards.
  - The Groups tab and the bell re-read on every visit.
- Android: a release build of this app on the Pixel 5 emulator (Android 16), not signed in: it starts on "Find your church" with no errors in the log.
- **Not checked:** CC Church opened on a simulator or emulator (its store builds hold the same files), Android signed in, a real airplane-mode switch on a phone, the locked-church screen with saved data, a member deleting or reporting a post (the Grace Church demo's data is not changed).

### Stores (2026-12-11)
- Commits: Church App `83d50a2` (code), `3cf2acc` (1.5.8); CC Church `6c489eb` (code), `5752a2b` (1.5.8). versionCode 34 (Church App), 50 (CC Church); iPhone build 1.5.8.
- Store files: `tmp/builds/*-1.5.8.*` of the projects folder, made by `tmp/store-submit/build-all-1.5.8.sh` (12 minutes for all four); the 1.5.7 files are in `tmp/builds/superseded/1.5.7-replaced/`. Checked before upload: 1.5.8 and versionCode 34 / 50, the new code in the JavaScript ("Showing what was saved", `savedData`, `removedOnThisPhone`), no trace of the throwaway test switch, ExpoNetwork in both iPhone binaries and in the Android code.
- Google Play: both uploaded to the production track without asking, with no release notes, and read back as [34] and [50]. **Only the Church App's went out**: within about two hours its store page showed version 1.5.8, updated Dec 11, 2026. **CC Church's was never sent for review**: Google refused to send it automatically, and fastlane saved it on the track without sending it and said nothing ("Successfully finished the upload"). T.J. spotted it in Play Console the same day: CC Church showed "Changes not yet sent for review" and "1 policy issue" (probably the reason Google wanted it sent by hand). Its store page still showed version 1.5.6, updated Dec 9, so CC Church's 1.5.7 had gone the same way. It has to be sent from Play Console → CC Church → Publishing overview → "Send changes for review". The upload command now has `--rescue_changes_not_sent_for_review false` (see "Submit to Google Play").
- Apple: both 1.5.8 builds uploaded ("UPLOAD SUCCEEDED with no errors") and processed (VALID). 1.5.7 was still WAITING_FOR_REVIEW on both apps (since 14:11 UTC); T.J. was asked whether to replace it and to OK the wording, and answered **"Yes, send it"**. So `WHATS_NEW=... node asc-replace-in-review.mjs <apple id> 1.5.8` (in `tmp/store-submit/` of the projects folder; Church App 6736629497, CC Church 6673885598) withdrew 1.5.7, renamed that version to 1.5.8, attached the new build and sent it: Church App at 16:01 UTC, CC Church at 16:02 UTC. State read back from Apple: 1.5.8 WAITING_FOR_REVIEW, release AFTER_APPROVAL (it goes live by itself once approved). **1.5.7 was never released on iPhone**: iPhones go from 1.5.6 straight to 1.5.8, which holds everything 1.5.7 had.
- "What's New" (both apps): `- the app opens at once with what was loaded last time` / `- other tabs and comments load ahead of time` / `- shows what was saved when there is no internet` / `- pictures load faster and use less data` / `- photos post faster` / `- bug fixes` (1.5.7's lines are kept because 1.5.7 never reached iPhones).
