# Phase 0 - Foundation

Status: code written. Not compiled or tested yet (no Flutter SDK was available). The first GitHub Actions run is the first real check. The SQL has not been run against a database either.

Stack for this project: Flutter, Supabase (Auth, Postgres, Storage), GitHub Actions, Vercel for the web app.

## What was built

- Flutter app for Android and Web from one codebase.
- Black, white and grey theme. Inter (English) and Noto Sans Bengali (Bengali), both bundled.
- Sign in with Google or email and password, and sign-up (with email confirmation).
- Router that sends signed-out users to login and signed-in users to Home.
- Phone layout: bottom navigation. Wide layout: sidebar on the right.
- Empty screens for Home, Inbox, Orders, Inventory and the More list. Settings works (account, sign out).
- Supabase migration: `profiles`, `plans`, `shops`, `owns_shop()`, storage buckets `item-images` and `invoices`, all with Row Level Security.
- GitHub Actions: analyze and test, build the APK and the web app, deploy the web app to Vercel, attach the APK to a release, deploy the database migration.
- Emoji check that fails the build if an emoji appears in source.

## How the build works without committed platform folders

`android/` and `web/` are created in CI by `tools/bootstrap_platforms.py`, which runs `flutter create`
and then patches the app name, adds the INTERNET permission, sets minSdk to 24, adds the sign-in deep link
(`com.buildai.app://login-callback/`), and copies the icons.
Supabase settings come from GitHub secrets as `--dart-define` values.
The web build is made on GitHub and uploaded to Vercel as finished files (Vercel never runs Flutter).

## How to run it

See `README.md`, sections 2 and 3.

## Security model

- The app only holds the anon key. What a user can do is decided by Row Level Security.
- Users read and edit only their own profile and shop. `plan_id` and `ai_state` on a shop are not writable from the app.
- Server-only data (fraud, courier credentials) will be tables with RLS and no policy, reachable only with the `service_role` key on the server.

## Not verified

- `flutter analyze` and `flutter test` (never run).
- The SQL migration (never run).
- Google sign-in and email confirmation on a real Android phone and in a browser.
- The font download URLs in `tools/fetch_fonts.sh` (several mirrors are tried; the script fails loudly if none works).
- The Vercel deploy steps.

## Left for later

- Forgot password (needs a set-new-password screen).
- Automated tests for the RLS policies (Phase 1).
- Play Store signing (Phase 11).

## Exit check from the plan

"Log in and see an empty dashboard on both platforms." Open after the first successful build and a manual login test.
