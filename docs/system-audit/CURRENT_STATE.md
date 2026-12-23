# EZ Sales AI: বর্তমান অবস্থা (Phase 0 audit)

তারিখ: 18 Dec 2026। প্ল্যান: `docs/BUILD_AI_SYSTEM_STRENGTHENING_PLAN.md`, Section 2 ও Release 0।

## 1. সংক্ষেপে

- কোডের ভিত্তি ভালো: সব table-এ RLS আছে, shop A/B পরীক্ষায় কোনো cross-shop leak পাওয়া যায়নি, stock ও bKash approval একবারই কার্যকর হয়।
- AI reply পাঠানোর পথে বাস্তব ঝুঁকি আছে (R-01 থেকে R-04)। এগুলো আগে ঠিক করা দরকার।
- Production (Supabase, Vercel, Meta, courier, bKash) যাচাই করা যায়নি, কারণ আমার কাছে সেগুলোর access নেই। `progress.md` অনুযায়ী বেশিরভাগ feature আসল service-এ কখনো চালানো হয়নি।

## 2. প্ল্যান বনাম বাস্তব stack

প্ল্যান Firebase ধরে লেখা। প্রজেক্ট Supabase-এ। Stack বদলানো হবে না (প্ল্যানের Section 1 অনুযায়ী); প্রতিটি কাজ এভাবে অনুবাদ হবে।

| প্ল্যানে লেখা | প্রজেক্টে আসলে |
|---|---|
| Firestore + rules | Postgres + Row Level Security (15টি migration) |
| Cloud Functions | 24টি Supabase Edge Function (Deno/TypeScript) |
| Cloud Tasks queue | `channel_events` table + conversation lock + cron sweep |
| Storage rules | `storage.objects` policy (path-এর প্রথম অংশ shop id) |
| App Check | নেই। Supabase login (JWT), API key, Meta signature |
| Secret Manager | Supabase function secrets, fraud key Supabase Vault-এ |
| Next.js billing website | `platform_overrides/web/billing.html` (static page) |

নাম: দৃশ্যমান নাম EZ Sales AI। ভেতরের id আগের মতো আছে (`com.buildai.app`, Dart package `build_ai`, `bai_live_` key, `BAI-` courier reference)। এগুলো বদলালে install করা app বা চালু key ভাঙবে।

## 3. এই audit-এ যা চালানো হয়েছে

| পরীক্ষা | ফল |
|---|---|
| Edge Function ও AI test (`node --test`) | 707 / 707 pass |
| `tsc --strict` (`_shared`) | pass |
| `tools/check_*.py` (7টি) | সব pass |
| `deno check` সব 24টি entry point | 23টি pass, `embed-items/index.ts`-এ 1টি type error (R-17) |
| সব migration আসল PostgreSQL 16 + pgvector-এ | 15 / 15 প্রয়োগ হয়েছে |
| Shop isolation, replay, race (`tools/audit/db`) | 59 check: 58 pass, 1 known (R-06) |
| Finding reproduction | S0-তে ৬টি সমস্যা প্রমাণিত হয়েছিল; ১৯ Dec-এ সবগুলো ঠিক হয়ে স্থায়ী test-এ গেছে, `findings.test.ts` মুছে ফেলা হয়েছে |
| Dart syntax (`dart format`, Dart 3.14) | 163 ফাইলে syntax error নেই |
| `flutter analyze` / `flutter test` | **চালানো যায়নি** (Flutter SDK নেই) |
| Repo-তে commit করা secret খোঁজা | পাওয়া যায়নি |

সীমাবদ্ধতা: Postgres পরীক্ষায় Supabase-এর `auth`, `storage`, `vault` অংশ ছোট stand-in দিয়ে বানানো (`supabase_stub.sql`)। আসল project-এ grant বা extension ভিন্ন হতে পারে, তাই `tools/audit/baseline_metrics.sql`-এর security সারি দুটি production-এ মিলিয়ে দেখুন।

## 4. মডিউল M1–M15

"Live" কলাম আমি যাচাই করতে পারিনি। সব module-এর কোড লেখা আছে।

| Module | TS test | এই audit-এ DB যাচাই | আসল service-এ চালানো (progress.md) | খোলা ঝুঁকি |
|---|---|---|---|---|
| M1 Account, onboarding | আংশিক | isolation | অজানা | delete-account-এর test নেই |
| M2 Business data | আছে | isolation | না | R-13, R-17 |
| M3 AI engine | আছে (mock model) | usage race | Gemini-তে না | R-01, R-02, R-05, R-07 |
| M4 Messenger | আছে | isolation | না | R-03, R-04 |
| M5 WhatsApp | আছে | না | না | R-03, R-04 |
| M6 Multimodal | আছে | না | না | R-07; S4: R-32, R-33 (ছবি/ভয়েসের header-যাচাই, অস্পষ্ট ও একাধিক পণ্যের ছবি, ভয়েসে অর্ডার নিশ্চিত গার্ড) |
| M7 Orders, invoices | আছে | transition, stock, race | অজানা | R-06, R-18, R-19 |
| M8 Couriers | আছে (fake API) | booking claim; S4: প্রতিটি চেষ্টা লেখা (`courier_booking_attempts`), `unknown` অবস্থার নিষ্পত্তি, COD সীমা, Pathao token lease, check backoff | কোনো courier-এ না | courier API ডকুমেন্ট অনিশ্চিত; R-27 থেকে R-31 |
| M9 Fraud network | আছে | শুধু permission | না | R-16 |
| M10 Content | আছে | isolation | Gemini-তে না | লেখার মান অদেখা |
| M11 Ad plan | আছে | isolation | না | benchmark সংখ্যা placeholder |
| M12 Customers, analytics | আংশিক | isolation | অজানা | metric-এর সঠিকতা যাচাই হয়নি |
| M13 Plans, credits | আছে | replay, race | bKash-এ না | R-14, R-15 |
| M14 Channel controls, privacy | আছে | না | না | R-03, R-10 |
| M15 Admin, ops | আছে | না | না | R-11 |

`progress.md`-এর শেষ নিশ্চিত তথ্য: 9 Dec 2026-এ CI ও Deploy database pass করেছিল। **Deploy functions** আবার চালানো বাকি ছিল। এর পরের পরিবর্তন (UI redesign, rename, delete-account, embeddings, chat summary) compile বা deploy হয়েছে বলে লেখা নেই।

## 5. প্ল্যানের audit checklist

| বিষয় | অবস্থা |
|---|---|
| M1–M15 live/partial/disabled | কোড তালিকা হয়েছে; live অবস্থা অজানা |
| Production / staging / development আলাদা | Repo-তে staging নেই (R-09) |
| Rules, Storage, authorization | যাচাই হয়েছে, pass |
| Function timeout, concurrency, region | `verify_jwt` পর্যালোচিত; timeout সমস্যা R-07; region অজানা |
| Queue ordering, retry | প্রতি conversation-এ lock আছে; message লেখার সময়ের ক্রমে যায়। S3 থেকে: সাময়িক ভুলে ৬ বার, ৩০ সেকেন্ড থেকে ১০ মিনিট বিরতিতে; শেষে dead letter ও owner question (R-21, R-22)। Send failure-এর durable retry S1-এ (R-04) |
| Webhook signature, dedupe, ack | আছে: signature, unique `(channel_id, external_id)`, দ্রুত 200 |
| Payment webhook, ledger | shared secret; replay-এ একবারই কার্যকর; R-14, R-15 |
| Meta token expiry, disconnect | token error হলে "Needs reconnect"; disconnect-এ token মুছে যায় (কোড পড়ে) |
| Courier credential, duplicate booking, sync | AES-256-GCM; duplicate booking আটকায় (S4: উত্তর না এলে কুরিয়ারকে জিজ্ঞেস বা মালিকের নিশ্চিতকরণ ছাড়া আবার বুক হয় না); Pathao refresh-এ এক account-এ একবারে একজন (S4 lease) |
| LLM, embedding, speech timeout/fallback | 429/5xx-এ 2 বার retry; timeout ও fallback model নেই (R-07) |
| Backup ও restore | **যাচাই হয়নি** (R-08) |
| Log-এ PII বা secret | `console` call পর্যালোচনায় message text, phone, token পাওয়া যায়নি; production log দেখা হয়নি |
| Latency, error, cost baseline | Query তৈরি; production-এ চালানো বাকি |

## 6. আগে থেকেই জানা gap (progress.md)

Courier API ও bKash SMS format আসল উৎসে যাচাই হয়নি; ad benchmark placeholder; privacy/terms-এর আইনি review বাকি; চূড়ান্ত দাম ঠিক হয়নি; Android push ও CarryBee area mapping নেই।
