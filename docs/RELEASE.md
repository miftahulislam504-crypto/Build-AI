# Release checklist (Phase 11)

The app goes out in two forms: the **web app** (Vercel, from the Build workflow) and the **Android app** (Play Store bundle, or an APK you give by link). The first step is always the same: the CI log of the Build workflow is green.

## Before anything: things that must be true

- [ ] Database deployed (all migrations up to `20261129000000_billing.sql`), functions deployed, `supabase/optional/billing_admin.sql` run (you are an admin, bKash number set).
- [ ] The plan expiry job exists (`select * from cron.job where jobname like 'billing%'`).
- [ ] Final plan and pack prices are set in Admin (after measuring the real cost per reply).
- [ ] The test path of `docs/phases/PHASE-11.md` was run end to end with a real bKash payment.
- [ ] Meta: the Privacy Policy URL (`https://<your-vercel-app>/privacy.html`) and the Data Deletion callback are set in the Meta app (see `META_SETUP.md`). The privacy and terms pages are **drafts**: fill the blanks and have a lawyer read them.
- [ ] **In-app account deletion exists** (it does not yet, see PHASE-11 gaps). Required by Google Play.
- [ ] The Flutter checks pass (`flutter analyze`, `flutter test` in CI).

## 1. Web

Run **Build** (workflow). It writes `billing-config.js` and the pages into the web build; deploy the web build artifact to Vercel as before. Then open `/billing.html`, `/privacy.html`, `/terms.html`, `/appeal.html` once.

## 2. Android signing key (once)

1. On a machine with a JDK (Termux: `pkg install openjdk-17`): `bash tools/gen_upload_keystore.sh`. Choose a password. **Keep `upload.keystore` and the password safe**; losing them means asking Google to reset the upload key.
2. Add four repository secrets: `ANDROID_UPLOAD_KEYSTORE_BASE64` (printed by the script), `ANDROID_UPLOAD_STORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS` (`upload`), `ANDROID_UPLOAD_KEY_PASSWORD` (the same password).
3. `SUPABASE_URL` and `SUPABASE_ANON_KEY` secrets must exist (the Build workflow uses them too).

## 3. Build the release

Actions, **Release Android**, Run workflow, give the version (for example `1.0.0`). The build number is the run number, so every upload is higher than the last. The artifact `ez-sales-ai-release` holds the `.aab` (for Google Play) and a signed `.apk` (for a link). If the signing step stops with "does not look like Flutter's template", the Gradle file changed shape; add the release signing config by hand, as in the Flutter documentation "Sign the app".

## 4. Google Play Console

1. Create the app (Production later; start with **Internal testing**, then **Closed testing**; a new personal developer account needs a closed test with testers for a set time before Production, check Google's current rule).
2. **Play App Signing**: accept it, upload the `.aab`. Google keeps the real signing key; your upload key proves it is you.
3. **Privacy policy** address: `https://<your-vercel-app>/privacy.html`.
4. **Data safety** form, from what the app does: it collects email, name, phone numbers and addresses of the shop's customers (entered by the owner), photos the owner uploads, messages from the connected channels; data is sent to Supabase, Google Gemini, Meta, Resend and the couriers the owner chooses; it is encrypted in transit; the owner can ask for deletion (the account deletion address). Answer from the real behavior, and re-read it when a phase adds a feature.
5. **Account deletion**: the in-app option and the web address for the request (Play requires both). Not built yet.
6. **Payments**: the Android app shows no prices, buy buttons or links, and plans are bought on the website. The web build has a Plan and billing screen with a button to the billing page (`kIsWeb` only; `tools/check_billing.py` enforces it); the Android build only says that plans are bought on the website. Read Google's current Payments policy for services used in the app; if Google asks for Play Billing, the fallback in the plan is to give the APK from the website instead of the Play Store.
7. Content rating questionnaire, target audience (adults, business use), app category (Business), contact email, store listing text and screenshots (English UI).

## 5. After release

- Watch **Admin, AI trace** (errors, failed checks), **Payments** (waiting), and the Supabase function logs for the first days.
- Run `tools/load_test.ts` against staging before big events (Eid sales): see the top of that file.
- Re-check Meta's WhatsApp pricing page before launch and put the numbers in `config` (see the plan, M5).

## 6. Backend deploys, staging and the watchdog (Phase S1)

Applies to the database and Edge Functions (the "Deploy database" and "Deploy functions" workflows).

**A deploy never runs on code that failed a test.** Both workflows first run `checks.yml`: the TypeScript tests, `tsc`, `deno check` of every Edge Function, the SQL checks, the secret scan, the log-privacy check, and the database test (every migration applied to a real PostgreSQL with pgvector, then the isolation, replay, race and fix tests). If one fails, nothing is deployed.

**Production approval (once).** GitHub, Settings, Environments, `production`: tick **Required reviewers** and add yourself. After that every deploy to production waits until you press Approve. (A push to `main` always targets production.) **In a private repository this option needs GitHub Enterprise**; on Free, Pro and Team it exists only for public repositories. Without it, control the order of a risky release by disabling "Deploy functions" in Actions, pushing, waiting for "Deploy database" to finish, then enabling it and running it by hand.

**Staging (once, optional but recommended before real shops).**
1. Create a second Supabase project (the free plan is enough).
2. GitHub, Settings, Environments, New environment `staging`. Add the same secret names as production (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, the function secrets), with the staging values. Never reuse production keys there.
3. Actions, "Deploy database", Run workflow, target `staging`. Then "Deploy functions", target `staging`. Try the change, then let the push to `main` go to production.

**Watchdog (once).** Add the repository secrets `SUPABASE_PROJECT_REF` and `OPS_HEALTH_TOKEN` (a long random text, for example `openssl rand -hex 32`), then run "Deploy functions" again so the function gets the same value. Turn on GitHub notifications for failed workflows. The "Watchdog" workflow then asks `ops-health` once an hour and fails, so GitHub emails you, when something is wrong. What each alert means: `docs/runbooks/watchdog-alerts.md`.

**Scheduled jobs (once).** Run `supabase/optional/all_cron.sql` in the SQL editor (fill in the two values at the top). It replaces the six separate `*_cron.sql` files and is safe to run again.

**Roll back a bad deploy.**
- Functions: revert the commit on `main` and approve the deploy (the old code is deployed again). Or Actions, "Deploy functions", pick the previous good commit through "Run workflow" on that ref.
- Database: migrations only move forward. Write a new migration that undoes the change. Before a risky migration take a backup (`docs/runbooks/backup-restore.md`).

**Secrets that exist only in function settings** (set through the deploy workflow): `OPS_HEALTH_TOKEN`; `BILLING_ALLOW_URL_SECRET` (leave empty; `true` only if the SMS forwarding app cannot send a header); `CONTENT_LLM_TIMEOUT_MS` (optional). Tuning settings with defaults: `AI_LLM_TIMEOUT_MS`, `AI_TURN_BUDGET_MS`, `AI_MAX_REPLIES_PER_CONVERSATION_PER_HOUR` / `_PER_DAY`, `CHANNEL_META_TIMEOUT_MS`, `CHANNEL_REPLY_RETRY_*`, `API_RATE_PER_KEY_PER_MINUTE`, `API_RATE_PER_ADDRESS_PER_MINUTE`, `API_MAX_BODY_BYTES`.

