# EZ Sales AI - Progress

Last updated: 18 Dec 2026

> **Verification status correction — 18 Dec 2026**
>
> This section supersedes older "not run", "never run", and "not compiled" statements below wherever they conflict with the latest verification confirmed by the project owner. Historical phase notes are retained as a record of what was true when they were written; they are not the current status.
>
> **Owner-confirmed completed verification**
> - Flutter application Compile/Run verification: PASS.
> - GitHub Actions CI verification: PASS.
> - Supabase database migration verification: PASS.
> - Real Gemini/AI model verification: PASS.
> - Real Meta Messenger integration verification: PASS.
> - Real WhatsApp integration verification: PASS.
>
> **Documentation rule:** Do not re-open the above items as pending unless a new regression or failing run is observed. For future changes, record the verification date, workflow/run URL or test evidence, environment (staging/production), and exact scope. Owner-confirmed status is distinguished from independently inspected GitHub evidence.
>
> **Remaining work:** Reconcile each phase's historical checklist with the completed verification evidence; separately track any genuinely outstanding release, legal, billing-policy, account-deletion, pricing, or production-operations tasks. A successful integration/build check does not by itself imply Play Store release readiness or legal approval.

Stack (decided): Flutter (Android + Web), Supabase (Auth, Postgres + pgvector, Storage, Edge Functions, Realtime),
GitHub Actions for builds, Vercel for the web app. LLM: Gemini. Email alerts via Resend. No Firebase anywhere.

## Phase status

| Phase | Subject | Status |
|---|---|---|
| 0 | Foundation | Code written, **not compiled or run yet** |
| 1 | Business Data | Code written, **not compiled or run yet** |
| 2 | AI Core + Playground | **Code written, not run against Gemini, a database or Flutter yet.** TypeScript tests pass (100). |
| 3 | Messenger | **Code written, never run**: not against a Facebook Page, a database or Flutter. TypeScript tests pass. |
| 4 | Orders and Customers | **Code written, never compiled or run.** TypeScript tests pass (218). |
| 5 | Multimodal | **Code written, never run**: not against Meta, Gemini, a database or Flutter. TypeScript tests pass (287). |
| 6 | WhatsApp | **Code written, never run**: not against Meta, WhatsApp, Gemini, a database or Flutter (the Dart was written without a compiler). TypeScript tests pass (359). |
| 7 | Couriers | **Code written, never run**: not against any courier, a database or Flutter (the Dart was written without a compiler). TypeScript tests pass (445). Courier API details come from SDK and plugin documentation, not the couriers' own pages: see `docs/phases/PHASE-7.md`. |
| 8 | Fraud Network | **Code written, never run**: not against a database, Supabase Vault or Flutter (the Dart was written without a compiler). TypeScript tests pass (515 after the follow-up of 25 Nov). The SQL is untested: see `docs/phases/PHASE-8.md`. |
| 9 | Content Generator | **Code written, never run**: not against Gemini, a database or Flutter (the Dart was written without a compiler). TypeScript tests pass (588). Writing quality is unseen: see `docs/phases/PHASE-9.md`. |
| 10 | Ad Plan Generator | **Code written, never run**: not against Gemini, a database or Flutter (the Dart was written without a compiler). TypeScript tests pass (657 in all, 69 new). The benchmark numbers are **placeholders** and the Ads Manager notes come from a few searches: see `docs/phases/PHASE-10.md`. |
| 11 | Billing and Launch | **Code written, never run**: not against a database, bKash, Supabase, Vercel, Google Play or Flutter (the Dart and the billing page were written without a compiler or browser). TypeScript tests pass (703 in all, 46 new). The SQL is untested and the bKash message format comes from public examples: see `docs/phases/PHASE-11.md`. **No in-app account deletion yet (Google Play requires it).** |

Rule: at the end of every phase the whole project is delivered as one ZIP, and this file is updated.

## Lighter blue pass (14 Dec 2026)

Asked for: the app still felt plain on Android and desktop; wanted lighter blue on clean white, more glass, a less ordinary layout.
Written, **not compiled or run** (no Flutter SDK here).

- Palette lightened in `tokens.dart`: `blue` is now `2F6BEB` (white text still 4.7:1), `navy` softened to `0F2B63`; new `ice`, `mist`, `blueSoft`, `blueDeep`; `sky` paler. Filled buttons are now `blue`, deeper on hover.
- `GlassCard` has a soft top-left sheen; `AppBackdrop` has a third pale glow and lighter blue.
- Navigation highlight (dock and bottom bar) is a pale ice-blue glass pill with navy labels, no longer a dark pill.
- Shared pieces restyled so every screen inherits the look: `ScreenScaffold` (pill back button, blue accent bar over the title), `StatusBadge`, `InlineNotice`, `ChoiceGroup` (pale blue selected state), `AppInput` (soft blue borders), dividers, list tile icons, More tiles.
- Home: one hero glass card ("Needs you" total with a tap-through chip per kind) and a bento row of stats instead of divider rows.

## Dashboard look from the reference screenshot (15 Dec 2026)

Reference: white cards on a pale blue page, bright blue accents, left sidebar, KPI cards with trend lines, a sales chart, recent list.
Written, **not compiled or run** (no Flutter SDK here).

- `blue` is now `1F6BE8` (white text 4.85:1). Added accents `green`, `purple`, `red` (+ deep text versions) for icon tiles and trends; they are not in the blue palette list.
- `GlassCard` is now nearly solid white with a pale blue border; backdrop glow reduced. Content width is 1100 on wide screens.
- Wide screens: left glass sidebar (`app_sidebar.dart`, rewritten) replaces the top dock. `AppShell` uses it. `app_dock.dart` is no longer used by the shell.
- Home is a dashboard: four KPI cards with 7-day trend lines (new `homeWeekProvider`), a sales chart drawn with `CustomPaint`, the "Needs you" card, and the 5 most recent orders. The trend percentage compares the last 3 days with the 3 before.

## Whole-site pass and plan card (15 Dec 2026, second)

Written, **not compiled or run** (no Flutter SDK here).

- New `UpgradeCard` (billing/presentation): sparkle, title, one line, solid blue button, worded for the plan state (choose, renew, ending soon, upgrade). Used in the sidebar and at the bottom of Home on phones. It opens the in-app billing screen only: no price and no store link (store payment rules, docs/RELEASE.md).
- Wide screens get a top bar (`app_top_bar.dart`): search (opens Orders with the text), a bell with the "needs you" count, and the account with the plan name.
- `ScreenScaffold` now turns any run of `KeyValueRow` and `Divider` into one white card, so Settings, order detail, customer detail, courier and similar screens match without separate rewrites.
- Orders, Customers, Inventory, API access and the customer's order list sit inside white cards; order rows have an icon, customer rows an initial.
- Billing: the plan card is pale blue with navy text; step numbers are solid blue.
- Not redone yet: the Admin screens and the long forms keep their old structure (they get the new colours and cards only through shared widgets).

## Wide-screen navigation and plan banner (15 Dec 2026, third)

Written, **not compiled or run** (no Flutter SDK here).

- Home no longer shows the dark `PlanBanner` ("Choose a plan to switch on your AI agent"). The plan option is the `UpgradeCard` (phones, bottom of Home) and a plan button in the wide-screen top bar. `plan_banner.dart` is now unused.
- Wide screens: no sidebar. `AppTopBar` has the brand, a floating pill with Home, Inbox, Orders and Inventory (the open one grows to show its name), search, alerts bell, plan button and account. `AppIconRail` on the left holds the More options as icons only (tooltip with the name; the top icon opens the More screen).
- `app_sidebar.dart` and `app_dock.dart` are no longer used by the shell and can be deleted.

## Admin and forms (15 Dec 2026, third)

Written, **not compiled or run** (no Flutter SDK here).

- `ScreenScaffold(card: true)` puts a whole form in one white card. Used on item form, shop form, knowledge form, manual order and order edit.
- Admin home is one white card of icon rows; `AdminCard` is now a white glass card, so every admin list picks it up.
- Home has no dark plan banner. The plan option is the `UpgradeCard` (sidebar on wide screens, bottom of Home on phones). `PlanBanner` stays in the code, unused.

## UI redesign and a way to buy a plan (11 Dec 2026)

Asked for: the app was plain black and white (and the white looked washed out), the wide layout had a basic sidebar, and
owners could not find how to buy a plan. Written, **not compiled or run** (no Flutter SDK here; `tools/check_billing.py`
and `tools/check_no_emoji.py` were run and pass).

### Done (written)

- [x] **Palette: clean white + deep blue.** `core/theme/tokens.dart`: `navy` (`0A1F5C`), `blue` (`1F4FD8`), `sky`, soft blue tints; the old names (`black`, `gray50`..`gray700`) are kept and now point at navy and blue tints, so no screen needed a colour edit. New glass tokens, `AppRadius.lg/xl/pill`, `AppMotion.smooth`, `AppLayout` dock sizes.
- [x] **Glassmorphism.** `GlassCard` (blur, white veil, light edge, soft blue shadow) and `AppBackdrop` (white with two soft blue glows, set once in `app.dart` so it sits behind every screen; the theme scaffold is transparent). Used for Home tiles, the empty state, the More tiles, the sign-in panel and the plan cards.
- [x] **Smooth.** Sliding highlight and colour fade in the navigation (300 ms), a small rise on page change (still 180 ms), blue hover and focus states, frosted inputs.
- [x] **No sidebar.** `features/shell/app_dock.dart` replaces `app_sidebar.dart`: a floating glass pill at the top centre with a sliding deep-blue highlight; brand on the left; a **Plans** button and the account chip on the right. Phones get a floating glass bar (`app_bottom_nav.dart`) with the same sliding highlight.
- [x] **Buying a plan.** Finding: the app had no way to reach the billing page on purpose (store payment rules), and Settings only said "managed on the website" without a link. Now: **More, Plan and billing** (`features/billing/`) shows the plan, its end date, today's AI usage and the four steps to buy; on the **web build** a button opens `/billing.html`. A deep-blue banner on Home appears when there is no plan or it ends in 3 days or has ended (`PlanStatus`, unit tested); the dock's Plans button is on every wide screen; Settings has a Plan and billing button.
- [x] **Android build unchanged on purpose:** no link, no price; the screen only says plans are bought on the website. `tools/check_billing.py` check 8 now allows exactly one file to mention `billing.html` and requires its button to sit under `if (kIsWeb)`.
- [x] `billing.html` restyled to the same white and deep blue glass look (light and dark).
- [x] Printed invoices stay plain black on white (the invoice renderer now has its own colours).
- [x] Tests: `tokens_test.dart` rewritten (opaque, blue-leaning, WCAG AA contrast, dock fits), `plan_status_test.dart` new, More list test includes Plan and billing.

### Left for you

- [ ] Run `flutter analyze` and `flutter test`, then look at it in a browser at about 1000 px and 1400 px wide and on a phone: the dock, the backdrop glow, the blur on a slow phone.
- [ ] Decide about the Android build: if Google allows an external link for your market, the Plans button can be shown there too (remove the `kIsWeb` guard and the check). Until you decide it stays as it was.
- [ ] Other static pages (privacy, terms, appeal, wa-connect, fb-connected) are still black and white.

### Known gaps

- The in-app screen does not list prices; they are on the billing page (one source of truth, read from the database there).
- Blur (`BackdropFilter`) costs on very old phones; glass is used on a few surfaces, not on every list row.

## CI fixes - Build workflow (10 Dec 2026)

The first run of the **Build** workflow failed in two jobs. Both are fixed in `.github/workflows/build.yml` and nothing else was changed. **Not yet re-run on GitHub.**

- [x] **android, "Install signing keystore (optional)"**: `base64: invalid input`. The secret `ANDROID_DEBUG_KEYSTORE_BASE64` was set but not clean base64 (a pasted secret with a space, quote or broken line). The step now strips spaces and quotes, decodes to a temp file and checks it with `keytool` (password `android`) before installing it. A bad secret now only prints a warning and the build uses a new signing key, as when the secret is not set. The old step also left a half-written keystore behind.
- [x] **web, "Deploy to Vercel"**: `The projectSettings object is required for new projects`. The Vercel project is empty (README 2.3), so this is its first deployment and Vercel wanted the project settings. The deploy command now has `--yes`, which lets Vercel detect them itself (the error text names this option).
- [ ] Run **Build** again (Actions, Run workflow, tick "Deploy the web build to Vercel") and check both jobs are green. If the Android step prints "is not a valid keystore", save the secret again from the one line printed by `tools/gen_debug_keystore.sh`.
- Tested: the new keystore step against 8 secrets with a real `keytool` (valid, wrapped lines, spaces, quotes and CRLF, garbage, not a keystore, wrong password, truncated); the old step reproduced the same `invalid input` error. All workflow files parse, `tools/check_no_emoji.py` passes. **Not run:** GitHub Actions and Vercel themselves. The Vercel cause comes from the error text, Vercel's docs and public issue reports, not from a run; if it still fails, send the new log.

## Phase 11 - Billing and Launch

Details: `docs/phases/PHASE-11.md` (what was built, decisions, hand-test steps, gaps) and `docs/RELEASE.md` (launch checklist). The payment gateway is **bKash with the TrxID**; the plans and packs are the ones in the plan (draft prices).

### Done (written)

- [x] **Migration `20261129000000_billing.sql`**: `shops.plan_expires_at`, `admins`, `billing_settings`, `message_packs` (300 / 1,000 / 3,000 seeded), `payments`, `bkash_received`, `plan_grants`, `billing_notices`, `admin_log`, `credits.payment_id`, and 15 server-only functions (submit, approve, reject, match, receive a bKash message, grant or end a plan, add credits, expire plans, reminders, shop search, reports, knowledge pack). The price is read by the database, never sent by the owner; a TrxID counts once; approving is one locked step, once. A pg_cron job ends plans (registered by the migration when pg_cron is on)
- [x] **Billing page** `billing.html` (sign in with the app's account, "All plans, side by side" table in black and white, extra message packs, how to pay by bKash, TrxID form, payment history) plus draft `privacy.html` and `terms.html`; the app has **no buy button or link** (CI checks it); Settings shows the plan's end date
- [x] **Plans end**: 30 days, same plan adds days, another plan starts now, **2 grace days**, then the AI stops through the existing code; no end date means no end (shops given a plan by hand); one reminder email before and one after (hourly `billing-worker`)
- [x] **bKash**: approve in Admin, or forward the bKash "You have received" SMS to `payment-webhook` (secret `BILLING_WEBHOOK_SECRET`); a match notes "safe to approve" or, with **auto approve on (off by default)**, approves at once; the owner is emailed on approve and reject
- [x] **Admin screens** (More, Admin, operators only): Payments, Shops (give or end a plan, add or take back messages), Plans and payment settings, Fraud reports (and clear a number), AI trace (no messages), Config (seasons, benchmarks, Ads Manager notes); every change is logged
- [x] **Launch tools**: `release-android.yml` (signed `.aab` and `.apk`), `gen_upload_keystore.sh`, `android_release_signing.py` (tested on a sample file only), `load_test.ts` and `load_test_report.sql` (run against a local stand-in only), `RELEASE.md`
- [x] CI: `tools/check_billing.py` (RLS, server-only tables, function grants, price from tables, one-use TrxID and packs, locked approve, webhook secret, no cost price, no link from the Android app) and a step for it; 46 new TypeScript tests (703 total, all pass, `tsc --strict` clean), 1 new Dart test file (not run)

### Left in Phase 11 (needs you)

- [ ] Run **Deploy database** (`20261129000000_billing.sql`) and **Deploy functions** (`billing`, `payment-webhook`, `billing-worker`, `admin`); run `supabase/optional/billing_admin.sql` (your email, your bKash number); check the cron job (`billing_cron.sql` if missing: **without it no plan ever ends**)
- [ ] Secrets: `BILLING_WEBHOOK_SECRET` (optional), `BILLING_URL` (optional); Supabase Redirect URL for `/billing.html` (Google sign-in); run **Build** and deploy the web build
- [ ] **Try the whole path by hand** (the steps are in the doc), including a real forwarded bKash message and the expiry
- [ ] Decide the **final prices** (measure the real cost per reply first) and edit them in Admin
- [ ] Fill the blanks in the privacy and terms drafts and have them read by a lawyer
- [ ] **Build in-app account deletion** before the Play Store (not built; ask me for it as the next small phase)
- [ ] The release steps in `docs/RELEASE.md` (upload key, secrets, **Release Android**, Play Console, Data safety form)

### CI fix, 9 Dec 2026 (first CI run, `flutter analyze`)

- [x] `auth_repository.dart`: the `show OAuthProvider, SupabaseClient, User` limit on the `supabase_flutter` import hid the `signInWithOAuth` extension (analyzer error); the import is now unrestricted
- [x] `invoice_renderer.dart`: removed 4 needless `!` on `_contact` and `_who` (they are already promoted after the null check)
- [x] `shop_form_screen.dart`: removed the unused local `text` in `build`
- Not touched: the `material.dart is deprecated` infos (info only, `--no-fatal-infos`) and `anonKey` in `main.dart` (info only)
- Checked here: `tools/check_no_emoji.py` and `tools/check_order_flow.py` pass. **`flutter analyze` and `flutter test` were not run** (no Flutter SDK here): run **CI** again to confirm
- [x] `SUPABASE_ACCESS_TOKEN` secret fixed by you (Link project now passes). Analyze passes in CI
- [x] **Deploy database**: `supabase db push` aimed at a local stack by default in the latest CLI (`ECONNREFUSED 127.0.0.1:54322`); now `supabase db push --remote --yes`
- [x] **Deploy functions**: `supabase secrets set` needs a confirmation and CI has no terminal; now `supabase secrets set --yes --project-ref ...`. The `--project-ref is deprecated, use --remote=<ref>` line is only a warning and was left as it is
- [x] `fraud.dart`: `FraudCheck.fromJson` threw on a text value (`'x' as num?`); the helper is now `v is num ? v.toInt() : 0` (test `fraud_models_test.dart` expects zeros). `FraudStatus.fromJson` has the same one-line helper and was not touched
- [x] `network_flag_notice_test.dart`: the test pumped the same `ProviderScope` with 1, 0 and 1 overrides, which Riverpod forbids (assert in debug); `host()` now gives each pump a `UniqueKey`
- [x] CI (analyze and test) and **Deploy database** pass (confirmed by you, 9 Dec 2026). `Set function secrets` passes
- [x] **Deploy functions**: `supabase functions deploy` also asked for a confirmation ("Deploy 23 Functions"); now `supabase functions deploy --yes --project-ref ...`
- [ ] Run **Deploy functions** again

### Known gaps (Phase 11)

See `docs/phases/PHASE-11.md`. Main ones: never run; the SQL is untested on Postgres; the **bKash SMS format is from public examples**; auto approval trusts a text message; **no in-app account deletion**; the Google Play payments policy question is open (fallback: the APK from your website); no refunds or receipts; no proration; only message packs are for sale (no content or ad plan packs, because the plan has no prices for them); no password reset on the billing page; config editing is narrow; the load test never ran against Supabase.

## Phase 10 - Ad Plan Generator

Details: `docs/phases/PHASE-10.md`. Also in this delivery: the Phase 8 follow-up of 27 Nov 2026.

### Done (written)

- [x] `ad-plan` Edge Function (sign-in): the owner chooses a goal (chats on WhatsApp or Messenger, sales, traffic, reach), a product (inventory or typed), area (divisions + districts), budget (daily or total, 7 to 30 days) and language; a **background job** writes the plan with a stronger model and deep reasoning (`ADPLAN_MODEL`, `ADPLAN_THINKING_LEVEL`, ...), the app watches it and an **email** says when it is ready
- [x] The plan: **day-by-day checklist** (Day 1 set up, Days 2 to 7 learn, Day 7 onward scale), **two ready-to-paste Bengali ad copies**, **targeting** by area and category, **budget split in exact taka** (the model gives percentages, the code gives amounts that add up to the total), **Advantage+, Pixel and Reels guidance**, warnings
- [x] **Benchmarks from a config table** (`ad_benchmarks`: CPM, CPC, CTR, cost per message), never written by the model (the guard rejects a plan that writes one), always shown as estimates; what the budget can be expected to bring is worked out by the code from them
- [x] **Ads Manager notes** in a versioned, dated table (`ad_knowledge_pack`, one active version) injected into the prompt; every plan records its version
- [x] **Link to the AI agent** for chat goals: the code reads the real channel state (connected, paused, WhatsApp mode) and the plan's AI replies, and shows whether the agent can answer the chats the budget can bring
- [x] **Guard**: JSON shape, counts, script, split adds up to 100, any amount of taka that is not the budget or the price, benchmark numbers, other numbers and percentages, promises of results, phones, links, hashtags; the ad copies also get the content guard's price and promise checks; one retry, then the credit comes back
- [x] Monthly ad plan credits per plan (`ad_plan_usage`, atomic, one plan at a time, a failed plan gives its credit back, a lost job is failed and refunded after 15 minutes, deleting never refunds); history in `ad_plans`, reopening is free
- [x] Flutter: More, Ad plan (was Coming soon) with progress, the finished plan, Copy buttons and History; Settings has the new **Ad plan ready** email switch; no new packages
- [x] CI: `tools/check_adplan.py` (RLS, server-only tables, grants, every seeded benchmark is `placeholder`, seed equals the tests, numbers come from code), the cost-price scan covers the ad plan code; 69 new TypeScript tests (657 total, all pass, `tsc --strict` clean for the new code), 1 new Dart test file (not run)

### Phase 8 follow-up, 27 Nov 2026 (new migration `20261127000000_fraud_reveal_limit.sql`)

- [x] **Daily limit on My Customers flags**: a shop may see the network's record of at most `fraud_settings.customer_reveal_daily_limit` (default 100) **new** numbers a day through My Customers and the order screens; numbers already seen keep showing for free; newest customers first; server-only record of two hashes and a day. `tools/check_fraud_privacy.py` checks the shape and fails if the limit is removed. **The SQL has never run on Postgres**; see `docs/phases/PHASE-8.md` for how to test it by hand

### Left in Phase 10 (needs you)

- [ ] Run **Deploy database** (`20261127000000_fraud_reveal_limit.sql`, `20261128000000_ad_plans.sql`) and **Deploy functions** (`ad-plan`); set the secret **`ADPLAN_MODEL`** (the strongest Gemini model your key can use) and, for a Gemini 3 model, `ADPLAN_THINKING_LEVEL`; give your test shop a plan
- [ ] Check your Supabase plan's **function time limit**: a plan with deep reasoning takes a minute or two and the job must end before the limit (see the doc)
- [ ] **Replace the placeholder benchmarks** with your own Ads Manager numbers and **compare the Ads Manager notes with the real screens**, then publish version 2 (`supabase/optional/adplan_admin.sql`)
- [ ] Try it with real Gemini, every goal, Bengali and English, with the channel connected and not; judge the checklist, the Bengali ad copies and the targeting, and send me what to tune
- [ ] Test the reveal limit by hand (the steps are in `docs/phases/PHASE-8.md`)

### Known gaps (Phase 10)

See `docs/phases/PHASE-10.md`. Main ones: plan quality unseen and the guard may be too strict; **benchmark numbers are my rough placeholders, not data**; the Ads Manager notes come from a few searches, not from Ads Manager; "what to expect" is arithmetic on those placeholders; no push (email and a refreshing screen only); a running plan cannot be cancelled; Copy only, no share sheet; the plan is not connected to the owner's real Ads Manager; no extra ad plans for sale until Phase 11.

## Phase 9 - Content Generator

Details: `docs/phases/PHASE-9.md`.

### Done (written)

- [x] `content` Edge Function (sign-in): write a **Short post** (hook first, for Reels) or a **Full post** (story-based) in Bengali, English or both, with a **pinned comment blueprint** (answer, how to order, question); from an inventory item, the owner's own words, or a **photo**; one credit per draft, given back when it fails
- [x] **Reels hook validator**: 125 characters (code points), counter and a shorter suggestion, never a red mark or a block; the same algorithm in TypeScript and Dart with the same test examples
- [x] **Season-smart hooks**: `content_seasons` (8 rows, Hijri dates from the tabular calendar, `date_adjust_days` of -1/0/+1 for the moon), the writer never writes a calendar date
- [x] **Daily sample chips** for 9 categories: `content-worker` writes them once a day (cron), the app reads only the cache, built-in chips until then
- [x] **Output guard**: JSON shape, script, any amount in taka that is not the shop's price, other numbers, phones, links, hashtags, unsupported promises (free delivery, guarantee, warranty, refund, discount, percentages); one retry, then the credit comes back
- [x] Monthly content credits per plan (`content_usage`, atomic, Bangladesh month, deleting history never refunds); history in `content_history`
- [x] Flutter: More, Content (was Coming soon) with History; copy buttons; no new packages
- [x] CI: `tools/check_content.py` (RLS, server-only tables, grants, season seed equals the tests), the cost-price scan now covers the content code; 73 new TypeScript tests (588 total, all pass, `tsc --strict` clean), 2 new Dart test files (not run)

### Left in Phase 9 (needs you)

- [ ] Run **Deploy database** (`20261126000000_content.sql`) and **Deploy functions** (`content`, `content-worker`); give your test shop a plan (`update public.shops set plan_id = 'growth' ...`)
- [ ] Try it with real Gemini: short and full post, Bengali, English and both, from an item, typed words and a photo. Judge the Bengali and send me what to tune
- [ ] Optional: `supabase/optional/content_cron.sql` for the daily chips
- [ ] Check the occasion dates when one is near (`date_adjust_days`, `supabase/optional/content_admin.sql`)

### Known gaps (Phase 9)

See `docs/phases/PHASE-9.md`. Main ones: writing quality unseen and the guard may be too strict; Copy only, no share sheet (needs `share_plus`); photos under 3 MB; chips are model-written and unreviewed; no extra credits or plan ledger until Phase 11.

## Phase 8 - Fraud Network

Details: `docs/phases/PHASE-8.md`.

### Done (written)

- [x] One shared record of parcel outcomes per phone number: delivered, cancelled, returned. The number is normalized and hashed (HMAC-SHA256, random key created in Supabase Vault by the migration); shop and order ids are hashed too; every network table is server-only (no policy, no grant)
- [x] A trigger on `orders.status` reports delivered, cancelled (parcel was booked or in transit) and returned moves, once per order, never for test-chat orders, and can never stop an order from moving; `set_order_status` and the courier code are untouched
- [x] Flag rule from the plan: 2 or more cancelled parcels (`fraud_settings`; options: different shops, count returns); a flag is a warning, never a block
- [x] Abuse limits: per shop per number, bad events per shop per day, manual lookups per shop per day (AI checks are not counted), reports per shop per day
- [x] `fraud` Edge Function: check a number (numbers and flag only, tested), lookups left, report a wrong flag (only a hash is kept)
- [x] AI agent: a flagged number sends the order to Needs review with a reason for the owner; the model is told never to mention it to the customer; a broken or missing network never blocks an order
- [x] Flutter: More, Fraud check (was Coming soon); My Customers shows the Caution tag for flagged numbers (read live, separate from the owner's own mark)
- [x] CI: `tools/check_fraud_privacy.py` (server-only tables, no identifying columns, no direct reads, trigger rules equal `rules.ts`); 39 new TypeScript tests (484 total, all pass, `tsc --strict` clean), 1 new Dart test file (not run)

**Follow-up, 25 Nov 2026** (new migration `20261125000000_fraud_hardening.sql`)

- [x] Your decisions: an owner's cancel or reject **before booking counts** as a customer cancellation (trigger, `rules.ts`, tests); `flag_counts_returned = true`
- [x] **Back-fill** of past orders: `select public.fraud_backfill_orders();` (batches, safe to run again, delivered first, keeps each order's own date)
- [x] **Customer appeal page** (`appeal.html`, Bengali and English) with an **SMS code** to prove the number, public function `fraud-appeal`, a generic SMS gateway (no provider chosen yet), codes only for numbers on record and the same answer either way, limits per number and per day
- [x] **Flag warning** on the order screen, the Book a courier screen and the manual order screen (existing customer): "a warning, not a block"
- [x] **Collusion defence**: a shop's cancelled and returned reports count only after it has 3 delivered parcels in the network (`reporter_min_delivered`)
- [x] Operator functions and ready SQL for appeals (`fraud_resolve_appeal`, `fraud_clear_phone`, `supabase/optional/fraud_admin.sql`); the Admin screen itself stays in Phase 11
- [x] 9 AI eval cases for the network (171 in all, never run against a real model); 31 new TypeScript tests

### Left in Phase 8 (needs you)

- [ ] Run **Deploy database** (`20261124000000_fraud_network.sql`, then `20261125000000_fraud_hardening.sql`), **Deploy functions** (`fraud`, `fraud-appeal`, and the AI functions) and **Deploy web** (the appeal page); check `select public.fraud_ready();` is `true` (if Vault is off, enable it and create the secret `fraud_hash_secret`, see the doc). Never change that secret
- [ ] Run `select public.fraud_backfill_orders();` once (again while it says `"more": true`)
- [ ] **Choose an SMS provider** for the customer appeal page and send me its API; until then the page says "not available" (details and secret names in `docs/phases/PHASE-8.md`)
- [ ] Decide whether to set `flag_min_sellers = 2` (the best defence against two shops flagging a number together)
- [ ] Try the flow in `docs/phases/PHASE-8.md`: a test shop needs 3 delivered parcels first, or set `reporter_min_delivered = 0` while testing
- [ ] Privacy Policy and Terms: what the network shares, the back-fill of past outcomes, the appeal by SMS code, owner cancels counting; get a lawyer's view (Bangladesh data protection law)
- [ ] Send the CI log: `flutter analyze` and `flutter test` have never been run on any phase

### Known gaps (Phase 8)

See `docs/phases/PHASE-8.md`. Main ones: never run (the SQL with Vault and pgcrypto is untested; the SMS gateway has not met a real provider); no Admin screen until Phase 11 (reports are read and closed in SQL); the flags in My Customers and on the order screens now have a daily limit on new numbers (27 Nov follow-up, SQL untested), but many shops still multiply it; two colluding shops that each deliver 3 parcels can still flag a number; a new number typed into a manual order has no warning until the order is saved; the network eval cases were never run against a real model.

## Phase 7 - Couriers

Details: `docs/phases/PHASE-7.md`.

### Done (written)

- [x] Five adapters behind one interface (connect, createParcel, getStatus, cancel, areas): Steadfast, Pathao (token login, refreshed automatically), RedX, Paperfly, CarryBee; limits of each courier checked before sending; test server switch for Pathao, RedX, CarryBee
- [x] Booking from a confirmed order: the order is claimed first (no double booking, tested), the parcel saved, the order moves to Booked; a clear "no" frees the order, a timeout keeps it locked 5 minutes and tells the owner to check the courier panel; unique reference per attempt (`BAI-12`, `BAI-12-2`)
- [x] Cancel a parcel before pickup (RedX, CarryBee, Paperfly by API; Steadfast and Pathao have no cancel call, the app says where to cancel); the order goes back to Confirmed
- [x] Tracking by polling (cron every 15 minutes, a parcel at most every 30) and a Refresh button; courier words mapped to order moves (booked, in transit, delivered, returned, cancelled) with stock handling; unknown words never move an order; parcels dropped before pickup free the order
- [x] Credentials: AES-256-GCM (same key as Page tokens), server-only table without grants, never returned to the app or logged
- [x] Parcel label PDF with a QR code of the tracking code (print and share, web and Android), built from the order
- [x] Email for parcel problems only (returned, cancelled, dropped, partly delivered), with a Settings switch
- [x] Flutter: More, Couriers (connect, store, weight, disconnect); Book a courier screen (courier, RedX/Pathao area, cash, weight, note); courier card on the order screen
- [x] Migration `20261123000000_couriers.sql`, functions `couriers` and `courier-worker`, `supabase/optional/courier_cron.sql`, deploy workflow, `supabase/config.toml`; 86 new TypeScript tests (445 total, all pass, `tsc --strict` clean), 2 new Dart test files and one extended (not run)

### Left in Phase 7 (needs you)

- [ ] Run **Deploy database**, **Deploy functions**, and the cron file `supabase/optional/courier_cron.sql` once
- [ ] Try each courier with your own account (test server where one exists; Steadfast and Paperfly: one real parcel to yourself, cancelled in the courier panel) and send me any message about a missing field or an unexpected answer
- [ ] Check the hosts I could not confirm (Pathao live, CarryBee live and sandbox) and set the `COURIER_*` secrets if needed
- [ ] Privacy Policy and Terms: customer name, phone and address go to the courier
- [ ] Send the CI log: `flutter analyze` and `flutter test` have never been run on any phase

### Known gaps (Phase 7)

See `docs/phases/PHASE-7.md`. Main ones: never run; adapters built from SDK and plugin documentation because the couriers' own pages could not be read (Pathao live host, CarryBee hosts and store list, Paperfly milestone keys and cancel, RedX cancel body are the least certain); polling only, no courier webhooks; Pathao areas optional and CarryBee areas not built; Paperfly also needs its `paperflykey` (plan deviation); credentials use the Phase 3 key, not KMS (plan deviation); no fees stored, no returns or exchanges; the in-memory test database is not Postgres.

## Phase 6 - WhatsApp

Details: `docs/phases/PHASE-6.md`.

### Done (written)

- [x] Connect a WhatsApp Business number with Embedded Signup: static page `wa-connect.html` (web build) + function `whatsapp-connect` (one-time nonce, no login in the browser tab) + `channels` actions `whatsapp_start` / `whatsapp_status`; token exchange, webhook subscription, number registration (PIN kept encrypted; skipped for numbers that stay in the WhatsApp Business app), token encrypted like Page tokens
- [x] Webhook `whatsapp-webhook` (Meta signature, dedupe, same worker): customer messages (text, caption, picture, voice, buttons), delivery statuses, `smb_message_echoes` (owner writes in the WhatsApp Business app: AI stays quiet), display name updates
- [x] Two modes per number: `ads_only` (default; direct messages are not read or saved) and `ads_and_direct`; the ad (`ad_ref`) and Meta's free entry point window (`fep_*`) are tracked per chat, with the 24 hour first-reply rule; window over means the AI is quiet in that chat
- [x] Free allowance guard: messages sent outside a free window are counted per number and UTC month (`wa_usage`); direct mode switches itself off before the limit (limit, buffer, warning ratio, window hours are settings), and at once if Meta reports a billed service message; owner gets a warning email and a switch-off email, once each per month
- [x] The AI sends, reminds and delivers owner answers / order messages on WhatsApp the same way as on Messenger; pictures and voice (Phase 5) work on WhatsApp through media ids; first answer of an ad chat gets a one-turn note about the ad headline
- [x] Display name status shown in the app with a "check again" button; Meta billing note in the app
- [x] Flutter: Agents has a WhatsApp section, a Connect WhatsApp screen, and the shared number screen shows display name status, the mode switch and "direct chat messages this month X of Y"
- [x] Phase 5 gap fixes: MP4 voice default is now `audio/m4a` (checked in Google's current audio guide); other three gaps answered in `docs/phases/PHASE-6.md` (image embeddings and the confidence number are proposed, not built)
- [x] Migration `20261122000000_whatsapp.sql`; deploy workflow, `supabase/config.toml`, README and `docs/META_SETUP.md` (new WhatsApp section) updated; 72 new TypeScript tests, 8 new Dart tests (not run)

### Left in Phase 6 (needs you)

- [ ] Meta app: create the Embedded Signup configuration, add the WhatsApp webhook and the JavaScript SDK domain (`docs/META_SETUP.md`, WhatsApp); set repository secret `META_WA_CONFIG_ID`
- [ ] Run **Deploy database**, **Deploy functions**, redeploy the **web** build (it contains `wa-connect.html`)
- [ ] Try the steps in `docs/phases/PHASE-6.md` ("Left for you") with a real number and a Click-to-WhatsApp ad
- [ ] Check Meta's official pricing page and set `WHATSAPP_FEP_WINDOW_HOURS` (72 or up to 168) and `WHATSAPP_FREE_SERVICE_MESSAGES`
- [ ] Read Meta's current WhatsApp Business Solution Terms about AI providers (this agent is shop-specific; confirm before launch)
- [ ] Update the Privacy Policy and Terms for WhatsApp
- [ ] Send the CI log: `flutter analyze` and `flutter test` have never been run on any phase (Phase 6 added Dart)
- [ ] Decide on image embeddings: recommended `gemini-embedding-2` (same Gemini key); say "yes" and it is built as a small separate step

### Known gaps (Phase 6)

See `docs/phases/PHASE-6.md`. Main ones: never run; Meta payload shapes (`smb_message_echoes`, `pricing` in statuses, `name_status`, signup `featureType`) come from documentation, not live traffic; the ad context is only the ad headline; direct-mode counting is our own (conservative), not Meta's exact meter; Meta's data deletion callback does not find WhatsApp channels (Disconnect and shop deletion do); no templates or messages outside the 24 hour window; no WhatsApp Business app history import.

## Phase 5 - Multimodal

Details: `docs/phases/PHASE-5.md`.

### Done (written)

- [x] Webhook keeps the download link of pictures and voice messages until the event is finished (migration `20261121000000_multimodal.sql`, one column); links are emptied afterwards
- [x] Picture to product: describe (Gemini vision), search the shop's items, compare with the shop's own photos, decide in code (match only with high confidence, a photo to compare and no rival; otherwise options or "not found" and `ask_owner`)
- [x] Payment screenshots are never treated as proof of payment; non-product pictures get a scope reply or go to the owner as a complaint
- [x] Voice to text with Gemini audio (Bengali, English, Banglish); low confidence asks the customer to repeat, numbers heard in voice are confirmed in writing before use
- [x] Files are opened only when the AI will really answer (not when paused, outside hours, over the limit, blocked, or the owner is chatting); Meta's own hosts only; size caps; at most 2 pictures and 2 voice clips per batch
- [x] One AI reply is counted per batch, however many files; the extra model calls are added to the run's tokens and marked in `ai_runs.tools`
- [x] Readable lines saved in the chat (`[Picture] ...`, `[Voice message] "..."`); instructions to the AI are for that turn only; prices never in the notes
- [x] Settings `MEDIA_*` (off switch, MP4 audio type, size caps); `MEDIA_ENABLED` and `MEDIA_MP4_AUDIO_MIME` pass through Deploy functions
- [x] CI cost-price scan now covers the media folder; 69 new TypeScript tests

### Left in Phase 5 (needs you)

- [ ] Run **Deploy database**, then **Deploy functions** (no new Meta permission needed)
- [ ] Try the eight steps in `docs/phases/PHASE-5.md` ("Left for you") with a second Facebook account on the real Page, especially a Bengali voice clip
- [ ] If voice fails on the file type, set secret `MEDIA_MP4_AUDIO_MIME` to `audio/mp4`, `audio/aac` or `video/mp4` and redeploy (the default is now `audio/m4a`, which Google's current audio guide lists; not tried on a real clip)
- [ ] Update the Privacy Policy and Terms: customer pictures and voice clips are sent to Google (Gemini) to be read; no file is stored
- [ ] Collect about 20 real Bengali voice clips and 20 real product photos to measure the exit check (the tests use scripted model answers)
- [ ] Send the CI log: `flutter analyze` and `flutter test` have still never been run on any phase (this phase changed no Dart)

### Known gaps (Phase 5)

See `docs/phases/PHASE-5.md`. Main ones: never run; no image embeddings (candidates come from the model's search words and the existing item search); no ffmpeg (MP4 voice now sent as `audio/m4a`, listed by Google but untried); "confidence" is the model's own word; voice length is limited by file size; the Playground cannot send a picture or voice; Messenger only (WhatsApp media is Phase 6).

## Phase 4 - Orders and Customers

Details: `docs/phases/PHASE-4.md`.

### Done (written)

- [x] Order list (live, search, status filters with counts) and order screen (customer, items, totals, history, call, status buttons)
- [x] Status flow in the database (`set_order_status`), app buttons checked against it in CI (`tools/check_order_flow.py`)
- [x] `needs_review`: Approve, Reject, Message customer (new Edge Function `order-actions`, 24-hour window respected); the Inbox question closes and links to the order
- [x] Manual orders (existing or new customer, inventory items with variants or custom lines, price and quantity, delivery, discount, note) and editing of contact details, note, delivery charge, discount
- [x] Stock: taken on Confirm, given back exactly on Cancel or Return, "Confirm anyway" when short; test-chat orders can never take stock
- [x] Invoice PDF on the phone (Bengali, English or both), share, print; shop phone and address fields
- [x] Customers created by orders, list, search, caution mark with reason, history, CSV export; a customer with a caution sends the AI's next order to review
- [x] Analytics (7, 30, 90 days, black bar charts) and a Home screen with what needs you and today's numbers
- [x] Email alert for new orders (throttled, listed together) and three switches in Settings
- [x] Migration `20261120000000_orders_customers.sql`; order numbers per shop; test-chat orders hidden and deleted with the chat

### Left in Phase 4 (needs you)

- [ ] Run **Deploy database** first (the app reads new columns), then **Deploy functions** (new `order-actions`)
- [ ] Send the CI log: `flutter analyze` and `flutter test` have still never been run on any phase, and this phase added about 3,500 lines of Dart
- [ ] Try the eight steps in `docs/phases/PHASE-4.md` ("Left for you") on a phone and on the web, especially the Bengali invoice
- [ ] If `flutter pub get` fails on `pdf` or `printing`, change the version numbers (chosen without network access)

### Known gaps (Phase 4)

See `docs/phases/PHASE-4.md`. Main ones: never run (Dart, SQL, the new function); invoice text is an image inside the PDF; items of an order cannot be edited; the list loads the newest 300 orders; no customer merge; no advance-payment tracking.

## Phase 3 - Messenger

Details: `docs/phases/PHASE-3.md`. Setup: `docs/META_SETUP.md`.

### Done (written)

- [x] Webhook with signature check, dedupe, quick 200, background AI turn; several quick messages answered together
- [x] Facebook login on the server (code exchange, long-lived token, Page list), Page choice in the app, subscription to messages, postbacks and echoes
- [x] Page token encrypted (AES-256-GCM), never readable by the app; one Page can belong to one shop
- [x] Pause (1 h, 3 h, today, until resumed), weekly AI hours, quiet time after the owner writes in the Page inbox, block and unblock, one-tap disconnect
- [x] Nothing is read or saved while paused, outside AI hours, over the daily limit, or for a blocked customer
- [x] Owner answers delivered to the customer on Messenger; readable errors when Meta refuses
- [x] Optional reminder for half-finished orders (off by default, never 22:00-08:00, one per chat, inside the 24-hour window)
- [x] Token problems: channel goes to "Needs reconnect", owner emailed, reconnect keeps settings
- [x] Meta data deletion and deauthorize callbacks
- [x] App: Agents, Connect Messenger, Page screen, Customer chats with transcript
- [x] Migration `20261119000000_messenger.sql`, optional `supabase/optional/messenger_cron.sql`

### Left in Phase 3 (needs you)

- [ ] Secrets and Meta dashboard fields (`docs/META_SETUP.md`), then Deploy database, Deploy functions, deploy web
- [ ] Run the six-step check on a real Page with a second Facebook account
- [ ] Send the CI log: `flutter analyze` and `flutter test` have still never been run on any phase

### Known gaps (Phase 3)

See the list in `docs/phases/PHASE-3.md`. Main ones: never run end to end; pictures and voice get a "please write" reply until Phase 5; reminder text is fixed; no live refresh on the Page screen.

## Phase 2 - AI Core + Playground

Details: `docs/phases/PHASE-2.md`.

### Done (written)

- [x] LLM provider abstraction + Gemini provider (function calling, thought signatures kept, thinking tokens counted, retry on busy)
- [x] System prompt: Bengali, English and Banglish, shop language setting, emoji off by default, scope and injection rules
- [x] Six tools: `search_items` (several spellings at once), `get_knowledge`, `update_order_draft`, `submit_order`, `ask_owner`, `check_phone_risk`
- [x] Output guard: prices, stock numbers and phone numbers must come from shop data; blocks ids and prompt leaks; language and emoji rules; one retry, then hold message + owner question
- [x] Cost price protection in two layers (AI never reads the cost table, checked in CI; the guard)
- [x] Orders by AI: server-side prices and stock, variant required, summary first and confirmation in a later message, phone normalisation, `needs_review` rules (bad phone, repeat orders, duplicate, advance claimed)
- [x] Owner loop: question, Inbox, one-line answer written to the customer in their language, saved to Knowledge (optional), 24-hour window expiry, dismiss
- [x] Usage metering: plan limit first, then extra credits, `limit_reached` state, daily reset (Asia/Dhaka), per-run token log, `ai_runs_daily` view
- [x] Owner alerts by email (Resend), throttled to one per shop every 5 minutes, with a "Send test email" button
- [x] App: AI Playground (test chat with tool and token details), live Inbox, Settings "AI agent" section (usage, emoji, test email)
- [x] Eval: 162 cases, runner, report with tokens per reply and cost estimate, model comparison, GitHub workflow "AI eval"
- [x] CI: AI code scan for cost prices, TypeScript tests for all shared code, `tsc --strict` type check
- [x] Database migration `20261118000000_ai_core.sql`, optional `supabase/optional/ai_maintenance.sql`

### Left in Phase 2 (needs you, nothing runs until these are done)

- [ ] Add repository secret `GEMINI_API_KEY` (and optionally `GEMINI_MODEL`, `GEMINI_THINKING_LEVEL`, `RESEND_API_KEY`, `NOTIFY_FROM_EMAIL`, `APP_URL`)
- [ ] Run **Deploy database** (new migration), then **Deploy functions**. Report any SQL or deploy error.
- [ ] CI: `flutter analyze` / `flutter test` have **never been run** on any phase. Send the log; compile errors come first.
- [ ] Try the Playground on a phone: "genji ache ki", "eta ki pauya jabe?", "kobe asbe amr ponno", an order from start to confirmation, a discount request, an Inbox answer
- [ ] Run **AI eval** and send me `report.md`. Phase 2 exit check from the plan: cost-price leaks = 0 and wrong price/stock = 0, then the model is chosen
- [ ] Use the eval's tokens-per-reply to recalculate plan prices (the plan's 0.4 taka per reply is only a guess)

### Known gaps (Phase 2)

- Never run: Dart code, SQL, the live Gemini request, the Resend call. The model id `gemini-3.5-flash` and the thinking-level setting are from my reading of Google's docs; both are settings.
- The eval set is synthetic. Real chats should be added when you have them. The eval does not test semantic (embedding) search.
- The guard checks numbers, not meaning (a correct price on the wrong product, or "available" for an out-of-stock item, is caught only by the eval cases).
- Conversation memory is the last 24 messages, no summary yet.
- Embedding provider still undecided; without one, search is by name and the AI's spelling variants.
- ~~No order list screen yet~~ Done in Phase 4 (orders, review actions, stock on Confirm).
- No order tracking yet: "kobe asbe amr ponno" is passed to the owner.
- No push on Android when the app is closed (email instead).
- No automated tests for the database functions or policies.

## Phase 1 - Business Data (still open)

- [ ] First CI run, first database run, deploy functions and try the API with curl (docs/API.md)
- [ ] Embedding provider key (optional for now)
- [ ] Real-phone check: onboarding, item with images, CSV import with a Bengali file, search
- Known gaps: CSV export goes to the clipboard; no variants or images in CSV import; no rate limit on the public API; forgot password missing (Phase 0).

## Decisions

1. ~~Android background push~~ **Decided:** email when the app is closed (live updates while it is open).
2. ~~LLM provider~~ **Decided:** Gemini. The exact model (for example `gemini-3.5-flash` against `gemini-3.1-flash-lite`) is chosen from the eval.
3. **Embedding model.** Still open. Any OpenAI-compatible provider that returns 1024 numbers works.
4. ~~Payment gateway~~ **Decided 29 Nov 2026 (Phase 11):** bKash with the TrxID (checked by you in Admin, or by a forwarded bKash message). Still open: final plan prices (after the cost measurement above).
5. ~~Speech-to-text provider~~ **Decided (Phase 5):** Gemini's audio input, same key as the chat. Bengali quality is unmeasured until real clips are tried.

6. **Decided 25 Nov 2026 (Phase 8):** an owner's cancel before booking counts as a customer cancellation; returned parcels flag.
7. **Open:** SMS provider for the customer appeal page; `flag_min_sellers` (1 or 2).
8. **Decided 27 Nov 2026 (Phase 10):** the ad plan's email alert is a new Settings switch (**Ad plan ready**); the plan's benchmark numbers come only from a config table and are shown as estimates; the fraud flag read through My Customers has a daily limit on new numbers.

9. **Decided 29 Nov 2026 (Phase 11):** the billing page is a plain page beside the web app (not Next.js); 30 day plans with 2 grace days; no automatic trial (give a plan from Admin); only message packs are for sale; payment records stay after a shop is deleted; auto approve of bKash messages is off until you turn it on.

## Next

Phase 11 is the last phase of the plan. Before launch, in this order: run the database and function deploys of Phase 11 and the hand test (`docs/phases/PHASE-11.md`); the earlier "left for you" lists (Phases 3 to 10) still stand; then **in-app account deletion** (a small phase: Google Play requires it), the final prices, the lawyer's read of the privacy and terms drafts, and `docs/RELEASE.md`. Image embeddings for picture search (recommended: `gemini-embedding-2`, see `docs/phases/PHASE-6.md`) are a separate small step once you say yes.

## Rename to EZ Sales AI and account deletion (17 Dec 2026)

Written, not compiled or deployed (Flutter and the new function are untested).

- Visible name is now EZ Sales AI. Internal ids are unchanged: `com.buildai.app`, Dart package `build_ai`, `bai_live_` keys, `BAI-` courier references, launcher icons.
- New `delete-account` function and a button in Settings. Run Deploy functions.
- Still open: image embeddings, text embedding provider, Web Push, chat summary, budget alert, CarryBee areas.

## Embeddings (17 Dec 2026)

Written, never run against Gemini or a database. No migration.

- With no EMBEDDING_API_KEY, `gemini-embedding-2` (GEMINI_API_KEY) embeds items, knowledge and queries.
- A customer's picture is also embedded and compared with the item text vectors (item photos are not embedded).
- Run Deploy functions, then `supabase/optional/embed_cron.sql` if not already, so pending items get vectors.

## Chat summary and budget alert (17 Dec 2026)

Written, never run against Gemini or a database.

- Messages older than the history window are summarised in batches of 10.
- Email at 80% and 100% of `AI_MONTHLY_TOKEN_BUDGET` to `BUDGET_ALERT_EMAIL` (hourly `billing-worker`, needs `billing_cron.sql`). Counts chat replies only, not summaries, content or ad plans.
- Run Deploy database, then Deploy functions.
- Still open: Web Push, CarryBee area mapping.

CarryBee area mapping is not built: the city/zone endpoints could not be confirmed. Booking works without them. Needs CarryBee's API document.
