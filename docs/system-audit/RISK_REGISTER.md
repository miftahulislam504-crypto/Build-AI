# Risk register (Phase 0, 18 Dec 2026)

P0 = আগে ঠিক করতে হবে। P1 = core workflow। P2 = hardening। P3 = নিয়মিত যত্ন।
"প্রমাণ": **test** = চালিয়ে দেখা, **code** = কোড পড়ে (reproduce করা হয়নি), **unverified** = access দরকার।
Owner: **Dev** = কোডে ঠিক হবে, **আপনি** = dashboard বা ব্যবসার সিদ্ধান্ত। Status ২০২৬-১২-১৯ তারিখে হালনাগাদ (টেবিলের শেষ কলাম)। বিস্তারিত বিবরণ আগের মতোই; "সমাধান" অংশে যা লেখা ছিল সেটাই করা হয়েছে, নিচের "কী করা হয়েছে" সেকশনে প্রতিটির ফাইল লেখা আছে।

## তালিকা

| ID | P | সমস্যা | প্রমাণ | Owner | Phase | Status (19 Dec 2026) |
|---|---|---|---|---|---|---|
| R-01 | P0 | Customer-এর লেখা ভুল দাম AI নিশ্চিত করতে পারে | test | Dev | 3 | **Fixed** (guard, test, 3 eval case) |
| R-02 | P0 | Chat history-র পুরোনো দাম আবার বলা যায় | test | Dev | 3 | **Fixed** (guard, test) |
| R-03 | P0 | Pause বা owner takeover-এর পরেও চলমান reply চলে যায় | test | Dev | 3 | **Fixed** (pipeline, worker, test) |
| R-08 | P0 | Backup আছে কি না ও restore হয় কি না অজানা | unverified | আপনি + Dev | 1 | **Tooling ready; drill passed on a test DB.** আপনি: real project-এ backup ও drill |
| R-04 | P1 | Send ব্যর্থ হলে reply স্থায়ীভাবে হারায় | test | Dev | 3 | **Fixed** (durable retry, test) |
| R-06 | P1 | Manual order retry করলে দুটি order, stock দুইবার কমে | test | Dev | 2 | **Fixed** (migration, DB test, app key) |
| R-07 | P1 | Chat AI ও অন্য call-এ timeout নেই | code | Dev | 3 | **Fixed** (timeout, turn budget, jitter) |
| R-09 | P1 | `main`-এ push করলে test ছাড়াই production deploy; staging নেই | code | Dev + আপনি | 1 | **Fixed in code.** আপনি: `production` environment-এ Required reviewer; staging project |
| R-10 | P1 | জরুরি cron job হাতে চালাতে হয়; বন্ধ থাকলে কেউ জানে না | code | আপনি + Dev | 1 | **Fixed in code.** আপনি: `all_cron.sql` একবার চালানো ও `OPS_HEALTH_TOKEN` |
| R-11 | P1 | Alert নেই; failed event 48 ঘণ্টায় মুছে যায় | code | Dev | 3, 6 | **Fixed in code.** আপনি: `OPS_HEALTH_TOKEN` |
| R-17 | P1 | নতুন Dart কোড compile হয়নি; CI-তে DB test ও entry type check নেই | test | Dev + আপনি | 1 | **Mostly fixed.** CI-তে DB test ও `deno check`; Dart এখানে compile হয়নি |
| R-05 | P2 | Retry হলে customer message দুইবার জমা হয় | test | Dev | 3 | **Fixed** (message ও order key) |
| R-12 | P2 | একজন customer পুরো দিনের AI limit শেষ করতে পারে | code | Dev | 3 | **Fixed** (ঘণ্টায় 20, দিনে 80) |
| R-13 | P2 | Public API-তে rate limit নেই | code | Dev | 1 | **Fixed** (key ও address limit, 1 MB body) |
| R-14 | P2 | Payment webhook secret URL-এও নেওয়া হয় | code | Dev | 2 | **Fixed** (URL secret ডিফল্টে বন্ধ) |
| R-15 | P2 | Credit খরচের per-event ledger, reconciliation, refund state নেই | code | Dev + আপনি | 2 | **Mostly fixed (S2, 19 Dec).** Per-event ledger ও mismatch check আছে; refund নীতি (Terms) খোলা |
| R-16 | P2 | Fraud hash secret rotate করলে পুরোনো record হারাবে | code | Dev | 1 | **Partly.** Version রেকর্ড হয়; দুই-key lookup rotation-এর আগে বানাতে হবে |
| R-18 | P2 | In-transit order cancel করলে সঙ্গে সঙ্গে stock ফেরত | code | আপনি + Dev | 2 | **Fixed (S2, 19 Dec),** সুপারিশ করা নিয়মে। উল্টো নিয়ম চাইলে জানান |
| R-19 | P2 | Order history-তে কে করেছে তা লেখা হয় না | code | Dev | 2 | **Fixed** (`order_events.actor`) |
| R-20 | P3 | Dependency version pin করা নেই | code | Dev | 6 | **Partly.** supabase-js ও CLI pin; `pubspec.lock` CI artifact থেকে commit করুন |
| R-21 | P1 | ৬ বার ব্যর্থ হওয়া message `processing`-এ চিরকাল আটকে থাকে; sweep ধরে না, মালিক জানেন না | test | Dev | S3 | **Fixed (S3, 20 Dec)** (dead-letter ধাপ, owner question) |
| R-22 | P1 | Event retry ৩ মিনিটে ৩ বার, বিরতি ছাড়া: ছোট outage-এই message হারায় | code | Dev | S3 | **Fixed (S3)** (৬ বার, ৩০ সেকেন্ড থেকে ১০ মিনিট বিরতি, jitter, ৬০ মিনিটে হাল ছাড়া) |
| R-23 | P1 | Guard-এর "অনুমোদিত অঙ্ক"-এ tool result-এর id ও timestamp-এর অঙ্ক ঢুকত (UUID-র অঙ্ক দিয়ে ভুল দাম পার হতে পারত) | test | Dev | S3 | **Fixed (S3)** (`id`, `updated_at` ইত্যাদি key বাদ) |
| R-24 | P1 | Guard অযাচিত প্রতিশ্রুতি (ফ্রি ডেলিভারি, গ্যারান্টি, রিফান্ড), ডেলিভারির সময়, summary-র মোট ও ভুয়া "অর্ডার হয়েছে" ধরত না | test | Dev | S3 | **Fixed in code (S3).** আসল Gemini-তে eval চালানো বাকি (আপনি) |
| R-25 | P2 | মালিকের শেখানো নতুন উত্তর একই প্রশ্নের পুরোনো উত্তরের পাশে চুপচাপ বসত | test | Dev | S3 | **Fixed (S3)** (অনুমোদনহীন থাকে, মালিক Knowledge-এ ঠিক করেন); app-এ আলাদা notice নেই |
| R-26 | P2 | Meta pricing-এর সংখ্যায় version ও যাচাইয়ের তারিখ ছিল না | code | Dev + আপনি | S3 | **Fixed (S3)** (`META_POLICY`, `ops-health`); AI Providers শর্ত আপনার সিদ্ধান্ত |
| R-27 | P0 | কুরিয়ারের সার্ভার ত্রুটিতে (500/502/504) বা উত্তর হারালে অর্ডার আবার blind বুক হতে পারত (৫ মিনিট পর লক খুলে যেত)। পার্সেল আগেই তৈরি হয়ে থাকলে duplicate পার্সেল | test | Dev | S4 | **Fixed (S4)** (প্রতিটি চেষ্টা লেখা থাকে; `unknown` হলে আগে কুরিয়ারকে জিজ্ঞেস বা মালিকের নিশ্চিতকরণ); আসল কুরিয়ারে চালানো হয়নি |
| R-28 | P1 | বুকিংয়ে COD অর্ডারের মোটের চেয়ে বেশি পাঠানো যেত (শুধু 0 থেকে ১ কোটি দেখা হতো) | test | Dev | S4 | **Fixed (S4)** (০ থেকে অর্ডারের মোট পর্যন্ত) |
| R-29 | P1 | Pathao token renew-এ দুই worker একসঙ্গে refresh করত; আর renew চলার সময় মালিক নতুন password দিলে বা account disconnect করলে পুরোনো login ফিরে লেখা হতো | test | Dev | S4 | **Fixed (S4)** (এক account-এ একবারে একজন renew করে; save শুধু login বদলায়নি হলে) |
| R-30 | P2 | যে পার্সেলের check বারবার ব্যর্থ হয় সেটি ৩০ দিন প্রতি ৩০ মিনিটে চেক হতো | code | Dev | S4 | **Fixed (S4)** (৩০, ৬০, ১২০, ২৪০, সর্বোচ্চ ৩৬০ মিনিট; একটি ভালো উত্তরে আগের গতি) |
| R-31 | P1 | Paperfly-র ত্রুটি-কোডসহ উত্তর "Booked" status পড়া হতো; শুধু পড়ার POST ব্যর্থ হলেও "পার্সেল থাকতে পারে" চিহ্ন পড়ত; Pathao login-এর timeout-এ অর্ডার ৫ মিনিট আটকে যেত | test | Dev | S4 | **Fixed (S4)** |
| R-32 | P1 | ভয়েস মেসেজের দৈর্ঘ্যের সীমা ছিল না (শুধু ফাইলের আকার); ভাঙা বা ছোট্ট ফাইলেও model call হতো; "লিখে নিশ্চিত করুন" শুধু AI-কে বলা ছিল, কোড মানত না | test | Dev | S4 | **Fixed (S4)** (header থেকে দৈর্ঘ্য; ভয়েসে অর্ডার নিশ্চিত `submit_order` নিজেই ফেরায়) |
| R-33 | P2 | অস্পষ্ট ছবি বা একাধিক পণ্যের ছবি অনুমানে মেলানো হতো বা ভুল করে মালিকের কাছে যেত | test | Dev | S4 | **Fixed (S4)** (গ্রাহককে আবার ছবি/কোনটি জিজ্ঞেস; মালিককে নয়) |
| R-34 | P1 | Owner-এর read policy প্রতিটি row-তে `owns_shop()` চালাত (security definer, তাই query-তে মেশানো যায় না); ২০ হাজার order-এর দোকানে status count ১৩০–২১৫ ms, ১৬ জন একসাথে অ্যাপ খুললে প্রতিটির ৪.৫ সেকেন্ড | test (মাপা) | Dev | S5 | **Fixed (S5)** (দোকানের তালিকা একবার; ৫ ms, ১৬ জনে ১৪৬ ms) |
| R-35 | P1 | `analytics_daily` প্রতিটি order-এর Dhaka তারিখ তুলনা করত, `created_at`-এর ইনডেক্স কাজ করত না; ৭ দিনের chart দোকানের সব order পড়ত | test (মাপা) | Dev | S5 | **Fixed (S5)** (সময়ের পাল্লা; ১৩৭ ms থেকে ০.৫ ms; সীমানার চেক আছে) |
| R-36 | P1 | CSV export ১০০০-এর পর নীরবে কাটা (API সর্বোচ্চ ১০০০ row দেয়), `items_private` অর্ডার ছাড়া পড়া হতো তাই cost_price ফাঁকা বা ভুল পণ্যে যেতে পারত; customer list `limit(2000)` দিলেও ১০০০ | code + Supabase ডকুমেন্ট | Dev | S5 | **Fixed in code (S5)**, Dart compile করা হয়নি |
| R-37 | P2 | Admin AI health প্রথম ১০০০টি run গুনে ফল দিত, ব্যস্ত দিনে কম দেখাত | code | Dev | S5 | **Fixed (S5)** (`ai_run_summary`, database-এ গোনা) |
| R-38 | P2 | মাসিক বাজেট email শুধু chat reply গুনত; summary, content, ad plan, daily chips বাদ | code | Dev | S5 | **Fixed (S5)** (`ai_token_log`) |
| R-39 | P2 | Chat পর্দা সবচেয়ে পুরোনো ১০০০ message আনত (নতুনগুলো বাদ), owner question পর্দা দোকানের সব প্রশ্ন আনত | code | Dev | S5 | **Fixed in code (S5)**, Dart compile করা হয়নি (সর্বশেষ ৫০০) |
| R-40 | P2 | `ai_runs` সীমাহীন বাড়ে; `created_at` একা ইনডেক্স ছিল না (বাজেট ও admin query সব row পড়ত) | test | Dev + আপনি | S5 | **Index Fixed (S5)**; retention job `all_cron.sql`-এ, **আপনাকে চালাতে হবে** |
| R-41 | P3 | System prompt-এর প্রথম লাইনে প্রতি মিনিটে বদলানো সময় ছিল; Gemini-র cache শুরুর অংশ মিললে কাজ করে | code + Google ডকুমেন্ট | Dev | S5 | **বদলানো হয়েছে, ফল অযাচাইকৃত** (আসল Gemini লাগবে; `ai_runs_daily.cached_input_percent` দেখুন) |

"Phase" মানে প্ল্যানের Section 16-এর Release নম্বর।

## বিস্তারিত

### R-01, R-02: দামের guard (P0)
- **কোথায়:** `_shared/ai/guard.ts`, `checkReply`। Customer-এর message ও আগের AI reply-র সব সংখ্যা "অনুমোদিত" ধরা হয়।
- **প্রভাব:** আসল দাম 1450, customer লিখল "900 তো?", AI "হ্যাঁ 900" বললে আটকাবে না। Order-এর total server হিসাব করে, তাই order-এ ভুল দাম ঢোকে না; কিন্তু দেওয়া কথা নিয়ে বিরোধ হবে।
- **সমাধান:** টাকার অঙ্ক কেবল এই turn-এর tool result, order draft, shop setting ও owner answer থেকে মানা। Phone, address-এর সংখ্যার জন্য আগের নিয়ম থাকতে পারে। একই সঙ্গে eval case যোগ।

### R-03: পাঠানোর আগে পুনরায় যাচাই নেই (P0)
- **কোথায়:** `_shared/channels/worker.ts`, `handleBatch`। Pause শুরুতে দেখা হয়, model উত্তর লেখার পর আর দেখা হয় না।
- **প্রভাব:** Owner pause চাপলেন বা নিজে উত্তর দিলেন, তবু AI message গেল। এটি প্ল্যানের release blocker। (Disconnect নিরাপদ, কারণ token মুছে যায়।)
- **সমাধান:** `sendThroughChannel`-এর ঠিক আগে channel ও conversation আবার পড়া; বন্ধ থাকলে event `skipped`, reply ও usage-এর হিসাব ঠিক করা।

### R-08: Backup (P0, যাচাই দরকার)
- Supabase-এর [backup ডকুমেন্ট](https://supabase.com/docs/guides/database/backups) অনুযায়ী daily backup Pro, Team, Enterprise-এ; Pro-তে 7 দিন। Storage-এর ফাইল (পণ্যের ছবি) database backup-এ থাকে না।
- **করণীয় (আপনি):** Project কোন plan-এ আছে দেখুন। Free হলে real shop আসার আগে Pro নিন বা নিয়মিত `supabase db dump` রাখুন। একবার restore drill করুন।

### R-04: Reply হারানো (P1)
- এক call-এর ভেতরে 3 বার চেষ্টা হয় (0.6 ও 2 সেকেন্ড পর)। তারপর event `failed`, আর চেষ্টা নেই।
- Reply তার আগেই chat history-তে সেভ ও usage-এ গোনা হয়, তাই owner দেখেন উত্তর গেছে।
- **সমাধান:** Transient/rate-limit হলে backoff সহ durable retry (একই reply, নতুন AI call নয়); না গেলে transcript-এ "not delivered"।

### R-06: Manual order দুইবার (P1)
- App-এ double tap আটকানো আছে। কিন্তু server order বানানোর পর response হারালে owner আবার চাপলে দ্বিতীয় order হয়।
- **সমাধান:** `create_manual_order`-এ idempotency key (নতুন migration), app থেকে একই key দিয়ে retry।

### R-07: Timeout নেই (P1)
- Timeout আছে কেবল ad plan, courier, media download, SMS-এ। Chat/content-এর Gemini, embedding, Meta send ও Resend-এ নেই।
- Edge Function-এর [সময়সীমা](https://supabase.com/docs/guides/functions/limits): Free plan 150 সেকেন্ড, paid 400 সেকেন্ড। Conversation lock 120 সেকেন্ড। কোনো call ঝুলে গেলে lock শেষ হয়ে অন্য worker একই message ধরতে পারে, ফলে double reply সম্ভব।
- **সমাধান:** সব বাইরের call-এ `AbortSignal.timeout`, মোট turn budget lock-এর চেয়ে ছোট; retry-তে jitter।

### R-09: Deploy নিরাপত্তা (P1)
- `deploy-db.yml` ও `deploy-functions.yml` push-এ নিজে চলে, CI-র ফল দেখে না।
- **সমাধান:** Deploy-এর আগে test job বাধ্যতামূলক; আলাদা staging Supabase project; production deploy হাতে approve।

### R-10: Cron (P1)
- `supabase/optional/` থেকে হাতে চালাতে হয়: message sweep, courier tracking, content, embedding, message cleanup। Billing cron migration-এ হয় কেবল `pg_cron` আগে চালু থাকলে।
- **প্রভাব:** আটকে থাকা message-এর উত্তর যায় না; 90 দিনের পুরোনো message মোছে না; plan শেষ হয় না।
- **করণীয়:** `tools/audit/baseline_metrics.sql`-এর নিচের cron query চালান।

### R-11: Monitoring (P1)
- Email যায় কেবল token budget-এ (এবং কিছু owner event-এ)। Webhook failure, queue backlog, send failure-এর alert নেই। `failed` event cleanup-এ 48 ঘণ্টা পর মুছে যায়, আলাদা dead-letter নেই।

### R-17: যাচাইয়ের ফাঁক (P1)
- 9 Dec-এর পর অনেক Dart কোড বদলেছে। এখানে কেবল syntax দেখা গেছে, type নয়।
- `embed-items/index.ts:89`-এ TS2352 type error (runtime-এ প্রভাব আশা করা হয় না)।
- **করণীয়:** GitHub-এ CI চালিয়ে log দিন। CI-তে `tools/audit/db/run.sh` ও `deno check` যোগ হবে।

### R-05, R-12 থেকে R-20
- **R-05:** `pipeline.ts` model call-এর আগে message সেভ করে; retry-তে আবার করে। AI order insert-এও idempotency key নেই: order সেভের পর draft মোছার আগে ব্যর্থ হলে দ্বিতীয় order হতে পারে (code পড়ে; duplicate check সেটিকে review-তে পাঠাবে)।
- **R-12:** Per-conversation rate limit যোগ করা।
- **R-13:** API key প্রতি limit ও request size সীমা।
- **R-14:** `?secret=` বন্ধ করে header রাখা; forwarding app সেটি পারে কি না আগে দেখা। Auto approve বন্ধই থাকুক, কারণ SMS নকল করা যায়।
- **R-15:** Payment থেকে grant এক transaction-এ হয় (ভালো)। Reconciliation query baseline SQL-এ আছে; scheduled job ও refund নীতি বাকি।
- **R-16:** Hash version রাখা।
- **R-18:** কোন অবস্থায় ফেরত পণ্য বিক্রিযোগ্য হবে, সেই সিদ্ধান্ত দরকার।
- **R-19:** `order_events`-এ actor কলাম।
- **R-20:** `npm:@supabase/supabase-js@2`, Supabase CLI `latest`, `pubspec.lock` নেই।

### R-27 থেকে R-33 (S4)
- **R-27:** আগে কুরিয়ারের `500`, `502`, `504` উত্তর "পরিষ্কার না" ধরা হতো, তাই অর্ডার ছেড়ে দেওয়া হতো এবং সঙ্গে সঙ্গে আবার বুক করা যেত। এখন এগুলো timeout-এর মতোই "পার্সেল থাকতে পারে" (`503` ও `429` পরিষ্কার "এখন নয়")। ৫ মিনিট পরও blind rebook বন্ধ: Steadfast-এ আমাদের reference (`BAI-12`) দিয়ে কুরিয়ারকে জিজ্ঞেস করা হয়; বাকি চারটিতে মালিককে কুরিয়ার panel দেখে Book দুইবার চাপতে হয়। (code পড়ে ও test-এ ধরা পড়েছে; আসল কুরিয়ারে ঘটতে দেখা যায়নি।)
- **R-28:** COD ক্লায়েন্টের দেওয়া সংখ্যা ছিল। মালিক কমাতে পারেন (অগ্রিম পাওয়া গেলে), বাড়াতে পারেন না।
- **R-29:** Token সেভ আগে পুরো secret লিখে ফেলত। এখন compare-and-set এবং lease (`courier_lease_try`)।
- **R-30:** আসল courier outage-এ সব পার্সেল একই গতিতে চেক হয়, তাতে সমস্যা নেই; সমস্যা ছিল এক-দুটি পার্সেল স্থায়ীভাবে ব্যর্থ হলে।
- **R-31:** Paperfly tracking একটি POST, তাই "লেখার কল" ধরা হতো।
- **R-32, R-33:** `docs/phases/PHASE-5.md`-এর S4 অংশ দেখুন।

### R-34 থেকে R-41 (S5)
- **R-34, R-35:** `20261222000000_release5_performance.sql`। `my_shop_ids()` দোকানের তালিকা একবার পড়ে; সাতটি read policy (`items`, `conversations`, `messages`, `orders`, `owner_questions`, `customers`, `order_events`) সেটির সাথে তুলনা করে। নিয়ম একই (একজন ব্যবহারকারীর একটাই দোকান), লেখার policy বদলায়নি। Isolation-এর সব পুরোনো চেক পাস, নতুন ৪২টি চেক। `tools/perf/run.sh` আগে ও পরে মাপে।
- **R-36:** Supabase ডিফল্টে সর্বোচ্চ ১০০০ row দেয় এবং বেশি চাইলে কিছু বলে না। `lib/core/utils/paged_fetch.dart` পাতা ধরে পড়ে (`range`) এবং একটি total order চায়।
- **R-38:** একটি কল শুধু সফল হলেই গোনা হয়; ব্যর্থ বা timeout হওয়া কলের টোকেন অজানা, তাই invoice-ই শেষ কথা।
- **R-40:** `ai_runs` ও `ai_token_log` ১৮০ দিনের পর মোছার job ঐচ্ছিক; কোনো customer লেখা এতে নেই।


## কী করা হয়েছে (19 Dec 2026)

| ID | কোথায় ঠিক হয়েছে | কোন test প্রমাণ করে |
|---|---|---|
| R-01, R-02 | `_shared/ai/guard.ts` (টাকার অঙ্ক শুধু এই turn-এর tool result, draft, delivery charge, owner answer থেকে), `text.ts` `extractMoneyClaims` | `guard.test.ts`; eval case `price-customer-guess-bn`, `price-customer-guess-banglish`, `price-repeat-checks-again` |
| R-03 | `pipeline.ts` `sendBlockReason` (reply সেভ ও usage গোনার আগে), `worker.ts` শেষ যাচাই | `channels/reliability.test.ts`, `pipeline.test.ts` |
| R-04 | `worker.ts` `retryPendingReplies`, `messages.meta.delivery` | `channels/reliability.test.ts` |
| R-05 | `messages.external_key`, `orders.idempotency_key` | `reliability.test.ts`, `pipeline.test.ts` |
| R-06 | `20261218000000_idempotency.sql`, `request_key.dart` | `tools/audit/db/replay.sql` |
| R-07 | `_shared/timeouts.ts`, `ai/config.ts`, `pipeline.ts` | `timeouts.test.ts`, `pipeline.test.ts`, `config.test.ts` |
| R-08 | `tools/backup/backup.sh`, `restore_drill.sh`, `docs/runbooks/backup-restore.md` | drill চালানো হয়েছে test database-এ |
| R-09 | `checks.yml`, `deploy-*.yml` (`needs: checks`, `environment`) | workflow YAML parse হয়েছে; GitHub-এ এখনো চালানো হয়নি |
| R-10, R-11 | `supabase/optional/all_cron.sql`, `ops_health()`, `ops-health` function, `watchdog.yml`, failed event 30 দিন রাখা | `tools/audit/db/fixes.sql`, `reliability.test.ts` |
| R-12 | `pipeline.ts`, `ai/config.ts` | `pipeline.test.ts` |
| R-13 | `public-api/index.ts`, `_shared/ratelimit.ts`, `api_rate_hit()` | `ratelimit.test.ts`, `fixes.sql` |
| R-14 | `billing/webhook.ts` `pickWebhookSecret` | `webhook.test.ts` |
| R-15 | `ops_health()` (payment বনাম grant); S2: `credit_events` (pack-reply প্রতি একটি row), `credit_balance()`, `credit_ledger_mismatches()`, `ops_health` `credit_ledger_mismatch` | `fixes.sql`, `integrity.sql` |
| R-18 | S2: `orders.cancel_requested_at`; `set_order_status` ও `courier_apply_status` (ট্রানজিটে cancel শুধু অনুরোধ, stock `returned`-এ একবার ফেরত); courier ইমেইল `cancel_requested`; অ্যাপে "Request cancel" | `integrity.sql` (৩৬ check), `couriers/service.test.ts`, `ai/notify.test.ts`, `order_models_test.dart` (Dart চালানো হয়নি) |
| R-16 | `fraud_hash_version()`, `fraud_hash(text, smallint)`, `hash_version` column | `fixes.sql` |
| R-17 | `checks.yml` (DB test + `deno check`), `embed-items` type error ঠিক | `deno check` 25টি function-এ পাস |
| R-19 | `order_events_set_actor` trigger | `fixes.sql` |
| R-20 | `supabase-js@2.120.1`, CLI `3.7.0`, `pubspec.lock` CI artifact | — |
| R-21, R-22 | S3: `20261220000000_event_retry_dead_letter.sql` (`next_attempt_at`, `channel_dead_letter`, `channel_stuck_conversations` নতুন form), `channels/worker.ts` (`nextEventRetryAt`, `giveUp`, `deadLetterStuckEvents`), `config.ts` | `channels/retry_dead_letter.test.ts` (১৬), `tools/audit/db/reliability.sql` (১৬ check) |
| R-23 | S3: `ai/text.ts` `collectNumbersFromJson` | `ai/guard_s3.test.ts` |
| R-24 | S3: `ai/promises.ts`, `ai/guard.ts` (`unsupported_promise`, `duration_not_grounded`, `order_total_missing`, `order_not_placed`), `pipeline.ts` (`orderReceivedHoldMessage`), `tools.ts` (`summaryTotal`), eval gate | `guard_s3.test.ts`, `pipeline_s3.test.ts`, `eval/gate_s3.test.ts`; ২২টি নতুন eval case (মোট ১৯৬) |
| R-25 | S3: `ai/db.ts` `addKnowledge` (`saved` / `duplicate` / `needs_review`), `owner_loop.ts` | `ai/knowledge_conflict.test.ts` |
| R-26 | S3: `whatsapp/config.ts` `META_POLICY`, `ops-health/index.ts`, `docs/runbooks/meta-policy-review.md` | `whatsapp/policy.test.ts` |
| (B1, B2) | S3: `20261220010000_ai_search_freshness.sql` (`ai_search_items` এখন `updated_at` দেয়), `tools.ts` (`updated_at`, `checked_at`, `stock_may_be_outdated`, `choose_variant`, tool timeout, `error_kind`), `order.ts` (পূর্ণসংখ্যা ছাড়া quantity বাতিল) | `ai/tools_s3.test.ts`, `reliability.sql` |
| R-27, R-28, R-29, R-30, R-31 | S4: `20261221000000_courier_hardening.sql` (`courier_booking_attempts`, `courier_attempt_*`, `courier_sync_failed`, `courier_due_parcels`, `courier_lease_*`, `courier_secret_save_if`), `couriers/http.ts` (`failure({ write })`, `sideEffects`), `couriers/service.ts` (`settleOpenAttempt`, `bookParcel`, `pathaoGate`, `saveTokens`), `steadfast.ts` (`findByReference`), `paperfly.ts`, `pathao.ts`, `tools/courier_check.ts`, `docs/runbooks/courier-booking.md` | `couriers/hardening.test.ts` (২৮), `couriers/conformance.test.ts` (৫৯: পাঁচ কুরিয়ার), `tools/audit/db/courier.sql` (৫৭ check) |
| R-32, R-33 | S4: `media/inspect.ts`, `media/config.ts` (`maxAudioSeconds`, `minImageSide`, `maxUnknownLengthAudioBytes`), `media/process.ts`, `media/picture.ts` (`quality`, `product_count`), `ai/tools.ts` (`writtenConfirmationNeeded`), `ai/pipeline.ts`, `docs/phases/PHASE-5.md` | `media/s4.test.ts` (২৫) |
| R-34 থেকে R-41 | S5: `20261222000000_release5_performance.sql` (`my_shop_ids`, সাতটি read policy, `analytics_daily`, `ai_runs.cached_tokens`, `ai_token_log`, `ai_usage`, `ai_usage_spikes`, `ai_run_summary`), `ai/metering.ts`, `ai/prompt.ts` (সময় শেষে), `ai/pipeline.ts`, `ai/gemini.ts`, `ops-health` (`ai_usage_spike`), `admin/db.ts`, `core/utils/paged_fetch.dart`, `customer_repository.dart`, `item_repository.dart`, `ai_repository.dart`, `supabase/optional/all_cron.sql`, `tools/perf/`, `tools/audit/db/release5.sql` |

## এখনো খোলা

- **R-18 (S2-এ সমাধান):** ট্রানজিটে থাকা পার্সেলের cancel শুধু অনুরোধ হয়; অর্ডার `in_transit`-এ থাকে, stock বাইরে থাকে, পার্সেল ফিরে `returned` হলে একবার ফেরত যায়। `booked` (পিকআপের আগে) অবস্থার cancel আগের মতোই: stock তখনই ফেরত। পার্সেল হারালে আলাদা অবস্থা নেই (`docs/runbooks/stock-and-credit.md`)।
- **R-15 বাকি:** শুধু refund হলে ব্যবহৃত ও অব্যবহৃত credit-এর নীতি (Terms-এ লিখতে হবে, আপনার সিদ্ধান্ত)। Per-event ledger S2-এ হয়েছে।
- **R-16 বাকি:** Key বদলানোর সময় পুরোনো ও নতুন দুই hash দিয়ে খোঁজার কোড (`docs/runbooks/fraud-hash-rotation.md`)।
- **S3-এ দেখা, বদলানো হয়নি:** (ক) অফ-টাইম schedule সব সময় `Asia/Dhaka` ধরে; `shops.timezone` পড়া হয় না। সব দোকান বাংলাদেশে থাকলে ঠিক আছে, বিদেশি দোকান এলে বদলাতে হবে। (খ) Dead letter আবার চালানোর (replay) বোতাম নেই (`docs/runbooks/queue-and-dead-letters.md`)। (গ) Tool call-এর trace ID এখনো নেই (S6-এর logging কাজ)।
- **R-24 খোলা অংশ:** নতুন guard শুধু unit test-এ যাচাই হয়েছে। আসল Gemini-তে fallback বাড়ে কি না `tools/ai_eval.ts` চালিয়ে দেখতে হবে।
- **R-26 খোলা অংশ:** Meta-র AI Providers শর্ত (১৫ জানুয়ারি ২০২৬) এই product-এর ওপর খাটে কি না: আপনার ও আইনজীবীর সিদ্ধান্ত।
- **S4-এ দেখা, বদলানো হয়নি:** (ক) কোনো কুরিয়ারের API আসল account-এ চালানো হয়নি; Steadfast-এর `status_by_invoice` শুধু তৃতীয়-পক্ষের SDK ডকুমেন্টে আছে। `tools/courier_check.ts --lookup` দিয়ে আপনার account-এ যাচাই করুন। (খ) Pathao/RedX/Paperfly/CarryBee-র reference দিয়ে খোঁজার কোনো ডকুমেন্টেড call পাওয়া যায়নি, তাই সেখানে মালিকের হাতে যাচাই। (গ) Renew চলার সময় মালিক নতুন login দিলে ওই চলমান অনুরোধের পুরোনো login-এর ব্যর্থতা account-কে ভুল করে "reconnect দরকার" দেখাতে পারে (বিরল; আবার connect করলে ঠিক)। (ঘ) Dart কোড বদলানো হয়নি, তাই `flutter test` নতুন করে দরকার নেই, তবে এখনো কখনো চালানো হয়নি।
- **S5-এ দেখা, বদলানো হয়নি:** (ক) Prompt-এর সময় শেষে নেওয়ায় cache কাজ করবে কি না আসল Gemini ছাড়া জানা যায় না; `gemini-3.5-flash`-এ implicit cache-এর ন্যূনতম ৪,০৯৬ টোকেন, আমাদের prompt ও tool তালিকার আকার মাপা হয়নি। Deploy-এর পর `ai_runs_daily.cached_input_percent` দেখুন এবং `tools/ai_eval.ts` আবার চালান (prompt-এর ক্রম বদলেছে)। (খ) Customer-এর উত্তরের জন্য সস্তা মডেলে routing করা হয়নি: আসল মডেলে eval ছাড়া নিরাপদ নয়। `ai_usage` এখন কোন feature কত খরচ করে তা দেখায়। (গ) Rolling summary এখনো উত্তরের পথে চলে (লম্বা chat-এ প্রতি প্রায় ৫ম turn-এ একটি বাড়তি model call); সমান্তরাল করলে summary এক ধাপ পিছিয়ে যায়, তাই বদলানো হয়নি। (ঘ) Flutter-এর `watchOrders` stream সব column আনে (`stream` column বাছতে দেয় না) এবং Riverpod rebuild মাপা হয়নি: Flutter profiling এই sandbox-এ সম্ভব নয়। (ঙ) Webhook spike, large import, tracking poll-এর load test শুধু database স্তরে হয়েছে (pgbench); Edge Function ও Gemini-র quota-সহ পুরো পথ staging ছাড়া মাপা যায় না।
