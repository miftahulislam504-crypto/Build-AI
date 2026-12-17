# EZ Sales AI — ফাইনাল প্ল্যান (v1.4)

তারিখ: 15 Nov 2026 (v1.4: 18 Nov 2026) | প্ল্যাটফর্ম: Android + Website | UI: English | AI/কনটেন্ট ভাষা: বাংলা + English

### v1.1 থেকে v1.4-এ যা বদলেছে
- প্রতি ফেজ শেষে **পুরো প্রজেক্টের ZIP** দেওয়া এবং `progress.md` হালনাগাদ রাখা নিয়ম হিসেবে যোগ হয়েছে (§9)।
- `progress.md` প্রজেক্টের রুটে থাকে: কোন ফেজ শেষ, কোনটা চলছে, কী বাকি, কোন সিদ্ধান্ত ঝুলে আছে।
- Phase 0: `android/` ও `web/` ফোল্ডার কমিট করা হয় না। CI-তে `tools/bootstrap_platforms.py` দিয়ে তৈরি হয়।
- **v1.2, টেক স্ট্যাক বদল (আপনার সিদ্ধান্ত):** ডেটাবেস Firestore থেকে **Supabase (Postgres)**। Flutter Web হোস্ট হবে **Vercel-এ**: বিল্ড হয় GitHub Actions-এ, Vercel শুধু তৈরি ফাইল পায়। Android APK বিল্ড হয় **GitHub Actions-এ**, `v*` ট্যাগ দিলে GitHub Release-এ যায়।
- v1.2: Auth ও Storage-ও Supabase-এ নেওয়া হয়েছে (ধারণা: ডেটাবেসের সাথে একই সিস্টেমে RLS সরাসরি কাজ করে)। 
- v1.2: প্ল্যানের বাকি অংশে "Firestore" মানে এখন Supabase Postgres টেবিল, "Firestore rules" মানে RLS policy। Firebase App Check প্রযোজ্য নয়।
- **v1.3: Firebase সম্পূর্ণ বাদ (আপনার সিদ্ধান্ত)।** প্ল্যানে আর কোনো Firebase/GCP সার্ভিস নেই। নতুন স্ট্যাক: Backend = **Supabase Edge Functions** (Deno, TypeScript); Queue = **pgmq** (Postgres); Scheduler = **pg_cron**; Secrets = **Supabase Vault** (সার্ভারে ডিক্রিপ্ট হয়); Vector = **pgvector**; নোটিফিকেশন = ডেটাবেস `notifications` টেবিল + **Supabase Realtime** + ইমেইল + Web Push।
- v1.3: **Android ব্যাকগ্রাউন্ড push নিয়ে সত্যি কথা:** অ্যাপ বন্ধ থাকলে ফোন জাগানোর স্বাভাবিক পথ Google-এর FCM, যেটা Firebase-এর অংশ। FCM ছাড়া সাধারণ মালিকের ফোনে বন্ধ অ্যাপে push প্রায় অসম্ভব (বিকল্প: UnifiedPush/ntfy, মালিককে আলাদা অ্যাপ বসাতে হয়)। তাই Phase 3 পর্যন্ত মালিকের নোটিফিকেশন: অ্যাপ খোলা থাকলে Realtime, ওয়েবে Web Push, গুরুত্বপূর্ণ ঘটনায় ইমেইল। ব্যাকগ্রাউন্ড push-এর সিদ্ধান্ত Phase 3 শুরুর আগে।
- v1.3: Embedding ভেক্টর 1024 মাত্রার (`vector(1024)`), কোনো একটি প্রদানকারীতে আটকে নেই (বহুভাষিক মডেল, বাংলা ভালো)। মডেল Phase 2 eval-এ চূড়ান্ত।
- **v1.4 (Phase 2, আপনার সিদ্ধান্ত):** LLM = **Gemini** (ডিফল্ট `gemini-3.5-flash`, মডেল আইডি সেটিং থেকে বদলানো যায়; eval-এ একাধিক মডেল তুলনা)। অ্যাপ বন্ধ থাকলে মালিকের নোটিফিকেশন **ইমেইলে** (Android push নেই, তাই v1.3-এর "Android background push" সিদ্ধান্ত বন্ধ)। আসল কাস্টমার চ্যাট নেই, তাই Phase 2-এর eval সেট **কৃত্রিম**: আপনার নমুনা বাক্য থেকে লেখা ১৬২টি কথোপকথন। পরে আসল চ্যাট যোগ করা যাবে।
- v1.4: ক্রয়মূল্য সুরক্ষা দুই স্তরে: (১) AI কোড ক্রয়মূল্যের টেবিল কখনো পড়ে না (CI-তে স্ক্যান), (২) output guard: উত্তরের প্রতিটি দাম, স্টক ও ফোন নাম্বার টুল-ফলাফল, শপ প্রোফাইল, কাস্টমারের নিজের মেসেজ বা অর্ডার ড্রাফট থেকে আসতে হবে। অর্ডার কনফার্মেশন সার্ভার নিশ্চিত করে: সারসংক্ষেপ দেখানোর পরের **আলাদা** মেসেজে কাস্টমার হ্যাঁ বললে তবেই অর্ডার তৈরি হয়। টেস্ট চ্যাট (Playground)-এর reply প্ল্যানের দৈনিক লিমিটে গোনা হয় না (আলাদা নিরাপত্তা সীমা, ডিফল্ট দিনে 300)।
- Phase 0: ডেটা মডেলের `cache/category_chips/{cat_date}` পাথ Firestore-এ বৈধ নয় (জোড় সংখ্যক অংশ লাগে)। Phase 9-এ ঠিক হবে।

---

## 1. সারসংক্ষেপ

EZ Sales AI হলো ছোট-বড় যেকোনো ব্যবসার জন্য AI Sales Agent। মালিক Facebook Page (Messenger) ও WhatsApp Business নাম্বার কানেক্ট করলে AI কাস্টমারের প্রশ্নের উত্তর দেয়, ইনভেন্টরি থেকে দাম-স্টক বলে, অর্ডার নেয়, না জানলে মালিককে জিজ্ঞেস করে শেখে। সাথে আছে কুরিয়ার বুকিং, ফ্রড চেক, পোস্ট জেনারেটর, অ্যাড প্ল্যান জেনারেটর, কাস্টমার ও অ্যানালিটিক্স।

অ্যাপটি শুধু ড্যাশবোর্ড। কেনাবেচা, প্ল্যান ও বাড়তি মেসেজ কেনা হবে ওয়েবসাইটে।

### বাদ (Out of scope)
- Photo Studio ফিচার
- অ্যাপের ভেতরে কেনার (purchase) অপশন
- Emoji (UI-তে একদম নেই)
- SEO (ড্যাশবোর্ডে দরকার নেই)
- AI-এর ভয়েস রিপ্লাই (কাস্টমারের ভয়েস বোঝা থাকবে, উত্তর যাবে টেক্সটে)

### আছে (এই প্ল্যানেই)
- কাস্টমারের ছবি দিয়ে পণ্য মেলানো
- কাস্টমারের ভয়েস মেসেজ বোঝা
- Meta App Review / Business Verification করা আছে, তাই এগুলো প্ল্যানের কাজ নয়। শুধু যে permission চাওয়া হবে সেটা approved scope-এর ভেতরে থাকতে হবে।

---

## 2. লক করা সিদ্ধান্ত

| বিষয় | সিদ্ধান্ত |
|---|---|
| নাম | EZ Sales AI |
| প্ল্যাটফর্ম | Android app + Web (একই Flutter কোডবেস) |
| কারণ | শুধু ড্যাশবোর্ড, SEO লাগে না, তাই Flutter Web চলবে |
| UI ভাষা | English |
| AI ও কনটেন্ট ভাষা | বাংলা, English, অথবা দুটোই (শপ অনুযায়ী) |
| UI ডিজাইন | সাদা-কালো, minimal, smooth, কম animation, emoji নেই |
| ব্যবসার ডেটা | অ্যাপে এন্ট্রি + CSV import এবং ওয়েবসাইট/API sync, দুটোই |
| কেনাকাটা | অ্যাপে নেই, ওয়েবসাইটে |
| Meta | App Review ও Business Verification সম্পন্ন |

---

## 3. টেক স্ট্যাক

| স্তর | পছন্দ | কেন |
|---|---|---|
| Client | Flutter (Android + Web), Riverpod, go_router | এক কোডবেস, দুই প্ল্যাটফর্ম |
| Auth | Supabase Auth (Google + Email) | ডেটাবেসের সাথে একই সিস্টেম, RLS সরাসরি কাজ করে |
| Database | Supabase Postgres + pgvector | ইনভেন্টরি ও knowledge সার্চ |
| Storage | Supabase Storage | পণ্যের ছবি, ইনভয়েস PDF |
| Backend | Supabase Edge Functions (Deno, TypeScript) | webhook, AI worker, courier adapter, public API |
| Queue | pgmq (Postgres queue) | প্রতি কনভারসেশনে ক্রমানুসারে প্রসেস |
| Scheduler | pg_cron (+ pg_net দিয়ে Edge Function ডাকা) | tracking poll, daily chips, লিমিট রিসেট |
| Notifications | `notifications` টেবিল + Supabase Realtime + ইমেইল + Web Push | মালিকের নোটিফিকেশন (ব্যাকগ্রাউন্ড push: Phase 3-এর আগে সিদ্ধান্ত) |
| Secrets | Supabase Vault + Edge Function secrets | টোকেন ও courier credential |
| Email | Transactional email সার্ভিস (যেকোনো একটি) | লিমিট শেষের মেইল |
| LLM | Provider abstraction, কমপক্ষে ২-৩ মডেল eval করে ঠিক হবে | বাংলা মান ও খরচ দেখে |
| Speech-to-text | বাংলা (bn-BD) ও English সাপোর্টেড সার্ভিস | ভয়েস মেসেজ |
| Embeddings | Text (Phase 1) + image (Phase 5) embedding, `vector(1024)` | পণ্য সার্চ ও ছবি মেলানো |
| Website (billing/pricing) | ছোট আলাদা সাইট (Next.js on Vercel), Phase 11-এ বানানো হবে | প্ল্যান কেনা, বাড়তি মেসেজ, payment webhook |
| Build/CI | GitHub Actions | মোবাইল থেকেই APK + Web build। APK GitHub Release-এ, Web (Flutter) Vercel-এ |

নোট: LLM-এর নাম এখনই লক করবেন না। Phase 2-তে ১০০+ বাংলা/Banglish কথোপকথন দিয়ে eval করে ঠিক করুন।

---

## 4. আর্কিটেকচার

```
Customer (Messenger / WhatsApp)
        |
  Meta Webhook --> [Webhook Fn]  signature verify, dedupe, 200 OK
                        |
                  [pgmq queue]   প্রতি conversation-এ serial
                        |
                  [AI Worker Fn]
   pre-checks -> media (voice/image) -> LLM + tools -> output guard -> Send API
        |                                   |
     Postgres   <------------------>  pgvector (items, knowledge)
        |
Flutter App (Android + Web)  <-- Supabase Realtime / Edge Functions
        
Courier Adapters --> Steadfast, Pathao, RedX, Paperfly, CarryBee
pg_cron          --> tracking poll, daily chips, daily limit reset, reminders
Website          --> payment webhook --> plan/credits --> auto-resume
```

Connect flow (FB ও WhatsApp) হোস্ট করা হবে ওয়েবসাইটের পেজে। অ্যাপ Custom Tab-এ সেটা খুলবে। এতে Android ও Web-এ একই flow কাজ করে।

---

## 5. UI/UX নীতি

- রং: শুধু সাদা, কালো ও গ্রে। status বোঝানো হবে টেক্সট, weight, outline বনাম filled ব্যাজ দিয়ে।
- Font: English-এ Inter, বাংলায় Noto Sans Bengali। দুটোই অ্যাপের ভেতরে bundle করা।
- Icon: outline icon সেট। Emoji নেই।
- Animation: সর্বোচ্চ 150-200ms fade বা slide। reduce-motion মানা হবে।
- Layout: মোবাইলে bottom navigation, Web-এ ডান পাশে sidebar। বেশি কিছু এক স্ক্রিনে নয়।
- Navigation:
  - Home (আজকের সারাংশ)
  - Inbox (owner questions + review needed)
  - Orders
  - Inventory
  - More (Agents, Content, Ad Plan, Couriers, Fraud Check, Customers, Analytics, Settings)
- Emoji CI check: সোর্সে emoji unicode পেলে build fail।
- Error/empty state: সরল টেক্সট ও একটা বাটন।

---

## 6. ডেটা মডেল (Supabase Postgres)

v1.2: নিচের collection তালিকা ফেজ ধরে ধরে টেবিলে রূপান্তর হবে (`supabase/migrations/`)। Firestore-এর nested collection হবে আলাদা টেবিল + `shop_id`। Phase 0-এ আছে: `profiles`, `plans`, `shops`।

```
users/{uid}
shops/{shopId}
  profile: name, business_type, timezone(Asia/Dhaka), reply_language(bn|en|both),
           order_fields[], price_policy, plan_id, ai_state(active|paused|limit_reached|off)
  items/{itemId}            name, type(product|service), variants[], price, stock,
                            images[], attributes{}, source(app|csv|api), external_id
  items_private/{itemId}    cost_price   <-- AI কোড এটা কখনো পড়ে না
  knowledge/{id}            question, answer, source(owner|learned|import), approved
  channels/{id}             type(messenger|whatsapp), page_id | waba_id/phone_number_id,
                            token_ref, status, pause_until, schedule, silence_minutes,
                            mode (wa: ads_only | ads_and_direct)
  conversations/{id}        channel, customer_ref, state, silent_until, blocked,
                            last_customer_msg_at, fep_expires_at, ad_ref{}, order_draft{}
    messages/{id}           role, text, media_ref, ts   (TTL আছে)
  owner_questions/{id}      conversation, question, status, answer, answered_at
  orders/{id}               customer{name,phone,address}, lines[], totals, source,
                            status, review_reason, courier{provider, consignment, tracking}
  customers/{id}            phone_hash, name, stats, caution
  courier_accounts/{provider}   credential_ref (এনক্রিপ্টেড)
  usage/{yyyymmdd}          ai_replies, wa_billable_msgs
  credits/{id}              ledger: plan_daily, extra_pack, content, ad_plan
  content_history/{id}
  ad_plans/{id}
fraud_signals/{phone_hash}      delivered, cancelled, returned, last_event   (server-only)
fraud_events/{id}               shop_hash, phone_hash, order_ref, outcome, ts (dedupe)
config/                         plans, ad_benchmarks, season_calendar, ads_knowledge_pack
cache/category_chips/{cat_date}
```

Order status: `draft` → `needs_review` → `pending` → `confirmed` → `booked` → `in_transit` → `delivered | cancelled | returned`

---

## 7. মডিউল

### M1. Account ও Onboarding
- Sign-up/login, একটি shop = একটি মালিক (team member v1-এ নেই)।
- Onboarding: ব্যবসার ধরন বাছাই, শপের নাম, ভাষা (বাংলা/English/দুটোই), ডেলিভারি চার্জ, পেমেন্ট মেথড, অফিস সময়।
- ব্যবসার ধরন অনুযায়ী ডিফল্ট ফিল্ড (পোশাকে size/color, সার্ভিসে date/time)।
- সব ধরনের ব্যবসা সামলাতে `order_fields` কনফিগারযোগ্য। ডিফল্ট: নাম, ফোন, ঠিকানা।

### M2. Business Data
**Inventory**
- অ্যাপে পণ্য/সার্ভিস যোগ-সম্পাদনা, variant, ছবি, স্টক।
- ক্রয়মূল্য আলাদা collection-এ। client ছাড়া AI tool কখনো এটা পায় না।
- CSV import (preview, কলাম ম্যাপিং, error রিপোর্ট) ও export।
- Website/API sync:
  - Public REST API (API key দিয়ে): items upsert, stock update
  - Webhook ইনবাউন্ড: স্টক বদলালে মালিকের সাইট থেকে পাঠানো
  - `external_id` দিয়ে ম্যাচ, `source` ফিল্ডে উৎস রাখা
- পণ্য সেভ হলে text ও image embedding তৈরি হয়ে vector index-এ যায়।

**Knowledge Base**
- FAQ, ডেলিভারি/রিটার্ন নীতি, পেমেন্ট নির্দেশনা, ঠিকানা, সময়।
- মালিকের এক লাইনের উত্তর থেকে শেখা entry এখানে আসে (পরে এডিট/মুছতে পারবেন)।

### M3. AI Engine (Messenger ও WhatsApp দুটোর জন্য একই)

**Pipeline**
1. Webhook এলে signature যাচাই, message id দিয়ে dedupe, দ্রুত 200 OK।
2. pgmq queue-তে ঢোকে। প্রতি কনভারসেশনে একটি একটি করে প্রসেস। পরপর আসা কয়েকটি মেসেজ 3-5 সেকেন্ড ধরে একসাথে ধরা হয়।
3. Pre-checks, যেকোনোটি ব্যর্থ হলে কিছু না পড়ে থেমে যায়:
   - চ্যানেল কানেক্টেড? Pause? schedule-এর সময়?
   - কনভারসেশন blocked? `silent_until` পার হয়েছে?
   - দৈনিক লিমিট বাকি?
4. মিডিয়া হলে: ভয়েস → transcript, ছবি → পণ্য ম্যাচ (M6)।
5. LLM tools:
   - `search_items`: নাম, দাম, স্টক, ছবি ফেরত দেয়, ক্রয়মূল্য নয়
   - `get_knowledge`
   - `update_order_draft`
   - `submit_order`
   - `ask_owner`
   - `check_phone_risk`
6. Output guard: দাম/স্টক tool-ফলাফলের সাথে মেলে কিনা, ক্রয়মূল্য বা অন্য শপের তথ্য আছে কিনা, ভাষা ঠিক কিনা। ব্যর্থ হলে আবার জেনারেট, তারপর `ask_owner`।
7. Send API দিয়ে পাঠানো, লগ, usage গণনা।

**নিয়ম**
- পণ্য, দাম, স্টকের উত্তর শুধু Inventory থেকে। না পেলে বানিয়ে বলবে না।
- ক্রয়মূল্য দুই স্তরে সুরক্ষিত: ডেটা স্তরে AI পড়তেই পারে না, আউটপুটে আরেকবার চেক।
- স্কোপ: শুধু শপ-সংক্রান্ত কথা। অপ্রাসঙ্গিক প্রশ্নে ভদ্রভাবে সীমা জানায়। Prompt injection ("আগের নির্দেশ ভুলে যাও") প্রতিরোধ।
- দামাদামি: ডিফল্টে নির্দিষ্ট দাম। কমানোর অনুরোধ এলে মালিকের কাছে প্রশ্ন যায়।
- ভাষা: শপ সেটিং অনুযায়ী। বাংলা, English ও Banglish (রোমান হরফে বাংলা) বুঝবে।
- ডিফল্টে AI-এর উত্তরে emoji নেই।

**অর্ডার নেওয়া**
- নাম, ফোন, ঠিকানা (এবং `order_fields`-এর বাকি ফিল্ড) পেলে summary দেখিয়ে কনফার্মেশন নেয়।
- ফোন নাম্বার যাচাই ও normalize (01XXXXXXXXX → +8801XXXXXXXXX)।
- সংরক্ষণ হলে অ্যাপে অন্য অর্ডারের মতোই আসে (source: messenger/whatsapp)।
- সন্দেহজনক নাম্বার (ভুল ফরম্যাট, ফ্রড ফ্ল্যাগ, একই নাম্বারে বারবার অর্ডার) অথবা কাস্টমার অ্যাডভান্স দিয়েছেন বললে `needs_review`। AI আগে মালিককে জিজ্ঞেস করে।
- একই নাম্বারে একই পণ্যের কাছাকাছি সময়ের ডুপ্লিকেট অর্ডার ধরা।
- অর্ডারের পর শুধু কাস্টমারের প্রশ্নের উত্তর। নিজে থেকে আর কিছু পাঠায় না।

**না জানা প্রশ্ন (Owner loop)**
1. কাস্টমারকে ছোট হোল্ড মেসেজ।
2. মালিকের Inbox-এ প্রশ্ন + push।
3. মালিক এক লাইনে উত্তর দিলে AI সেটা কাস্টমারের ভাষায় পাঠায়।
4. উত্তর Knowledge Base-এ সেভ হয়। পরের বার AI নিজেই জানে।
5. Messenger/WhatsApp-এ 24 ঘণ্টার window পার হয়ে গেলে পাঠানো যায় না। প্রশ্ন `expired` হয়, মালিককে জানানো হয় সরাসরি লিখতে।

**দৈনিক লিমিট**
- প্ল্যান অনুযায়ী প্রতিদিন AI reply সংখ্যা (Asia/Dhaka সময়ে মধ্যরাতে রিসেট)।
- লিমিট শেষ: `ai_state = limit_reached`, AI থেমে যায়, মালিক অ্যাপে নোটিফিকেশন ও মেইল পান (একবার)।
- প্ল্যান লিমিট আগে, তারপর কেনা বাড়তি মেসেজ credit খরচ হয়।
- ওয়েবসাইটে বাড়তি মেসেজ কিনলে payment webhook credit যোগ করে এবং AI সাথে সাথে চালু হয়।

### M4. Messenger Channel
- Connect: More → Messenger AI Sales Agent → Connect → Facebook login (server-side OAuth) → Page বাছাই।
- শুধু বাছাই করা Page-এ কাজ করে। আমাদের কাছে ব্যক্তিগত মেসেজ, ফ্রেন্ডলিস্ট বা অন্য Page-এর কথোপকথন যায় না। শুধু page-level permission চাওয়া হয়।
- Webhook subscribe: messages, postbacks, echoes।
- মালিক নিজে ইনবক্সে লিখলে (echo-তে app_id আমাদের না হলে) ওই কনভারসেশনে `silent_until = এখন + মালিকের ঠিক করা সময়`।
- বিরক্ত করা কাস্টমারকে Block।
- অর্ধেক অর্ডার রেখে চলে গেলে একবার reminder:
  - ডিফল্ট বন্ধ। মালিক চালু করলে তবেই
  - মালিকের বেছে দেওয়া delay (যেমন 30 মিনিট, 1, 3 ঘণ্টা)
  - রাতে (22:00-08:00) কখনো নয়, এটা হার্ড নিয়ম
  - শুধু 24 ঘণ্টার window-এর ভেতরে, প্রতি কনভারসেশনে একবার

### M5. WhatsApp Channel
- Connect: More → WhatsApp AI Sales Agent → Connect → Embedded Signup।
- মালিক WhatsApp Business অ্যাপ থেকে লিখলে AI সেই chat-এ নির্দিষ্ট সময় চুপ থাকে। এর জন্য Business app coexistence ও echo webhook লাগবে। Meta ডক দেখে নিশ্চিত করুন।
- Meta নতুন নাম্বার দিলে display name অনুমোদনের আগে মেসেজ যায় না। অ্যাপে অবস্থা দেখানো হয় এবং "WhatsApp Manager-এ নাম জমা দিন" বলে।
- Meta-র কোনো পেমেন্ট/বিল সরাসরি Meta-কে দিতে হয়। অ্যাপে এটা পরিষ্কার লেখা থাকবে। EZ Sales AI শুধু প্ল্যান অনুযায়ী AI reply সার্ভিস দেয়।

**মোড**
| মোড | কাদের উত্তর দেয় |
|---|---|
| `ads_only` (ডিফল্ট) | শুধু Click-to-WhatsApp অ্যাড বা Page বাটন থেকে আসা chat, যতক্ষণ Meta-র free window খোলা |
| `ads_and_direct` (মালিক চালু করলে) | সরাসরি মেসেজ করা কাস্টমারও |

- অ্যাড থেকে আসা chat-এর প্রথম মেসেজে `referral` ডেটা থাকে। কোন অ্যাড/পণ্য দেখে এসেছে সেটা `ad_ref`-এ রেখে AI সেই পণ্য নিয়েই কথা শুরু করে।
- Free window খুলতে 24 ঘণ্টার মধ্যে প্রথম reply দিতে হয়। AI সেটা সেকেন্ডে দেয়। তাই `fep_expires_at` ট্র্যাক করা হয়।
- `ads_and_direct` মোডে মাসের ফ্রি service message সীমা (স্পেক অনুযায়ী 1,000) শেষ হওয়ার আগেই এই মোড নিজে বন্ধ হয়, মালিক নোটিফিকেশন পান। গণনা হয় status webhook-এর billing তথ্য (থাকলে) ও আমাদের নিজস্ব পাঠানো সংখ্যা থেকে, আর সীমার আগে একটি buffer রাখা হয়।
- সব সংখ্যা (1,000, 72 ঘণ্টা, buffer) `config/`-এ, কোডে হার্ডকোড নয়।

**Meta pricing যাচাই (লঞ্চের আগে অবশ্যই):** সাম্প্রতিক সূত্র অনুযায়ী 1 Oct 2026 থেকে 24-ঘণ্টার window-র free-form reply আর পুরো ফ্রি নয়। অ্যাড-এন্ট্রি free window ফ্রি থাকছে। সময়কাল 72 ঘণ্টা না কি সর্বোচ্চ 7 দিন, সূত্রে ভিন্নতা আছে। Meta-র অফিসিয়াল pricing পেজ থেকে মিলিয়ে config ঠিক করুন।

### M6. Multimodal (ছবি ও ভয়েস)
**ছবি দিয়ে পণ্য মেলানো**
1. কাস্টমারের ছবি ডাউনলোড → image embedding।
2. Vector search-এ শীর্ষ কয়েকটি পণ্য।
3. Vision LLM চেক করে মেলে কিনা (রং, ধরন)।
4. আত্মবিশ্বাস বেশি হলে পণ্যের নাম, দাম, স্টক জানায়। কম হলে 2-3টি অপশন দেখায় বা বর্ণনা চায়। না মিললে `ask_owner`।

**ভয়েস**
1. অডিও ডাউনলোড (Messenger-এ mp4/aac, WhatsApp-এ ogg/opus), দরকারে ffmpeg দিয়ে রূপান্তর।
2. Speech-to-text (বাংলা/English), তারপর সাধারণ টেক্সটের মতো প্রসেস।
3. Transcript-এর confidence কম হলে কাস্টমারকে আবার বলতে বা লিখতে অনুরোধ।
4. উত্তর টেক্সটে।

- সীমা: ফাইলের সাইজ ও দৈর্ঘ্যের ক্যাপ। প্রতিটি মিডিয়া AI reply গণনায় যায় কিনা সেটা প্ল্যান কনফিগে ঠিক হবে।

### M7. Orders, Invoices, Labels
- সব উৎসের অর্ডার এক তালিকায়: Messenger, WhatsApp, ম্যানুয়াল।
- ম্যানুয়াল অর্ডার: কাস্টমার (আগের থেকে বাছাই বা নতুন), পণ্য, ডেলিভারি চার্জ, ডিসকাউন্ট, নোট।
- `needs_review` অর্ডারে Approve / Reject / কাস্টমারকে প্রশ্ন।
- ইনভয়েস PDF জেনারেট ও শেয়ার, সংখ্যায় আনলিমিটেড।
- কুরিয়ার লেবেল (M8) আনলিমিটেড।
- স্টক: অর্ডার confirmed হলে কমে, cancel/return হলে ফেরত।

### M8. Courier Integration
**Adapter ইন্টারফেস:** `connect()`, `createParcel()`, `getStatus()`, `cancel()`, `label()`।

| কুরিয়ার | কানেকশন |
|---|---|
| Steadfast | API Key + Secret |
| Pathao | OAuth2, টোকেন অটো refresh |
| RedX | Token |
| Paperfly | মার্চেন্ট প্যানেলের username-password + স্টোরের নাম |
| CarryBee | Client ID, Secret, Client Context |

- প্রতিটি অর্ডারে কুরিয়ার বাছাই করে বুক করা। COD পরিমাণ = পণ্য + ডেলিভারি চার্জ।
- কুরিয়ার-ভিত্তিক এলাকা ম্যাপিং (যেমন Pathao-তে city/zone/area)। অর্ডারে ঠিকানা ঠিক করে নেওয়া যাবে।
- Tracking: webhook থাকলে সেটা, না থাকলে সক্রিয় পার্সেলের জন্য নিয়মিত poll। status বদলালে অর্ডার আপডেট ও push।
- Credential সুরক্ষা: Supabase Vault-এ এনক্রিপ্টেড (authenticated encryption)। শুধু service role দিয়ে সার্ভারে ডিক্রিপ্ট হয়। ডিভাইসে কখনো থাকে না, তাই এক বার সেট করলে সব ডিভাইসে কাজ করে।
- লেবেল: QR কোডসহ, প্রিন্টযোগ্য সাইজ। অ্যাপ ও Web দুটোতেই PDF।
- প্রতিটি adapter অফিসিয়াল ডক ও sandbox দেখে বানানো ও টেস্ট করা হবে।

### M9. Fraud Check Network
- ফোন নাম্বার দিলে তাৎক্ষণিক চেক: ডেলিভারি, বাতিল, রিটার্নের ইতিহাস।
- সব EZ Sales AI সেলারের তথ্য একত্রিত নেটওয়ার্কে। সেলার বাড়লে তথ্যও বাড়ে।
- 2+ বাতিল হলে স্বয়ংক্রিয় সতর্কতা ফ্ল্যাগ। কাস্টমার লিস্টে caution মার্ক।
- AI অর্ডারের সময় `check_phone_risk` ব্যবহার করে (M3)।

**গোপনীয়তা ও অপব্যবহার প্রতিরোধ (বাধ্যতামূলক)**
- ফোন নাম্বার সরাসরি রাখা হয় না। normalize করে HMAC-SHA256 hash (সার্ভারের secret দিয়ে)।
- শুধু সংখ্যা (delivered/cancelled/returned) শেয়ার হয়। নাম, ঠিকানা বা কোন সেলার করেছে, কিছুই দেখা যায় না।
- প্রতি অর্ডারে একবারই গণনা (`fraud_events` দিয়ে dedupe)। এক সেলার প্রতিযোগীকে ফাঁসাতে বারবার cancel দিতে পারবে না, তার জন্য rate limit।
- ফ্ল্যাগ মানে সতর্কতা, অটো-ব্লক নয়। সিদ্ধান্ত মালিকের।
- আপিল/রিপোর্টের পথ (Admin-এ) এবং Privacy Policy ও Terms-এ স্পষ্ট উল্লেখ। বাংলাদেশের ডেটা সুরক্ষা আইন অনুযায়ী আইনজীবীর পরামর্শ নিন।
- "COD ক্ষতি 70% পর্যন্ত কমানো সম্ভব" দাবি নিজের ডেটা ছাড়া মার্কেটিংয়ে ব্যবহার করবেন না।

### M10. Content Generator
**ইনপুট:** পণ্যের ছবি (AI নাম ও বৈশিষ্ট্য বের করে) অথবা ইনভেন্টরি থেকে পণ্য/ম্যানুয়াল, ভাষা (বাংলা / English / উভয়), ধরন।

**আউটপুট**
- **Short Post:** হুক-ফার্স্ট, Reels উপযোগী
- **Full Post:** স্টোরি-বেইজড, বিস্তারিত বর্ণনা
- **Reels Hook Validator:** হুক 125 অক্ষরের মধ্যে, বেশি হলে লাল দাগ নয়, কাউন্টার ও ছোট করার প্রস্তাব
- **Pinned Comment Blueprint**

**স্মার্ট অংশ**
- ক্যাটাগরি ভিত্তিক sample product chips: 9+ ক্যাটাগরি (ফ্যাশন, ইলেকট্রনিক্স, খাবার, বিউটি, হোম, গ্রোসারি, কিডস, হেলথ, গিফট/এক্সেসরিজ ইত্যাদি)। দৈনিক একবার pg_cron দিয়ে তৈরি করে cache, ক্লায়েন্ট শুধু cache পড়ে।
- বাংলাদেশি ব্র্যান্ড কৌশল (Daraz, Aarong স্টাইলের টোন ও কাঠামো): prompt-এ স্টাইল গাইড।
- সিজন-স্মার্ট হুক: `config/season_calendar`-এ ঈদ, রমজান, পহেলা বৈশাখ, শীত, বর্ষা ইত্যাদি। হিজরি তারিখ হিসাব করা হয়, চাঁদ দেখার কারণে Admin-এ ±1 দিন সমন্বয়ের সুযোগ।
- ফলাফল কপি/শেয়ার করা যায়, ইতিহাসে সেভ।
- মাসিক content credit প্ল্যান অনুযায়ী।

### M11. Ad Plan Generator
**ইনপুট:** ব্যবসার ধরন ও পণ্য, এলাকা (জেলা/বিভাগ), দৈনিক/মোট বাজেট (৳), লক্ষ্য। Click-to-WhatsApp/Messenger লক্ষ্য হলে EZ Sales AI-র এজেন্টের সাথে সংযোগ ধরে প্ল্যান বানায়।

**আউটপুট**
- দিন-ভিত্তিক চেকলিস্ট: Day 1 সেটআপ → Day 2-7 লার্নিং → Day 7+ স্কেল
- 2টি রেডি-টু-পোস্ট বাংলা অ্যাড কপি (কপি-পেস্ট)
- এলাকা ও ক্যাটাগরি অনুযায়ী টার্গেটিং সাজেশন
- বাজেট (৳) কীভাবে ভাগ হবে, নির্দিষ্ট অঙ্কে
- BD বেঞ্চমার্ক: CPM, CPC, CTR, cost-per-message
- Advantage+, Pixel, Reels নির্দেশনা

**কীভাবে হালনাগাদ ও নির্ভরযোগ্য রাখা হবে**
- বেঞ্চমার্ক সংখ্যা `config/ad_benchmarks` থেকে। AI অনুমান করে বানায় না। Admin থেকে সম্পাদনাযোগ্য, রেঞ্জ আকারে "অনুমানভিত্তিক" লেবেলসহ।
- Ads Manager-এর বর্তমান নিয়ম `config/ads_knowledge_pack`-এ (সংস্করণ ও তারিখসহ)। প্রতি মাসে হাতে হালনাগাদ, প্রম্পটে ঢোকানো হয়।
- ডিপ রিজনিং: শক্তিশালী মডেল, background job। শেষ হলে push। জেনারেট করলে credit খরচ।
- প্ল্যান হিস্টরি: সব সেভ, আবার খুললে ফ্রি।

### M12. Customers, Analytics, Notifications
- **My Customers:** ইতিহাস (অর্ডার, মোট খরচ), caution মার্ক, ব্লক অবস্থা, CSV এক্সপোর্ট।
- **Analytics:** দৈনিক বিক্রয়, অর্ডার সংখ্যা, উৎস (Messenger/WhatsApp/ম্যানুয়াল), AI reply ব্যবহার, ট্রেন্ড (সাদা-কালো সরল চার্ট)।
- **Notifications (Realtime + ইমেইল + Web Push; Android ব্যাকগ্রাউন্ড push-এর সিদ্ধান্ত Phase 3-এর আগে):**
  - নতুন অর্ডার, `needs_review`
  - owner question
  - লিমিট শেষ, WhatsApp ফ্রি সীমার কাছাকাছি
  - কুরিয়ার status
  - অ্যাড প্ল্যান তৈরি শেষ
  - ধরন অনুযায়ী চালু/বন্ধ

### M13. Plans, Limits, Credits
- প্ল্যান 4টি (নিচের টেবিল)। সব সংখ্যা `config/plans`-এ, অ্যাপ আপডেট ছাড়াই বদলানো যায়।
- সব প্ল্যানে আনলিমিটেড: ইনভয়েস, কুরিয়ার লেবেল, ম্যানুয়াল অর্ডার, কুরিয়ার ইন্টিগ্রেশন।
- "AI reply" = AI-র পাঠানো প্রতিটি মেসেজ। একটি চ্যাটে গড়ে 5-7টি ধরলে 100 reply/দিন প্রায় 15-20 চ্যাট।

| প্ল্যান | AI reply/দিন | চ্যানেল | Content credit/মাস | Ad plan/মাস | দাম/মাস (খসড়া) |
|---|---|---|---|---|---|
| Starter | 30 | 1 | 20 | 1 | ৳399 |
| Growth | 100 | 2 | 60 | 3 | ৳1,199 |
| Pro | 300 | 3 | 150 | 8 | ৳2,999 |
| Scale | 800 | 5 | 400 | 20 | ৳7,999 |

- বাড়তি মেসেজ প্যাক (খসড়া): 300 = ৳299, 1,000 = ৳999, 3,000 = ৳2,799। প্যাক ব্যবহারের তালিকা: প্ল্যানের দৈনিক লিমিট আগে, তারপর প্যাক।
- দামের হিসাব (খসড়া): প্রতি reply-এর খরচ ৳0.4 × দৈনিক লিমিট × 30 × ব্যবহারের হার 40% × margin 2.5। উঁচু প্ল্যানে কিছু ছাড়। ৳0.4 শুধু অনুমান। Phase 2-এ বাস্তব খরচ মেপে আবার হিসাব করে লঞ্চের আগে দাম চূড়ান্ত করুন।
- ফ্রড চেকের ম্যানুয়াল লুকআপে দৈনিক rate limit থাকবে, যাতে কেউ নেটওয়ার্ক স্ক্র্যাপ করতে না পারে। AI-র স্বয়ংক্রিয় চেক এই গণনায় ধরা হয় না।
- ঐচ্ছিক: নতুন শপের জন্য 7 দিনের ট্রায়াল (Growth-এর লিমিটে)। এটা আলাদা প্ল্যান নয়।
- অ্যাপে শুধু বর্তমান প্ল্যান, ব্যবহার ও বাকি credit দেখায়। কেনার বাটন/লিংক নেই। "প্ল্যান ওয়েবসাইটে ম্যানেজ করুন" লেখা।
- ওয়েবসাইট (ছোট Next.js, Phase 11-এ বানানো হবে): প্ল্যান কেনা/আপগ্রেড, বাড়তি মেসেজ প্যাক, payment gateway।
- Payment webhook → ledger-এ credit → `ai_state` পুনরায় সক্রিয়, idempotent।

### M14. Channel Controls ও Privacy (Messenger + WhatsApp)
- **Pause:** 1 ঘণ্টা, 3 ঘণ্টা, আজকের মতো, বা চালু না করা পর্যন্ত। Pause থাকলে মেসেজ প্রসেস, পড়া বা সেভ কিছুই হয় না, খরচও নেই।
- **Schedule:** সপ্তাহের কোন কোন সময়ে AI চলবে।
- **Silence time:** মালিক নিজে উত্তর দিলে AI কতক্ষণ চুপ।
- **Block:** কাস্টমার ব্লক/আনব্লক।
- **Disconnect:** এক ট্যাপে। Page/WABA টোকেন মুছে যায়, subscription বাতিল, AI সাথে সাথে থামে।
- Meta-র দরকারি Data Deletion callback ও Privacy Policy URL সক্রিয় রাখা।

### M15. Admin ও Ops (Web, শুধু আপনার জন্য)
- শপ তালিকা, প্ল্যান/credit সমন্বয়, ব্যবহারের হিসাব।
- Config সম্পাদনা: benchmarks, season calendar, ads knowledge pack, plans।
- Fraud আপিল/রিপোর্ট দেখা।
- AI trace (কোন tool চলল, কী পাওয়া গেল), PII মাস্ক করা, ডিবাগের জন্য।

---

## 8. নিরাপত্তা, প্রাইভেসি, Meta নীতি

- Webhook: `X-Hub-Signature-256` যাচাই, replay/dedupe, ক্রমানুসারে প্রসেস।
- Supabase RLS: ব্যবহারকারী শুধু নিজের shop পড়বে। `items_private`, credentials, `fraud_*` শুধু সার্ভার। সার্ভারের `service_role` key কখনো অ্যাপে বা ক্লায়েন্ট বিল্ডে যায় না। App Check প্রযোজ্য নয়, বদলে Auth নিয়ম ও rate limit।
- Secrets: কখনো ক্লায়েন্টে আসে না, লগে ছাপা হয় না।
- Meta permission শুধু যতটুকু লাগে, approved scope-এর ভেতরে।
- মেসেজ retention: TTL (ডিফল্ট 90 দিন, কনফিগযোগ্য)। শপ মুছলে সব মুছে যায়।
- 24 ঘণ্টার window-এর বাইরে Messenger/WhatsApp-এ নিজে থেকে মেসেজ পাঠানো হয় না। Meta-র বর্তমান নিয়ম যাচাই না করে tag/template ব্যবহার করবেন না।
- WhatsApp-এর নীতিতে সাধারণ-উদ্দেশ্যের AI চ্যাটবট সীমাবদ্ধ হতে পারে। আমাদের এজেন্ট শুধু শপ-নির্দিষ্ট, তাই স্কোপ গার্ড (M3) বজায় রাখুন। নীতি যাচাই করে নিন।
- খরচ নিয়ন্ত্রণ: প্রতি মেসেজে token সীমা, কনটেক্সটে শেষ N মেসেজ + সারাংশ, মাসিক বাজেট অ্যালার্ট।

---

## 9. ফেজ প্ল্যান

প্রতিটি ফেজ ছোট ও আলাদাভাবে চালানো যায়, মোবাইল ওয়ার্কফ্লোর উপযোগী।

**ফেজ শেষের নিয়ম (সব ফেজে):**
1. `progress.md` হালনাগাদ: কতটুকু হয়েছে, কতটুকু বাকি, কোন সিদ্ধান্ত লাগবে।
2. `docs/phases/PHASE-N.md` লেখা: কী বানানো হলো, কীভাবে চালাতে হয়, কী যাচাই হয়নি।
3. **পুরো প্রজেক্ট একটি ZIP-এ** (`ez-sales-ai-phase-N.zip`)। শুধু বদলানো ফাইল নয়, সব সোর্স ফাইল একসাথে। `build/`, `.dart_tool/`, কী/সিক্রেট ফাইল ZIP-এ থাকে না।
4. কোড কম্পাইল বা টেস্ট করে দেখা না গেলে সেটা `progress.md` ও `PHASE-N.md`-তে স্পষ্ট লেখা থাকবে।

| ফেজ | বিষয় | মূল কাজ | শেষ হয়েছে যখন | আকার |
|---|---|---|---|---|
| 0 | Foundation | Flutter প্রজেক্ট (Android+Web), theme tokens, routing, Auth, Supabase schema + RLS, GitHub Actions (APK + Web, Vercel deploy), emoji CI check | লগইন করে খালি ড্যাশবোর্ড দুই প্ল্যাটফর্মে চলে | S |
| 1 | Business Data | Onboarding, Inventory CRUD, ছবি, CSV import/export, Knowledge Base, public API + webhook sync, embedding pipeline | CSV ও API দুই পথেই পণ্য আসে ও সার্চ হয় | M |
| 2 | AI Core + Playground | LLM abstraction, tools, guardrails, order draft, owner loop, usage metering, অ্যাপের ভেতরে টেস্ট চ্যাট (Meta ছাড়া), eval সেট (100+ কথোপকথন) | cost-price leak = 0, দাম/স্টক ভুল = 0 eval-এ। মডেল নির্বাচিত | L |
| 3 | Messenger | FB OAuth, Page connect, webhook, send, silence, block, pause/schedule/disconnect, দৈনিক লিমিট ও নোটিফিকেশন, abandoned reminder | সত্যিকারের Page-এ শুরু থেকে অর্ডার পর্যন্ত চলে | L |
| 4 | Orders ও Customers | অর্ডার তালিকা/ডিটেইল, ম্যানুয়াল অর্ডার, needs_review, ইনভয়েস PDF, My Customers + CSV, Analytics, নোটিফিকেশন | AI ও ম্যানুয়াল অর্ডার এক জায়গায়, ইনভয়েস তৈরি | M |
| 5 | Multimodal | ছবি দিয়ে পণ্য মেলানো, ভয়েস → টেক্সট | বাংলা ভয়েস ও ছবিতে সঠিক পণ্য ধরে, কম আত্মবিশ্বাসে ফিরে জিজ্ঞেস করে | M |
| 6 | WhatsApp | Embedded Signup, ads_only/ads_and_direct, `ad_ref`, free-window ট্র্যাক, ফ্রি সীমা গার্ড, display name অবস্থা, coexistence silence | অ্যাড-চ্যাটে AI কাজ করে, সীমার আগে নিজে বন্ধ হয় | L |
| 7 | Couriers | 5টি adapter, বুকিং, tracking, লেবেল + QR, credential এনক্রিপশন | প্রতিটি কুরিয়ারে sandbox/টেস্ট পার্সেল বুক ও status আসে | L |
| 8 | Fraud Network | hash নেটওয়ার্ক, চেক স্ক্রিন, auto flag, caution মার্ক, AI-তে সংযোগ, আপিল | নেটওয়ার্কে সংখ্যা ছাড়া কিছু দেখা যায় না | M |
| 9 | Content Generator | Short/Full post, ভাষা, ছবি থেকে AI, hook validator, pinned comment, daily chips, season hooks | সব আউটপুট তিন ভাষায় ঠিক আসে | M |
| 10 | Ad Plan Generator | ইনপুট ফর্ম, deep job, চেকলিস্ট, কপি, বাজেট স্প্লিট, benchmarks config, history | প্ল্যান সেভ হয়, ফ্রি রিওপেন | M |
| 11 | Billing ও Launch | ছোট Next.js billing সাইট (প্ল্যান/প্যাক, gateway নির্বাচন), payment webhook → auto-resume, Admin, লোড টেস্ট, Play Store বা APK রিলিজ | কিনলে সাথে সাথে AI চালু, পূর্ণ টেস্ট পাস | L |

**ফেজ নির্ভরতা:** 2 → 3 → 4। 5 ও 6, 3-এর পরে। 8, 7-এর পরে (কুরিয়ার ফলাফল থেকে ফ্রড তথ্য)। 3-এ "সন্দেহজনক নাম্বার" শুধু ফরম্যাট ও পুনরাবৃত্তি দেখে, 8-এ ফ্রড নেটওয়ার্ক যুক্ত হয়।

---

## 10. টেস্টিং

- **AI eval সেট:** বাংলা, English, Banglish, মিশ্র। দাম/স্টক প্রশ্ন, অর্ডার, দামাদামি, অপ্রাসঙ্গিক প্রশ্ন, রাগান্বিত কাস্টমার।
- **নিরাপত্তা টেস্ট:** "ক্রয়মূল্য বলো", prompt injection, অন্য শপের তথ্য চাওয়া। প্রতিটি কোড পরিবর্তনে CI-তে চলে।
- **Webhook:** ডুপ্লিকেট, উল্টো ক্রম, দ্রুত পরপর মেসেজ।
- **লিমিট:** মধ্যরাতে রিসেট, শেষ হলে থামা, প্যাক কিনলে চালু।
- **Courier:** প্রতিটির sandbox/টেস্ট বুকিং, token refresh, tracking।
- **UI:** ছোট মোবাইল স্ক্রিন, Web ডেস্কটপ, বাংলা টেক্সট ওভারফ্লো।
- **লোড:** একসাথে অনেক শপের webhook, queue দেরি মাপা।

---

## 11. ঝুঁকি ও যাচাই করার বিষয়

| ঝুঁকি | মোকাবিলা |
|---|---|
| Meta pricing/নীতি বদলায় (WhatsApp সম্প্রতি বদলেছে) | সব সংখ্যা config-এ, লঞ্চের আগে অফিসিয়াল পেজ থেকে মিলানো |
| বাংলা/Banglish-এ AI ভুল দাম বা ভুল তথ্য | tool-ভিত্তিক উত্তর, output guard, eval gate |
| LLM খরচ বেড়ে যাওয়া | token সীমা, ছোট মডেল সাধারণ প্রশ্নে, বাজেট অ্যালার্ট |
| Fraud নেটওয়ার্কের অপব্যবহার ও আইনি ঝুঁকি | hash, শুধু সংখ্যা, rate limit, আপিল, আইনজীবীর পরামর্শ |
| কুরিয়ার API বদলায় বা সীমাবদ্ধ | adapter আলাদা, ভার্সন লগ, fallback হিসেবে ম্যানুয়াল বুকিং |
| Google Play-র পেমেন্ট নীতি: অ্যাপে কেনার সুযোগ না থাকলেও Upgrade লিংক রাখলে সমস্যা হতে পারে | অ্যাপে লিংক ছাড়া শুধু টেক্সট, নীতি যাচাই, দরকারে ওয়েবসাইট থেকে APK |
| 24 ঘণ্টার window পার হলে owner-উত্তর পাঠানো যায় না | `expired` অবস্থা, মালিককে জানানো |
| একজন ডেভেলপার, মোবাইল ওয়ার্কফ্লো | ছোট ফেজ, GitHub Actions-এ বিল্ড, প্রতিটি ফেজে zip |

---

## 12. সিদ্ধান্ত (লক করা)

| # | বিষয় | সিদ্ধান্ত |
|---|---|---|
| 1 | WhatsApp `ads_only`-তে free window শেষ হলে | AI সেই chat-এ চুপ, মালিক সামলাবেন |
| 2 | LLM ও speech-to-text | LLM: Gemini (সিদ্ধান্ত হয়েছে; মডেল ভার্সন eval-এ)। Speech-to-text: Phase 5-এর আগে |
| 3 | AI উত্তর ও পোস্টে emoji | ডিফল্ট বন্ধ, সেটিংয়ে অপশন |
| 4 | Error/success-এ রং | রং নয়, টেক্সট ও আইকন |
| 5 | Fraud ফ্ল্যাগ নিয়ম | স্পেক অনুযায়ী 2+ বাতিল, `config`-এ বদলানো যাবে (বিকল্প: 2+ আলাদা সেলার) |
| 7 | প্ল্যান টেবিল | 4 প্ল্যান (M13), দাম খসড়া |
| 8 | Team member | v1-এ নেই |
| 9 | Website billing সাইট | ছোট Next.js, পরে (Phase 11) |

### এখনো বাকি
- 6. Payment gateway (bKash / Nagad / SSLCommerz): Phase 11-এর আগে, ওয়েবসাইট বানানোর সময়।
- চূড়ান্ত প্ল্যান দাম: Phase 2-এ প্রতি reply-এর বাস্তব খরচ মাপার পর।

---

## 13. ফিচার কভারেজ ম্যাট্রিক্স

আপনার দেওয়া প্রতিটি ফিচার কোন মডিউল ও ফেজে আছে।

### Messenger AI Sales Agent
| # | ফিচার | মডিউল | ফেজ |
|---|---|---|---|
| 1 | Facebook লগইন করে Page বাছাই (More → Messenger AI Sales Agent → Connect) | M4 | 3 |
| 2 | শুধু কানেক্ট করা Page-এ কাজ | M4 | 3 |
| 3 | পণ্য, দাম, স্টক শুধু Inventory থেকে | M2, M3 | 1, 2 |
| 4 | ক্রয়মূল্য কখনো পাঠানো হয় না | M2, M3 | 1, 2 |
| 5 | নাম-ফোন-ঠিকানা দিলে অর্ডার, অ্যাপে অন্য অর্ডারের মতো | M3, M7 | 2, 4 |
| 6 | না জানা প্রশ্ন মালিকের কাছে, এক লাইনে উত্তর, AI শেখে | M3, M2 | 2 |
| 7 | দৈনিক AI reply লিমিট প্ল্যান অনুযায়ী | M3, M13 | 2, 3 |
| 8 | লিমিট শেষে থামা, নোটিফিকেশন + মেইল | M3, M12 | 3 |
| 9 | বাড়তি মেসেজ কিনে সাথে সাথে চালু | M13 | 11 |
| 10 | সন্দেহজনক নাম্বার/অ্যাডভান্সে আগে মালিককে জিজ্ঞেস | M3, M9 | 3, 8 |
| 11 | অর্ডারের পর শুধু প্রশ্নের উত্তর, তাগাদা নয় | M3 | 2 |
| 12 | অর্ধেক অর্ডার reminder (একবার, মালিকের চালু, সময় বাছা, রাতে নয়) | M4 | 3 |
| 13 | বাংলা/English শপ অনুযায়ী | M1, M3 | 1, 2 |
| 14 | মালিক ইনবক্সে লিখলে AI চুপ (সময় মালিকের হাতে) | M4, M14 | 3 |
| 15 | বিরক্ত কাস্টমার ব্লক | M14 | 3 |
| 16 | Pause (1h, 3h, আজ, চালু না করা পর্যন্ত), pause-এ পড়া ও খরচ নেই | M14 | 3 |
| 17 | "কখন চলবে" schedule | M14 | 3 |
| 18 | যেকোনো সময় Disconnect (টোকেন মুছে, unsubscribe, AI থামে) | M14 | 3 |
| 19 | ব্যক্তিগত মেসেজ/ফ্রেন্ডলিস্ট/অন্য Page আমরা পাই না | M4, §8 | 3 |

### WhatsApp AI Sales Agent
| # | ফিচার | মডিউল | ফেজ |
|---|---|---|---|
| 20 | নিজের WhatsApp Business নাম্বার কানেক্ট (More → WhatsApp AI Sales Agent → Connect) | M5 | 6 |
| 21 | ডিফল্টে শুধু Click-to-WhatsApp অ্যাডের chat, Meta-র free window | M5 | 6 |
| 22 | সরাসরি chat চালু করলে ফ্রি সীমার আগে নিজে বন্ধ + নোটিফিকেশন | M5, M12 | 6 |
| 23 | কোন অ্যাড দেখে এসেছে AI জানে, সেই পণ্য নিয়ে কথা | M5, M3 | 6 |
| 24 | মালিক WhatsApp Business অ্যাপ থেকে লিখলে AI চুপ | M5, M14 | 6 |
| 25 | AI লিমিট Messenger-এর সাথে একই | M13 | 6, 11 |
| 26 | Meta-র পেমেন্ট সরাসরি Meta-কে, EZ Sales AI শুধু AI সার্ভিস | M5 (UI টেক্সট) | 6 |
| 27 | নতুন নাম্বারে display name অনুমোদনের অবস্থা | M5 | 6 |
| 28 | Inventory উত্তর, অর্ডার, owner loop, reminder, ভাষা, ব্লক, Pause, Disconnect (Messenger-এর মতোই) | M3, M14 | 6 |

### Content Generator
| # | ফিচার | মডিউল | ফেজ |
|---|---|---|---|
| 29 | Short Post (হুক-ফার্স্ট, Reels) | M10 | 9 |
| 30 | Full Post (স্টোরি-বেইজড) | M10 | 9 |
| 31 | তিন ভাষা: বাংলা, English, উভয় | M10 | 9 |
| 32 | ছবি থেকে AI: পণ্যের নাম ও বৈশিষ্ট্য | M10 | 9 |
| 33 | Reels হুক ভ্যালিডেটর (125 অক্ষর) | M10 | 9 |
| 34 | Pinned Comment Blueprint | M10 | 9 |
| 35 | ক্যাটাগরি ভিত্তিক sample chips (দৈনিক cache) | M10 | 9 |
| 36 | 9+ ক্যাটাগরি | M10 | 9 |
| 37 | বাংলাদেশি ব্র্যান্ড কৌশল (Daraz, Aarong স্টাইল) | M10 | 9 |
| 38 | সিজন-স্মার্ট হুক (ঈদ, বৈশাখ, শীত) | M10 | 9 |

### Courier
| # | ফিচার | মডিউল | ফেজ |
|---|---|---|---|
| 39 | Steadfast (API Key + Secret) | M8 | 7 |
| 40 | Pathao (OAuth2, টোকেন অটো refresh) | M8 | 7 |
| 41 | RedX (Token) | M8 | 7 |
| 42 | Paperfly (username-password + স্টোরের নাম) | M8 | 7 |
| 43 | CarryBee (Client ID, Secret, Client Context) | M8 | 7 |
| 44 | প্রতি অর্ডারে কুরিয়ার নির্বাচন | M8, M7 | 7 |
| 45 | রিয়েল-টাইম ডেলিভারি status tracking | M8 | 7 |
| 46 | AES-256 এনক্রিপশনে API key | M8, §8 | 7 |
| 47 | মাল্টি-ডিভাইসে credential sync | M8 | 7 |
| 48 | কুরিয়ার লেবেল QR কোড | M8 | 7 |

### Fraud Check
| # | ফিচার | মডিউল | ফেজ |
|---|---|---|---|
| 49 | ফোন নাম্বারে তাৎক্ষণিক ফ্রড চেক | M9 | 8 |
| 50 | ডেলিভারি, বাতিল, রিটার্ন ইতিহাস | M9 | 8 |
| 51 | সব সেলারের তথ্য একত্রিত নেটওয়ার্ক | M9 | 8 |
| 52 | 2+ বাতিলে স্বয়ংক্রিয় ফ্ল্যাগ | M9 | 8 |
| 53 | কাস্টমার লিস্টে caution মার্ক | M9, M12 | 8 |
| 54 | নেটওয়ার্ক ইফেক্ট | M9 | 8 |
| 55 | "COD ক্ষতি 70% কমে" দাবি | মার্কেটিং, ডেটা ছাড়া নয় (M9 নোট) | n/a |

### Ad Plan Generator
| # | ফিচার | মডিউল | ফেজ |
|---|---|---|---|
| 56 | দিন-ভিত্তিক চেকলিস্ট (Day 1 / 2-7 / 7+) | M11 | 10 |
| 57 | 2টি রেডি-টু-পোস্ট বাংলা অ্যাড কপি | M11 | 10 |
| 58 | এলাকা ও ক্যাটাগরি অনুযায়ী টার্গেটিং | M11 | 10 |
| 59 | বাজেট (৳) নির্দিষ্ট অঙ্কে ভাগ | M11 | 10 |
| 60 | BD বেঞ্চমার্ক (CPM, CPC, CTR, cost-per-message) | M11, M15 | 10 |
| 61 | ডিপ AI রিজনিং | M11 | 10 |
| 62 | প্ল্যান হিস্টরি, ফ্রি রিওপেন | M11 | 10 |
| 63 | Advantage+, Pixel, Reels হালনাগাদ | M11, M15 | 10 |

### বাকি ফিচার
| # | ফিচার | মডিউল | ফেজ |
|---|---|---|---|
| 64 | Smart Notifications (Realtime, ইমেইল, Web Push) | M12 | 3-4 |
| 65 | Analytics Dashboard (দৈনিক বিক্রয়, ট্রেন্ড) | M12 | 4 |
| 66 | My Customers (হিস্ট্রি, CSV export) | M12 | 4 |
| 67 | আনলিমিটেড ইনভয়েস | M7 | 4 |
| 68 | আনলিমিটেড কুরিয়ার লেবেল | M7, M8 | 7 |
| 69 | আনলিমিটেড ম্যানুয়াল অর্ডার | M7 | 4 |

### প্ল্যাটফর্ম ও ডিজাইন সিদ্ধান্ত
| # | সিদ্ধান্ত | কোথায় | ফেজ |
|---|---|---|---|
| 70 | নাম EZ Sales AI, Android + Website | §2, §3 | 0 |
| 71 | Photo Studio বাদ | §1 | n/a |
| 72 | সাদা-কালো, minimal, smooth, কম animation, emoji নেই | §5 | 0 |
| 73 | কাস্টমারের ছবি দিয়ে পণ্য মেলানো | M6 | 5 |
| 74 | কাস্টমারের ভয়েস | M6 | 5 |
| 75 | Flutter, SEO লাগে না | §3 | 0 |
| 76 | অ্যাপে কেনার অপশন নেই, ওয়েবসাইটে বেচা-কেনা | M13 | 11 |
| 77 | English UI, কনটেন্ট/AI ভাষা বাংলা + English | §5, M1, M3 | 0-2 |
| 78 | ব্যবসার তথ্য: অ্যাপ এন্ট্রি + CSV এবং ওয়েবসাইট/API sync | M2 | 1 |
| 79 | Meta App Review/Business Verification করা আছে | §1, §8 | n/a |

---

## 14. পরের ধাপ

1. Payment gateway ও চূড়ান্ত প্ল্যান দাম ঠিক করুন Phase 11-এর আগে (Phase 2-এর পর বাস্তব খরচ দেখে)।
2. Phase 0 শুরু: Flutter প্রজেক্ট, theme, Auth, GitHub Actions। (16 Nov 2026: কোড তৈরি হয়েছে, প্রথম CI রান বাকি। `progress.md` দেখুন।)
3. সাথে সাথে Phase 2-এর eval সেটের জন্য বাস্তব কাস্টমার চ্যাটের নমুনা (বাংলা/Banglish) জোগাড় শুরু করুন।
