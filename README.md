# EZ Sales AI

AI Sales Agent for Messenger and WhatsApp businesses. One Flutter codebase for Android and Web.

- Stack: Flutter, Supabase (Auth, Postgres, Storage, Edge Functions), GitHub Actions, Vercel (web). No Firebase.
- Plan: `docs/BUILD_AI_FINAL_PLAN.md`
- Progress: `progress.md`
- Phase notes: `docs/phases/`

## 1. Project layout

```
lib/
  main.dart, app.dart            entry point and app root
  core/
    config/                      --dart-define values, app constants
    theme/                       tokens (black/white/grey only) and ThemeData
    router/                      go_router setup, auth redirect, destinations
    validation/                  form validators
    widgets/                     shared widgets (button, empty state, badge, ...)
  features/
    auth/                        login, sign-up, auth state
    shell/                       floating glass bar (phone) and floating glass dock at the top (wide)
    home, inbox, orders, customers, analytics, inventory, ai, channels, more, settings, billing
test/                            unit and widget tests
tools/                           CI helper scripts
supabase/migrations/             database schema and Row Level Security
supabase/functions/              Edge Functions: public-api, embed-items, owner-answer, order-actions, channels, couriers, courier-worker, fraud, fraud-appeal, content, content-worker, ad-plan (+ shared code and tests)
supabase/optional/               SQL you run by hand (cron jobs, operator statements)
docs/API.md                      public API guide
vercel/config.json               routing and cache headers for the Flutter web build
platform_overrides/              icons applied to the generated android/ and web/ folders
```

`android/` and `web/` are not committed. CI creates them with `tools/bootstrap_platforms.py`
(`flutter create` plus patches: app name, INTERNET permission, minSdk 24, sign-in deep link, icons).

How the pieces connect: GitHub Actions builds the APK and the web app. The APK goes to
GitHub Actions artifacts (and to a GitHub Release on a tag). The web build is uploaded to Vercel as
finished files, so Vercel never needs Flutter. Both talk directly to Supabase.

## 2. One-time setup

### 2.1 Supabase project

1. Create a project at supabase.com. Note the **Project URL** and the **anon public key**
   (Project Settings, API). Never use the `service_role` key in the app or in the app build secrets.
2. Authentication, Providers: keep **Email** on. Turn on **Google** (create an OAuth client of type
   "Web application" in Google Cloud and set its redirect URI to
   `https://<project-ref>.supabase.co/auth/v1/callback`, then paste the client ID and secret into Supabase).
3. Authentication, URL Configuration:
   - Site URL: your Vercel production URL.
   - Redirect URLs: the Vercel URL, `com.buildai.app://login-callback/`, and `http://localhost:*` for local work.
4. Email: by default new accounts must confirm their email, and Supabase's built-in sender is rate
   limited. Set up your own SMTP in Authentication settings before real users arrive.

### 2.2 Database

Run the **Deploy database** workflow (needs the three Supabase secrets below). It applies every file in
`supabase/migrations/` in order: `20261116000000_foundation.sql` and `20261117000000_business_data.sql`.
Or paste them into the Supabase SQL editor one after the other.

The business data migration enables the `vector` and `pg_trgm` extensions. If it complains, enable them
first in the dashboard (Database, Extensions).

### 2.2a Edge Functions

Run the **Deploy functions** workflow. It deploys `public-api`, `embed-items`, `ai-playground` and `owner-answer` and, if you set the
`EMBEDDING_*` secrets, stores them as function secrets. Without an embedding key everything still works;
search is by name only. See `docs/API.md`.

Optional: run `supabase/optional/embed_cron.sql` once in the SQL editor (after putting in your project URL
and service role key) so pending embeddings are processed every 2 minutes.

### 2.3 Vercel project

1. Create a Vercel project (empty, no Git connection). Framework preset **Other**, no build command.
2. Create an access token (Account Settings, Tokens).
3. Find the **Org ID** and **Project ID** (Project Settings, General).

### 2.4 GitHub secrets (repository, Settings, Secrets and variables, Actions)

| Secret | What it is |
|---|---|
| `SUPABASE_URL` | Project URL |
| `SUPABASE_ANON_KEY` | anon public key |
| `VERCEL_TOKEN` | Vercel access token |
| `VERCEL_ORG_ID` | Vercel org (team) ID |
| `VERCEL_PROJECT_ID` | Vercel project ID |
| `SUPABASE_ACCESS_TOKEN` | Supabase account access token (Deploy database, Deploy functions) |
| `SUPABASE_DB_PASSWORD` | Database password (Deploy database) |
| `SUPABASE_PROJECT_REF` | Project reference, the part before `.supabase.co` (Deploy database, Deploy functions) |
| `EMBEDDING_API_KEY` | Optional. Key of an OpenAI-compatible embedding provider (Deploy functions) |
| `GEMINI_API_KEY` | Phase 2. Gemini key for the AI agent (Deploy functions, AI eval). Also `GEMINI_MODEL`, `GEMINI_THINKING_LEVEL` (optional) |
| `RESEND_API_KEY`, `NOTIFY_FROM_EMAIL`, `APP_URL` | Phase 2, optional. Owner alerts by email (Deploy functions). See `docs/phases/PHASE-2.md` |
| `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `TOKEN_ENCRYPTION_KEY` | Phase 3. Messenger (Deploy functions). `APP_URL` is also needed now. Optional: `META_GRAPH_VERSION`, `META_LOGIN_CONFIG_ID`, `FACEBOOK_REDIRECT_URI`. See `docs/META_SETUP.md` |
| `MEDIA_ENABLED`, `MEDIA_MP4_AUDIO_MIME` | Phase 5, optional. Pictures and voice (Deploy functions). `MEDIA_ENABLED=off` turns them off; `MEDIA_MP4_AUDIO_MIME` (default `audio/m4a`; `audio/mp4`, `audio/aac` or `video/mp4`) only if Gemini refuses Messenger voice clips. See `docs/phases/PHASE-5.md` |
| `META_WA_CONFIG_ID`, `META_WA_COEXISTENCE`, `WHATSAPP_*` | Phase 6. WhatsApp (Deploy functions). `META_WA_CONFIG_ID` is required for "Connect WhatsApp"; the rest are optional numbers (free message limit, buffer, free window hours). See `docs/META_SETUP.md` and `docs/phases/PHASE-6.md` |
| `COURIER_*` | Phase 7. Couriers (Deploy functions). All optional: courier server addresses and polling numbers. Defaults work; check the Pathao and CarryBee addresses first. See `docs/phases/PHASE-7.md`. Needs `TOKEN_ENCRYPTION_KEY` |
| `SMS_GATEWAY_*` | Phase 8 follow-up, optional. The SMS provider for the customer appeal page (Deploy functions): `SMS_GATEWAY_URL`, `SMS_GATEWAY_BODY`, and if needed `SMS_GATEWAY_METHOD`, `SMS_GATEWAY_FORMAT`, `SMS_GATEWAY_HEADERS`, `SMS_GATEWAY_OK_TEXT`. Without them the page says it is not available. See `docs/phases/PHASE-8.md` |
| `ADPLAN_*` | Phase 10, optional. The stronger model and the time limits of the Ad plan job (Deploy functions): `ADPLAN_MODEL` (set this to the strongest Gemini model your key can use), `ADPLAN_THINKING_LEVEL` (default `high`; `ADPLAN_THINKING_BUDGET` for Gemini 2.5), `ADPLAN_MAX_OUTPUT_TOKENS`, `ADPLAN_TIMEOUT_MS`, `ADPLAN_RUN_BUDGET_MS`. Without them the chat model is used with high thinking. See `docs/phases/PHASE-10.md` |
| `BILLING_WEBHOOK_SECRET`, `BILLING_URL` | Phase 11, optional. `BILLING_WEBHOOK_SECRET` (a long random text) lets your phone forward bKash "You have received" messages to the `payment-webhook` function; without it the function answers 503 and you approve every payment by hand. `BILLING_URL` is the billing page address used in emails (default: `APP_URL` plus `/billing.html`). Also add `https://<your-vercel-app>/billing.html` to Supabase Redirect URLs for Google sign-in on that page. See `docs/phases/PHASE-11.md` |
| `ANDROID_UPLOAD_KEYSTORE_BASE64`, `ANDROID_UPLOAD_STORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD` | Phase 11, only for the Play Store release (**Release Android** workflow). Made with `tools/gen_upload_keystore.sh`. See `docs/RELEASE.md` |
| `EMBEDDING_BASE_URL` | Optional. Default `https://api.openai.com/v1` |
| `EMBEDDING_MODEL` | Optional. Default `text-embedding-3-small` |
| `ANDROID_DEBUG_KEYSTORE_BASE64` | Optional, see 2.5 |

If `SUPABASE_URL` or `SUPABASE_ANON_KEY` is missing, the app opens a "Setup required" screen that says so.

### 2.5 Stable Android signing key (recommended)

Without it every CI build is signed with a new key, and Android will not install a new APK over the
previous one (you must uninstall first).

1. Run once (Termux: `pkg install openjdk-17`): `bash tools/gen_debug_keystore.sh`
2. Save the printed base64 text as secret `ANDROID_DEBUG_KEYSTORE_BASE64`.
3. Keep `debug.keystore` private. Never commit it.

Google sign-in uses the browser (OAuth), so it does not depend on this key.

## 3. Build and release

- **CI** runs on every push: emoji check, `flutter analyze`, `flutter test`, and the Edge Function tests (Node 22).
- **Build** (Actions, Run workflow): produces the APK (`ez-sales-ai-apk` artifact) and the web build
  (`ez-sales-ai-web` artifact). Tick "Deploy the web build to Vercel" to publish the web app.
- **Release**: push a tag such as `v0.1.0`. The Build workflow attaches the APK to a GitHub Release
  (easy to download on a phone) and deploys the web app to Vercel.
- Fonts: Inter is committed. Noto Sans Bengali is downloaded by `tools/fetch_fonts.sh` (CI does this).

## 4. Local development (optional)

```
bash tools/fetch_fonts.sh
python3 tools/bootstrap_platforms.py
flutter pub get
flutter run -d chrome \
  --dart-define=SUPABASE_URL=https://xxxx.supabase.co \
  --dart-define=SUPABASE_ANON_KEY=...
```

`tools/dart_defines.sh` prints the same flags from environment variables.

## 5. Design rules (enforced)

- Colours: black, white, grey only (`test/tokens_test.dart` checks the palette).
- No emoji anywhere in source (`tools/check_no_emoji.py` fails CI).
- Motion: fades of 150-200 ms, skipped when the system asks to reduce motion.
- UI language is English. Inter for Latin text, Noto Sans Bengali for Bengali text.
