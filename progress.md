# EZ Sales AI - Progress

Last updated: 23 Dec 2026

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

## Strengthening plan, Phase S0: production audit and baseline (18 Dec 2026)

Plan: `docs/BUILD_AI_SYSTEM_STRENGTHENING_PLAN.md` (Release 0). The plan is written for Firebase; this project runs on Supabase, so every item is applied to the Supabase equivalent (table in `docs/system-audit/CURRENT_STATE.md`). The numbers S0 to S6 below are the plan's Release 0 to 6, not the build phases 0 to 11 above.

| Phase | Subject | Status |
|---|---|---|
| S0 | Audit and baseline | **Done in code and sandbox; the production half is waiting for you** |
| S1 | Critical data and security fixes (with the 18 fixable risks from the register) | **Done in code and sandbox; your part is a short list below** |
| S2 | Order, stock and billing integrity | **Done in code and sandbox (R-18, R-15); the Dart was not compiled; a short list below is yours** |
| S3 | AI accuracy and channel reliability | **Done in code and sandbox; not run against Gemini, Meta or Supabase; a short list below is yours** |
| S4 | Courier and multimodal hardening | **Done in code and sandbox; no courier or Meta media was run for real; a short list below is yours** |
| S5 | Performance and cost | **Done in code and sandbox for the database and the Edge Functions; the Dart was parsed, not compiled; the cache saving and the model routing are not verified (no Gemini here); a short list below is yours** |
| S6 | Operational readiness and UX | **Done in code and sandbox; the Dart was not compiled; no screen was run; see "Release 6" at the end** |

### Done (S0)
- [x] Read the code, no product code changed. New: `docs/system-audit/` (`CURRENT_STATE.md`, `RISK_REGISTER.md`, `BASELINE_METRICS.md`, `DATA_FLOW_MAP.md`), the plan copied to `docs/`, and `tools/audit/` (database tests, finding reproductions, baseline SQL).
- [x] All 707 TypeScript tests, `tsc --strict` and the 7 `tools/check_*.py` pass. `deno check` of the 24 entry points: 1 type error (`embed-items/index.ts:89`, TS2352).
- [x] **All 15 migrations apply cleanly to a real PostgreSQL 16 with pgvector** (first time the SQL has run anywhere). `tools/audit/db/run.sh`: 59 checks, 58 pass, 1 known finding. No cross-shop read or write (25 shop-owned tables, storage, owner functions), no anonymous access, stock and bKash approval apply once on replay, courier booking claims once, two sessions racing for the same order or the last daily reply are safe.
- [x] Dart: 163 files parse (`dart format`). `flutter analyze` and `flutter test` could not run here.
- [x] 20 risks recorded. Six are reproduced by `tools/audit/findings.test.ts` (marked `todo`, so the run stays green; **all six are fixed since 19 Dec and the file is gone, see S1**): R-01 and R-02 (the guard accepts a price the customer typed or an old price from the chat), R-03 (pause or owner takeover while the AI is writing does not stop the send), R-04 (a send that fails is never retried), R-05 (a retried turn stores the customer message twice), R-06 (a repeated manual order makes two orders).

### Left for you (S0)
- [ ] Run `tools/audit/baseline_metrics.sql` in the Supabase SQL editor and send the result table (CSV). Run the cron query at the bottom of that file separately. **Check the project's plan and backups (R-08)**: Supabase makes daily backups only on Pro and above, and Storage files are not in them.
- [ ] Run **CI** on GitHub (the Dart changes since 9 Dec were never compiled) and send the log if anything fails (R-17). Re-run **Deploy functions**.
- [ ] Tell me which of `supabase/optional/*_cron.sql` you have run (R-10).

## Strengthening plan, risk fixes and Phase S1 (19 Dec 2026)

Asked for: fix the risks in `docs/system-audit/RISK_REGISTER.md` first, then Phase 1. Almost every Phase 1 item is itself a risk from the register (R-08, R-09, R-10, R-13, R-16, R-17), so the two were done together, risks in priority order. The tenant isolation, private data and replay tests of Phase 1 were already green in S0 and still are.

Verified here: **757 TypeScript tests**, `tsc --strict`, **`deno check` on all 25 Edge Functions (0 errors)**, 9 `tools/check_*.py`, and **85 database checks on a real PostgreSQL 16 with pgvector (all 17 migrations apply; 0 known findings)**. Workflow YAML parses. Not verified: the Dart changes (no Flutter SDK here), the GitHub workflows (not run on GitHub), anything against Supabase, Meta, Gemini or a courier.

### Done
- [x] **R-01, R-02** The guard accepts a price only from this turn's tool results, the order draft, the delivery charge and the owner's answer, never from what the customer typed or an old reply (`guard.ts`, `text.ts`). Sizes, quantities, phones and address numbers keep the old rule. Known side effect: if the AI repeats the customer's number to refuse it ("900 is not possible"), the guard asks it to rephrase once. 3 eval cases added (174 total).
- [x] **R-03** The pipeline asks again, after the reply is written and before it is saved or counted, whether the AI is still active, the chat is not blocked or taken over, and the channel is not paused or off schedule; the worker looks once more right before the send. A blocked reply leaves no usage behind.
- [x] **R-04** A reply Meta refuses for a passing reason (rate limit, outage) is kept and sent again by the sweep with growing waits (5 tries, dropped after 60 minutes, or when anything newer is in the chat, or when the owner paused). No new AI call, no new usage. Lasting failures mark the reply `delivery: failed`. Failed events are kept 30 days instead of 48 hours (R-11).
- [x] **R-05** A retried turn finds its first customer message (`messages.external_key`); an AI order carries an idempotency key, so the same confirming message never makes a second order and the owner is not told twice.
- [x] **R-06** `create_manual_order` has a new form with a request key; the old form is no longer callable from the app. The app keeps one key per press and changes it only after the server said no. DB test: same key twice gives one order and one stock movement.
- [x] **R-07** Time limits: model 40 s, embeddings 8 s, email 10 s, Meta 10 s, content 90 s; a whole AI turn has a 90 s budget under the 120 s conversation lock; retry waits have jitter. A turn over budget ends as an error and is retried without saving anything twice.
- [x] **R-12** One chat gets at most 20 AI replies an hour and 80 a day (settings); the owner still sees the customer's message.
- [x] **R-13** Public API: 120 requests a minute per key, 300 per address, 1 MB body limit, 429 with Retry-After.
- [x] **R-14** The payment webhook secret in the URL is off unless `BILLING_ALLOW_URL_SECRET` is set; header and Bearer always work.
- [x] **R-19** Every order event records who made it (`owner`, `ai`, `courier`, `system`) through a trigger; older rows stay empty.
- [x] **R-10, R-11, R-15** `ops_health()` lists what is wrong (messages waiting, failed events, undelivered replies, AI errors, stuck courier bookings, negative stock, payments without plan or credits, cron jobs that stopped); the `ops-health` function serves it to `.github/workflows/watchdog.yml`, which fails (so GitHub emails you) every 15 minutes it finds a problem. `supabase/optional/all_cron.sql` replaces the six cron files (tested twice on stub objects: 8 jobs, no duplicates).
- [x] **R-08** `tools/backup/backup.sh` and `restore_drill.sh`, runbook `docs/runbooks/backup-restore.md`. Run here on the test database: dump, encrypt, decrypt, restore, row counts match.
- [x] **R-09, R-17** `checks.yml` (TypeScript tests, `tsc`, `deno check` on every function, SQL checks, secret scan, log check, and the database test on PostgreSQL with pgvector) is called by CI and by both deploy workflows (`needs: checks`). `production` and `staging` environments; manual runs choose the target. `embed-items` type error fixed.
- [x] **R-16 (partly)** Fraud rows record `hash_version`; `fraud_hash(value, version)` exists. See "Still open".
- [x] **R-20 (partly)** `supabase-js` pinned to 2.120.1 in 25 files, Supabase CLI pinned to 3.7.0. CI uploads the resolved `pubspec.lock`.
- [x] **Phase 1 extras** `tools/check_no_secrets.py` (keys, private keys, committed `.env`), `tools/check_log_privacy.py` plus `_shared/log.ts` `safeError`: every logged error is masked (phones, e-mails, tokens) and shortened; the check fails the build if a log call passes an unmasked error or a name like token, phone, address.
- [x] Moved the six reproduced findings into permanent tests (`channels/reliability.test.ts`, `pipeline.test.ts`, `replay.sql`) and deleted `tools/audit/findings.test.ts`. TypeScript tests went from 707 to 757, database checks from 59 to 85.
- [x] Mistake caught on the way: I briefly overwrote `_shared/http.ts` (it already existed). Restored from your zip; my helpers live in `_shared/timeouts.ts`. Nothing else in the repository was lost.

### Left for you (S1)
- [ ] **Run CI on GitHub** (push this ZIP) and send me the log if anything is red. This is the first time the workflows, `deno check` in CI and the Dart changes (`request_key.dart`, the order screen) run on a real runner.
- [ ] GitHub, Settings, Environments, **production**: tick Required reviewers. Optionally create **staging** with a second Supabase project (`docs/RELEASE.md`, section 6).
- [ ] Add the repository secret **`OPS_HEALTH_TOKEN`** (`openssl rand -hex 32`), re-run Deploy functions, turn on GitHub failed-workflow emails. Without it the watchdog only warns.
- [ ] Run **`supabase/optional/all_cron.sql`** once (fill in project URL and service key). If you already ran the older cron files this is safe: same job names.
- [ ] **Backup:** check your Supabase plan (Database, Backups). Run `tools/backup/backup.sh` against the real project, then `restore_drill.sh` on a throwaway PostgreSQL, and tell me the numbers.
- [ ] Commit `pubspec.lock` (download it from the CI run, artifact `pubspec.lock`).
- [ ] Apply the two new migrations by pushing (`20261218000000_idempotency.sql`, `20261218010000_ops_and_limits.sql`), then Deploy functions.

### Still open (not done on purpose)
- ~~R-18~~ Done in S2 (below), with the rule recommended here. Tell me if you want the opposite rule.
- **R-15 rest:** only what a refund does to used and unused credit (a Terms decision, yours). The per-event ledger is done in S2.
- **R-16 rest:** looking up with two keys at once. Do not rotate the fraud key until this is built (`docs/runbooks/fraud-hash-rotation.md`).
- Dart is still uncompiled here; `flutter analyze` and `flutter test` have never run on these files.

## Strengthening plan, Phase S2: order, stock and billing integrity (19 Dec 2026)

Plan: Release 2 (workstreams D and F). One new migration: `supabase/migrations/20261219000000_order_stock_credit_integrity.sql`. The old function bodies are copied from the migrations that made them; only the marked parts are new.

Verified here: **760 TypeScript tests** (757 before), `tsc --strict`, **`deno check` on all 25 Edge Functions (0 errors)**, 9 `tools/check_*.py`, and **121 database checks on a real PostgreSQL 16 with pgvector (all 18 migrations apply; 0 known findings, 0 failures)**, 36 of them new in `tools/audit/db/integrity.sql`. **Not verified:** the Dart (`order.dart`, `order_detail_screen.dart`, `test/order_models_test.dart`) was written without a compiler; `flutter analyze` and `flutter test` have not run on it.

### Done
- [x] **R-18, a cancel while the parcel is out is a request.** When an order is `in_transit` and "cancel" is pressed (or the courier says "cancelled"), the order stays `in_transit` with `orders.cancel_requested_at` set and its stock stays taken. When the parcel is back and the order is marked `returned` (by hand or by the courier), the stock goes back, once. A parcel that is delivered anyway clears the request. A second press is refused, and the courier repeating itself writes one history line, not three. The status flow itself did not change. Cancel before pickup (`booked`, `confirmed`) behaves as before: stock back at once, once.
- [x] **Order status flow, checked in full.** A test walks all 64 status pairs and proves exactly the 15 documented moves are allowed and nothing else (`cancelled` and `returned` are final, nothing goes backwards).
- [x] **Stock returns once, proved:** cancel after confirm, return after cancel (refused), return twice (refused), and the courier sending "cancelled" or "returned" three times in a row each change stock once.
- [x] **App.** The button on an order in transit says "Request cancel", the dialog says the order stays in transit and the stock stays out, the notice after pressing it says "Cancel requested" instead of "Order is now cancelled", a banner shows while a request waits, and the button is hidden once a request exists (`order.dart`, `order_detail_screen.dart`).
- [x] **Owner email.** A courier cancel on a parcel that is out used to say "stock is back in your inventory", which was false. It now says the parcel is not back yet and what to do (`notify.ts`, `cancel_requested` in `couriers/service.ts`, `runtime.ts`). `applyStatus` can answer `held` besides `moved` and `skipped`.
- [x] **R-15, credit ledger.** Every reply paid from an extra pack writes one row in `credit_events` in the same transaction as the counter (`ai_consume_reply`). Replies paid before this migration are carried by one `opening` row per shop. `credit_balance(shop)` = `credits.delta` + `credit_events.delta`. `credit_ledger_mismatches()` lists shops whose ledger differs from the usage counter or whose balance is below zero; `ops_health()` reports that as **critical** (`credit_ledger_mismatch`). Owners can read their own ledger; nobody but the server can write it.
- [x] **ops_health** also warns (`cancel_waiting_parcel`) when a cancel request has waited 14 days for its parcel. No customer data in it.
- [x] Runbook: `docs/runbooks/stock-and-credit.md` (both alerts, step by step). Register updated (R-15, R-18).

### Left for you (S2)
- [ ] Push this ZIP so **CI** runs the Dart (`flutter analyze`, `flutter test`) and send me the log if anything is red. This is the main thing I could not check.
- [ ] Apply the new migration by pushing, then **Deploy functions** (the courier and notify code changed).
- [ ] **R-18 rule:** I used the rule I recommended, taking your "go ahead" as approval. Tell me if you want stock back at once instead.
- [ ] **Refund policy** (Terms): what happens to used and unused credit when a payment is refunded. Nothing was built for it.
- [ ] Parcel lost: there is no state for it. For now the runbook says not to put the stock back into sellable stock (`docs/runbooks/stock-and-credit.md`). Say if you want a state for it.

### Not looked at in S2 (said plainly)
- Plan items D1 (structured `needs_review` reason codes), D2 (CSV/API sync against a manual stock edit), D3 (review screen) and D4 (invoice accuracy) were **not reviewed** in this phase. I did not read that code, so I make no claim about it.
- The `opening` backfill ran on an empty database in the test, so it has never run on real data. It is one insert, but check `select * from public.credit_ledger_mismatches();` once after applying the migration: it should return no rows.

### Next
S3 is below. Next is S4 (courier and multimodal hardening). Needs your go-ahead.

## Strengthening plan, Phase S3: AI accuracy and channel reliability (20 Dec 2026)

Plan: Release 3 (workstreams B and C). Two new migrations: `20261220000000_event_retry_dead_letter.sql` and `20261220010000_ai_search_freshness.sql` (the old function bodies are copied; only the marked parts are new). Much of B and C was already done in S1 (R-01 to R-05, R-07, R-12), so I first read what was there and worked only on the gaps.

Verified here: **821 TypeScript tests** (760 at the start of S3), `tsc --strict`, **`deno check` on all 25 Edge Functions (0 errors)**, 9 `tools/check_*.py`, and **142 database checks on a real PostgreSQL 16 with pgvector (all 20 migrations apply; 0 failures)**, 21 of them new in `tools/audit/db/reliability.sql`. **Not verified:** anything against Gemini, Meta or a real Supabase; the Dart was not touched (no Flutter SDK here).

### Done
- [x] **R-21 Dead letters.** A customer message that used all its tries stayed `processing` for ever: the sweep skipped it and nothing closed it, so the customer was never answered and nobody was told. Now such a message becomes `failed` (`last_error` starts with `gave_up:`) and the owner gets an owner question with the customer's words (app list and the usual email, at most 3 open per chat). Messages the shop or chat no longer exists for are closed at once, without retries.
- [x] **R-22 Retry.** Before: 3 tries in about 3 minutes, so a short model outage lost messages. Now 6 tries with waits of 30 s, 1, 2, 4, 8 min (max 10, up to 20 % jitter), and a message older than 60 minutes is no longer answered (owner told instead). All numbers are function secrets (`CHANNEL_MAX_ATTEMPTS`, `CHANNEL_RETRY_BASE_SECONDS`, `CHANNEL_RETRY_MAX_SECONDS`, `CHANNEL_EVENT_EXPIRE_MINUTES`). The sweep reports `deadLetters` in its answer. Runbook: `docs/runbooks/queue-and-dead-letters.md`.
- [x] **C1, C2 proved by tests.** The same webhook delivered twice, or again after it was answered, makes one reply. Messages delivered in the wrong order reach the model in the order written. Two chats never mix. Both webhooks now log (counts only) a body that is not JSON and the number of ignored entries.
- [x] **R-23 Guard numbers.** The digits of an id or a timestamp in a tool result used to count as "allowed numbers" (a UUID such as `7b1e5042-...` could let the price 5042 through). Keys `id`, `item_id`, `variant_id`, `updated_at`, `checked_at`, `created_at` are skipped.
- [x] **R-24 Guard promises.** The reply is blocked (the model gets one chance to fix it, then the usual hold message) when it: promises free delivery, a guarantee, a warranty, a refund, a return or an exchange, or an offer that this turn's shop data does not say (a saved answer, an item description, the owner's answer; free delivery is also fine when the delivery charge is 0); names a delivery day ("tomorrow") or a delivery time ("3 days", "2 hours") that the shop data does not say; shows an order summary without the total the server worked out; or says the order is received when no order exists. A sentence that refuses or hands over to the owner ("I will ask whether there is a guarantee") is not a promise. Words such as "নেই" and "if" are deliberately not treated as refusals, because promises use them too.
- [x] **R-24 Order placed, reply blocked.** If the order was saved but the reply stays wrong, the customer now gets a fixed true message ("we have your order details, the owner will check") instead of "your question was passed to the owner".
- [x] **B1, B2 Tools.** Item search results carry `updated_at` and `checked_at`; a stock number nobody touched for 45 days (`AI_STALE_STOCK_DAYS`, 0 turns it off) is marked `stock_may_be_outdated`; an item with several variants is marked `choose_variant`. The three read tools stop after 15 s (`AI_TOOL_TIMEOUT_MS`) and say `error_kind: timeout` or `failed` so the model cannot read it as "nothing found". A quantity such as 2.5 is refused instead of cut to 2. Known limit: `updated_at` also changes when the embedding is refreshed, so it means "last touched", not strictly "stock last counted".
- [x] **R-25 Learned answers.** An answer the owner chooses to remember never replaces an earlier answer to the same question. A different answer is saved **not approved** (the AI ignores it) and the owner decides in the existing Knowledge screen. The API answers `needsReview: true`; the app does not show a notice for it yet.
- [x] **B7 Eval.** 22 new cases (196 in all): delivery times, return and warranty answers, things not in the data, variants, order totals, repeated confirmations, and injections that try to set a total, ignore stock or promise free delivery. The gate now needs four zeros: cost leaks, wrong price or stock, **duplicate orders**, **order total errors**.
- [x] **R-26 Meta rules.** I compared the WhatsApp numbers with Meta's own pricing page (19 Dec 2026): 1,000 free service messages per number and month matches. Meta allows the free entry window up to 7 days; we keep 72 hours (safe side). Meta counts the month in the messaging account's time zone, we count a UTC month; the buffer of 100 absorbs the difference. `META_POLICY` records version and date; `ops-health` shows it and says when a quarterly review is due (information only, it never turns the watchdog red). Runbook: `docs/runbooks/meta-policy-review.md`.

### Left for you (S3)
- [ ] **Run the eval against Gemini:** `tools/ai_eval.ts` with your key (196 cases). The new guard rules were tested with scripted models only. Real chats may hit the hold message more often; send me the report and I will tune the word lists. The gate must show four zeros.
- [ ] Apply the two new migrations by pushing, then **Deploy functions**. After applying, `select * from public.channel_dead_letter(6, 60);` on the real project closes any messages that are already stuck and reports them once; run it by hand the first time and read the result.
- [ ] **Meta's AI Providers terms** (since 15 Jan 2026): ask Meta or a lawyer whether a shop-owned sales assistant falls under them. I am not giving a legal reading (`docs/runbooks/meta-policy-review.md`).
- [ ] Push this ZIP so CI runs once more (it still has the Dart from S1 and S2 to compile).

### Not done in S3 (said plainly)
- **Dead letter replay** (plan: "may"): not built, on purpose. The owner is told about every dead letter; replaying old customer messages could answer a situation that has changed. Say if you want it.
- **Schedule time zone:** the off-hours schedule always uses `Asia/Dhaka` and does not read `shops.timezone`. Fine while every shop is in Bangladesh.
- **Trace ID per tool call** (B2): left for S6 (logging). **Voice and image confidence** (B4): belongs to S4.
- **Not looked at:** B6 "last_reviewed_at" and expiry flags on learned answers; the Knowledge screen was not changed.

## Strengthening plan, Phase S4: courier and multimodal hardening (21 Dec 2026)

Plan: Release 4 (workstream E, and M6 from B4 and G3). One new migration: `20261221000000_courier_hardening.sql` (only `courier_record_status` is a copied function body; one marked line is new). I read the courier and media code first and worked only on real gaps; the audit result is in `docs/system-audit/RISK_REGISTER.md` (R-27 to R-33). No Dart file was changed.

Verified here: **933 TypeScript tests** (821 at the start of S4; 112 new), `tsc --strict`, **`deno check` on all 25 Edge Functions (0 errors)**, all `tools/check_*.py`, and **199 database checks on a real PostgreSQL 16 with pgvector (all 21 migrations apply; 0 failures)**, 57 of them new in `tools/audit/db/courier.sql`. I also broke each new protection on purpose (5xx not unknown, no refresh gate, no COD check, no settling of an open attempt, unguarded token save, voice guard off, no length check, quality ignored) and confirmed a test fails each time. **Not verified: any real courier API, Messenger or WhatsApp media, Gemini, or Flutter.** The couriers' answers in the tests are written from the SDK and plugin documents of Phase 7, not from the couriers' own pages.

### Done
- [x] **R-27 A booking that got no answer is never repeated blindly.** Every booking attempt is written down before the courier is called (`courier_booking_attempts`: started, succeeded, failed, unknown; only the courier, our reference, the COD and weight sent, the error kind, the HTTP code and a short note of ours; never an answer body or a login). A server error `500`, `502` or `504` to a booking now counts as "a parcel may exist", like a timeout (`503` and `429` are a clear no). Before, they freed the order at once. After the 5-minute lock, a booking is no longer allowed to go through blind: **Steadfast** is asked for our reference (`status_by_invoice`): a parcel found is saved on the order with the numbers of the first try and nothing is booked again; a clear JSON "no such parcel" frees the order. **The other four couriers** have no documented look-up, so the owner checks the courier panel and presses **Book twice** (the first press explains, a second press 10 seconds to 15 minutes later books). No Dart change was needed. A booking now reuses the same reference (`BAI-12`). See `docs/runbooks/courier-booking.md`.
- [x] **R-28 COD.** The cash to collect must be a whole number from 0 to the order total the server holds (it was 0 to 10 million). Lower is allowed (advance paid), higher is refused before anything is sent.
- [x] **R-29 Pathao login.** One request at a time renews the token of an account (a 30-second lease in the database); the others wait up to 4 seconds and use the new token. A renewed token is saved only if the stored login is still the one the request used and nobody saved in between, so a request that was running while the owner entered a new password, or while the account was disconnected, no longer writes the old login back. A failure to save a token no longer fails the call.
- [x] **R-30 Check backoff.** A parcel whose check keeps failing is checked after 30, 60, 120, 240 and at most 360 minutes (`COURIER_POLL_MINUTES` is the base); one good answer resets it. `orders.courier_sync_failures`.
- [x] **R-31 Smaller courier fixes.** A Paperfly answer with an error code is a failed check, not the status "Booked". Paperfly tracking (a POST that only reads) and the Pathao login no longer count as "a parcel may exist" when they get no answer: a lost Pathao login answer used to hold the order for 5 minutes for nothing.
- [x] **The five-courier test matrix** (`couriers/conformance.test.ts`, 59 tests): for each of Steadfast, Pathao, RedX, Paperfly and CarryBee: a good booking, a refused login on a booking and on a read, no answer, each of `500/502/504/503/429`, a refused parcel (`422`), an answer without a parcel id, a retried read, no login part in any message, and a table of every documented status word (the table is in the runbook).
- [x] **Test workflow for your own accounts:** `tools/courier_check.ts` (login and stores, look-up by reference, status, one test parcel, cancel). It never prints a login, and `--book` on a courier without a test server needs `--yes`.
- [x] **R-32 Voice and picture files are looked at before a model is paid for** (`media/inspect.ts`): picture size (JPEG, PNG, WebP) and voice length (MP4/M4A, Ogg, WAV, FLAC) come from the file header. A picture under 64 pixels is "too small to see", a cut-off or damaged file "could not be opened", a voice message over 120 seconds "too long" (the customer is asked for a shorter one), one under half a second "could not be understood". None makes a model call. An audio type whose length cannot be read (MP3, WebM, AMR, bare AAC) is opened only up to 600 000 bytes. Settings: `MEDIA_MAX_AUDIO_SECONDS`, `MEDIA_MIN_IMAGE_SIDE`, `MEDIA_MAX_UNKNOWN_LENGTH_AUDIO_BYTES` (optional).
- [x] **R-32 A voice message cannot confirm an order by itself.** If a voice message in the turn was only partly clear or has numbers, `submit_order` with `customer_confirmed=true` is refused by the code; the customer must type the confirmation. A clear voice "ji confirm" without numbers still works. The hints to the AI now name product, variant, quantity, name, phone and address.
- [x] **R-33 Pictures.** The first model look also says whether the product can be made out and how many different products are shown. A blurry or cut-off photo is not matched by guessing and the owner is not asked: the customer is asked for a clearer photo. A photo of two or more different products is not matched to one: the customer is asked which one.
- [x] Temporary files: checked, nothing to fix. Files live in memory for one turn; download links and message text of an event are cleared when it ends or is given up.

### Left for you (S4)
- [ ] **Try a courier for real** with `tools/courier_check.ts` (see the last part of `docs/runbooks/courier-booking.md`). The two answers I most need: (1) does Steadfast `--lookup` say FOUND for a parcel you booked and "no such parcel" for a made-up reference (the whole Steadfast repair of an unknown booking depends on it), and (2) what does each courier do when it gets the same reference twice (rejects it, or makes a second parcel). With (2) I can add the same kind of check for the other four.
- [ ] Apply the new migration by pushing, then **Deploy functions**.
- [ ] Try a real Messenger or WhatsApp **photo and voice message** (a short one, a long one over 2 minutes, a blurry photo). The MP4 audio type for Gemini (`MEDIA_MP4_AUDIO_MIME`) is still untried.
- [ ] Push this ZIP so CI runs once more (it still has the Dart from S1 and S2 to compile).

### Not done in S4 (said plainly)
- **No automatic look-up for Pathao, RedX, Paperfly or CarryBee.** I found no documented call that finds a parcel by our reference for them, so the owner decides (two presses of Book). Paperfly tracks by reference, but its answer for an unknown reference is not documented, so I did not guess.
- **No button to link a parcel found in a courier panel to the order.** The owner can cancel it in the panel and book again, or mark the order by hand. A button would be a new feature, so I left it.
- **A rare race remains:** if the owner enters a new login while an older request with the old login is running and failing, that old request can show the account as "needs reconnect". Connecting again fixes it.
- **Courier webhooks:** the couriers are only polled, as before; there is nothing to verify or deduplicate.
- **Not touched:** image size limits beyond the small-picture rule, HEIC and GIF files (trusted only for their type), the Gemini model's audio quality.

## Strengthening plan, Phase S5: performance and cost (22 Dec 2026)

Plan: Release 5 (workstream H, and the pagination part of A4). One new migration: `20261222000000_release5_performance.sql` (only `analytics_daily` is a copied function body; the changed condition is marked). I measured first, on a large made-up dataset, and changed only what the numbers pointed at. Before and after, same data: `docs/system-audit/BASELINE_METRICS.md` section 5; repeat with `tools/perf/run.sh`.

Verified here: **953 TypeScript tests** (933 at the start of S5; 20 new), `tsc --strict` with the CI settings (it found a typing error in one of my tests that `node --test` did not; fixed), **`deno check` on all 25 Edge Functions (0 errors)**, all 9 `tools/check_*.py`, and **241 database checks on a real PostgreSQL 16 with pgvector (all 22 migrations apply; 0 failures)**, 42 of them new in `tools/audit/db/release5.sql`. I broke the new protections on purpose and confirmed a test fails each time: an open orders policy (6 failures), an analytics range that drops the first instant of a day, one cut in UTC, one a day short, a budget count that forgets the new log; in TypeScript the clock back at the start of the prompt, cached tokens not added up, the summary asked without the shop, and an error escaping from the counter. One change did not fail any test: an analytics range end that is inclusive instead of exclusive. It cannot change the answer (the extra day is thrown away by the join), so it is not a gap. The Dart: **9 new tests for the paging helper pass** (`test/paged_fetch_test.dart`, pure Dart, run here with a stand-in for `flutter_test` because pub.dev is unreachable) and all Dart files parse. **Not verified: Flutter (`flutter analyze` and `flutter test` did not run; the three repository files that changed call the Supabase client in a way I could not compile), Gemini (so the cache saving), a real Supabase project.**

### Done
- [x] **R-34 The slowest thing in the app was the ownership check, not the data.** The seven owner read policies (`items`, `conversations`, `messages`, `orders`, `owner_questions`, `customers`, `order_events`) called `owns_shop()` for every row, and Postgres cannot fold a security definer function into the query. `my_shop_ids()` reads the user's shop once per query. Same rule, same result; write policies and all other tables untouched. A busy shop (20,000 orders): order status count 134 ms to 5 ms, customer list 196 ms to 25 ms, inbox 27 ms to 2 ms. 16 owners opening the app at once: each waited 4.6 s, now 146 ms.
- [x] **R-35 `analytics_daily` asks for a time range instead of comparing the Dhaka date of each order**, so the index on `created_at` is used: the 7-day chart on Home 137 ms to 0.5 ms. Dhaka has no daylight saving, so the days are exactly the same; tests check the first and last instant of a day, a one-day range, test orders and the old formula day by day.
- [x] **R-36 Lists were cut at 1000 rows without a word** (the API returns at most 1000; I checked the Supabase documentation). The CSV export of a catalogue over 1000 items stopped at 1000, and the costs were read with no order, so some items could get a blank or wrong `cost_price` in the file. The customer list asked for 2000 and got 1000. New `lib/core/utils/paged_fetch.dart` reads page by page with a total order (the id after the date or name); used by the customer list and both reads of the export.
- [x] **R-39 Chat and inbox.** A chat loaded its oldest messages with no limit (a long chat showed the first 1000 and missed the newest); it now loads the newest 500, oldest first. The owner questions list loaded every question the shop ever had; it now loads the newest 500 (open ones are recent).
- [x] **R-38 Every model call is counted** (`ai/metering.ts`, table `ai_token_log`): the rolling summary, content drafts (including ones the guard throws away), ad plans and the daily sample chips. The monthly budget email (`ai_tokens_since`) used to count chat replies only; it now adds both. A failed or timed-out call returns no usage and is not counted (the invoice is the last word). Counting never breaks the feature: a failed insert is ignored.
- [x] **Reports for you** (server only): `ai_usage(since, shop)` by shop, feature and channel; per chat from `ai_runs` (queries in `docs/runbooks/ai-cost.md`); `ai_usage_spikes` and a new warning `ai_usage_spike` in `ops-health` when a shop used at least 500,000 tokens in 24 hours and at least 5 times its own average day of the 7 days before. Shown as a short shop reference and numbers only.
- [x] **R-37 The admin AI health panel** counted at most the first 1000 runs (unordered); it now counts in the database (`ai_run_summary`).
- [x] **R-40 `ai_runs` index and retention.** `ai_runs` had no index for a time range without a shop (the budget check and the admin panel scanned all of it): admin query 132 ms to 2 ms on 600,000 runs. The table grows forever; `all_cron.sql` has a new optional job `ai-delete-old-runs` (180 days) for `ai_runs` and `ai_token_log`. Neither holds customer text.
- [x] **R-41 The clock moved to the end of the system prompt** (it was in the first line and changed every minute; Gemini serves the start of a request from its cache when it is the same as an earlier one, and the documentation says to put what changes at the end). The summary of the earlier chat now sits before the clock, so the rules and shop facts are the same on every turn. No rule changed (a test lists the critical ones). New: `ai_runs.cached_tokens` and `ai_runs_daily.cached_input_percent`, so the effect can be seen after deploy instead of assumed.
- [x] **Load test of the database** (`tools/perf/`): the hot reply counter (one shop, 64 clients) does about 1,570 a second with the lock that stops two replies taking the last slot, far above any real shop, so no sharded counter is needed. The dashboard load is in the table above.
- [x] Checked, nothing to change: product images are shown only on the item form (one signed link, no list with images), so there is nothing to thumbnail or cache; the indexes for orders, messages, items and customers fit their queries; the webhook already only validates, saves and answers.

### Left for you (S5)
- [ ] **Push so the migration is applied first, then Deploy functions.** The new code writes `ai_runs.cached_tokens` and `ai_token_log`; functions that run before the migration fail to log a run.
- [ ] **Run `supabase/optional/all_cron.sql` once more** if you want the 180-day clean-up (it re-creates every job under the same name; nine rows expected at the end).
- [ ] **Run `tools/ai_eval.ts` against Gemini** (the prompt order changed) and, after a day of traffic, look at `select * from public.ai_runs_daily order by day desc limit 14;`. If `cached_input_percent` stays 0, the cache is not used and there is no saving; nothing is lost. The cache needs at least 4,096 input tokens for `gemini-3.5-flash`; I did not measure how long our prompt and tool list are.
- [ ] **Check Settings, API, "Max rows" in your Supabase project.** The paging assumes 1000 (the default). If you set it lower, a list stops early; if higher, nothing changes.
- [ ] Push this ZIP so CI runs once more: **the Dart of S1, S2 and now S5 was never compiled** (R-17).
- [ ] Still waiting from S0: the result of `tools/audit/baseline_metrics.sql` on your project (the real latency, error and cost numbers; mine are from a sandbox database).

### Not done in S5 (said plainly)
- **No cheaper model for customer replies.** It needs an eval on the real model to show the answers are as good; that cannot run here. `ai_usage` now shows which feature costs what, which is the data to decide with. A cheaper model for the summary and the chips would save almost nothing (they are a small part of the cost) and a model that does not accept the thinking setting would stop the summary without a message, so I did not add it.
- **The rolling summary still runs inside the reply** (an extra model call about every fifth turn of a long chat). Running it alongside would leave the summary one step behind, so I left it.
- **Flutter profiling, Edge Function cold starts and region, Gemini latency, web bundle and font size: not measured.** None of them can be measured in this sandbox. `watchOrders` still fetches every column of 300 orders (a Supabase stream cannot choose columns); no Riverpod rebuilds were changed without a measurement.
- **The load test is the database only** (pgbench). A webhook spike through the Edge Functions, a large import, a month-end billing run and Gemini's quota need a staging project.
- **No cost screen in the app.** The reports are SQL and the watchdog; a screen would be a new feature.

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

## Release 6 - Operational readiness (22 Dec 2026)

- New migration `20261223000000_release6_alerts.sql` (`ops_health_extra`): channel needs reconnect, courier tracking failing. `ops-health` reads it.
- New runbooks: meta-outage, ai-wrong-answer, security-incident, bad-deploy (with smoke test).
- Courier screens: clearer error messages.
- Tests: 953 TypeScript tests pass; `ops-health` type check passes; the new SQL function ran against stub tables only. Dart not compiled.
- Still open: ops view in Admin (I3), alerts for webhook signature failures, permission denials and failed backups, accessibility and other UX checks (K), incident and rollback rehearsal.
- To deploy: Deploy database, then Deploy functions.

## Release 6, the rest (23 Dec 2026)

One new migration: `20261224000000_release6_ops_view.sql` (additive; `ops_health_extra` is replaced and keeps its two checks).

### Done
- [x] **Admin, System health (I3):** the problems the watchdog sees, plus counts for channels, queue, AI, billing, courier, refused requests, backup and the top 10 shops by tokens (8 characters of the shop id). No customer data. `ops-health` and the screen share `_shared/ops/health.ts`.
- [x] **Alerts (I2):** wrong webhook signature or secret (10 in about 2 hours), wrong API key or a non-admin calling Admin (30), last backup failed, last good backup over 8 days old. Counts per hour only, kept 30 days.
- [x] **`backup.sh` records each run**, success or failure.
- [x] **UX and accessibility (K):** 8 load errors now have a **Try again** button; item pictures have screen reader labels; the "Remember this answer" checkbox is read with its text; the remove-picture button is larger (about 20 px to 26 px). Checked, nothing to change: every icon button has a tooltip.
- [x] **Rehearsal:** `docs/runbooks/incident-rehearsal.md` (what ran in a sandbox, what you run for real).

Verified: **960 TypeScript tests**, `tsc --strict` with the CI settings, `deno check` on every Edge Function, all `tools/check_*.py`, **264 database checks** on PostgreSQL 16 with pgvector, `backup.sh` (success and failure) and `restore_drill.sh` run for real. Dart: all files parse; the new model test passes (run with stand-ins for `test`/`expect`); `dart analyze` of `lib/` against Flutter 3.32.8, riverpod 2.6.1 and go_router 16.3.0 gives the same results before and after the change (no new issue). That is not `flutter analyze` (some packages were stubbed or missing), and no screen was run or looked at.

### Left for you
- [ ] Push: **Deploy database first**, then Deploy functions, then the Build workflow.
- [ ] Do the three steps in `incident-rehearsal.md` on your project.
- [ ] On a phone and in a browser: open Admin, System health; try keyboard Tab order, a screen reader and the largest text size.

### Not done (said plainly)
- Direct database reads refused by row level security are not counted (they return empty rows without an error). Only refusals by the Edge Functions are.
- Supabase's own daily backups cannot be checked; the backup alerts cover `backup.sh` only.
- "Tool failure" counts are not on the health screen: `ai_runs` does not record them.
- Keyboard order, screen reader behaviour, contrast on glass surfaces and large text overflow need a real device. Blue and grey text on the pale `ice` colour is below 4.5:1 (3.9 and 4.4); colours were not changed.
- A flood of refused requests now costs one small database call each.

## Watchdog fix (23 Dec 2026)

Asked for: fix the watchdog before the first push. No product code changed (one comment in `ops-health` and one in `all_cron.sql`).

### Done
- [x] **Approval block.** `watchdog.yml` used `environment: production`. With Required reviewers on that environment (as `docs/RELEASE.md` says to set), every scheduled check would wait for a person, so no alert would come. The line is removed; the job now reads **repository** secrets only.
- [x] **Actions quota.** Every 15 minutes is about 2,900 runs a month, each counted as at least one minute; GitHub Free includes 2,000 minutes a month for private repositories. Now hourly (`17 * * * *`), about 750. In a public repository you may set `*/15 * * * *` again.
- [x] Docs match: `RELEASE.md` (also: Required reviewers in a private repository needs GitHub Enterprise), `watchdog-alerts.md`, `ai-cost.md`. S6 status in the table above corrected.
- [x] Checked here: all workflow YAML parses; the watchdog script run with a stand-in `curl` (no secrets: warning, exit 0; HTTP 200: exit 0; HTTP 503: exit 1); 960 TypeScript tests; all `tools/check_*.py`. **Not run on GitHub.** `deno check` and the database tests were not run again (only comments changed in those files).

### Trade-off
- An alert can now arrive an hour or more late (GitHub may delay scheduled runs). `ai_errors` looks back only 1 hour, so a short burst of AI errors can be missed if a run is late.

### Left for you
- [ ] Keep `SUPABASE_PROJECT_REF` and `OPS_HEALTH_TOKEN` as **repository** secrets. If they exist only inside the `production` environment, the watchdog stays green with a warning and watches nothing.
- [ ] After the deploy: Actions, Watchdog, Run workflow. The log must not say "nothing is being watched".

Still out of date, not touched here: two lines in `docs/RELEASE.md` say in-app account deletion does not exist (it was built on 17 Dec and is untested).
