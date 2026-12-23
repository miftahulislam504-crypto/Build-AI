# Baseline metrics (Phase 0, 18 Dec 2026)

## 1. Production সংখ্যা: এখনো নেওয়া হয়নি

আমার কাছে আপনার Supabase project-এর access নেই, তাই latency, error, cost ও queue delay-এর আসল সংখ্যা নেই। কোনো সংখ্যা অনুমান করে বসানো হয়নি।

**আপনার কাজ (দুই মিনিট):**
1. Supabase Dashboard, SQL Editor খুলুন।
2. `tools/audit/baseline_metrics.sql`-এর পুরোটা paste করে Run দিন। এটি শুধু পড়ে (read only), কোনো নাম, phone বা message text আনে না।
3. ফল CSV হিসেবে export করে এখানে দিন। এর নিচের cron query আলাদা করে চালান।

নিচের ঘরগুলো সেই ফল দিয়ে ভরা হবে। Target এখন বসানো হয়নি; প্ল্যান (Section 17) বলে baseline নেওয়ার পর ঠিক করতে হবে।

| ক্ষেত্র | কোন সারি | বর্তমান মান | Target |
|---|---|---|---|
| AI reply latency (p50 / p95) | `ai_7d`: latency ms | চাই | baseline-এর পর |
| AI turn-এর ফল (replied, error, limit) | `ai_7d`: turns | চাই | baseline-এর পর |
| Output guard-এ আটকানো reply (%) | `ai_7d`: guard rejected | চাই | baseline-এর পর |
| Reply-প্রতি token (in / out), model call | `ai_7d`: avg tokens, avg model calls | চাই | per-shop budget |
| Queue delay (p50 / p95), পুরোনো অপেক্ষমাণ event | `queue_48h` | চাই | baseline-এর পর |
| একাধিকবার চেষ্টা লাগা event | `queue_48h` | চাই | কম |
| Order-এর ধরন ও অবস্থা, সম্ভাব্য duplicate | `orders_30d` | চাই | duplicate = 0 |
| Negative stock, আটকে থাকা courier booking | `health` | চাই | 0 |
| মেয়াদোত্তীর্ণ message বা plan পড়ে থাকা | `health` | চাই | 0 (না হলে cron বন্ধ) |
| Approved payment, কিন্তু grant বা credit নেই | `billing` RECONCILE | চাই | 0 |
| RLS ছাড়া table, বিনা login-এ খোলা table | `security` | চাই | 0 |
| Cron job আছে কি না, শেষ সফল চলা | আলাদা cron query | চাই | সব active |
| Webhook-এর p99 (load test) | `tools/load_test.ts` | চালানো হয়নি | 3000 ms (ফাইলের default) |

Load test কেবল **staging** project-এ চালাতে হবে (R-09: এখন staging নেই)।

## 2. এই audit-এ যা মাপা গেছে (sandbox)

| মাপ | মান |
|---|---|
| Edge Function ও AI test | 707টি, 11.7 সেকেন্ডে সব pass |
| সব migration আসল Postgres 16-এ | 15টি, error ছাড়া |
| DB isolation, replay, race check | 59টি (58 pass, 1 known) |
| কোড | TypeScript প্রায় 18,400 লাইন (test বাদে), test প্রায় 9,500; Dart প্রায় 22,700; SQL প্রায় 5,800 |
| Edge Function | 24টি |
| Table | সব RLS-সহ, anon-এর কোনো access নেই |

Sandbox-এর সময় production-এর latency নয়।

## 3. কোডে বসানো সংখ্যা (config থেকে)

| বিষয় | মান | ফাইল |
|---|---|---|
| Message জমিয়ে একবারে উত্তর (debounce) | 3.5 সেকেন্ড | `channels/config.ts` |
| Conversation lock | 120 সেকেন্ড | `ai/config.ts` |
| Abandoned event ধরার সময় | 120 সেকেন্ড | `channels/config.ts` |
| Stuck conversation sweep | 20 সেকেন্ডের পুরোনো | `channels/config.ts` |
| AI error-এ সর্বোচ্চ চেষ্টা | 3 | `channels/config.ts` |
| এক turn-এ tool round, history | 6, 24 message | `ai/config.ts` |
| Model output token (thinking-সহ) | 2048 | `ai/config.ts` |
| Guard ব্যর্থ হলে আবার চেষ্টা | 1 | `ai/config.ts` |
| Gemini 429/5xx-এ retry | 2 বার (0.7s, 1.4s), timeout নেই | `ai/gemini.ts` |
| Meta send-এর চেষ্টা | 3 (0, 0.6s, 2s), timeout নেই | `channels/messenger.ts` |
| Courier call timeout | 15 সেকেন্ড | `couriers/config.ts` |
| Ad plan model call timeout | 110 সেকেন্ড | `adplan/config.ts` |
| Finished channel event রাখা | 48 ঘণ্টা (failed-সহ) | `channels/config.ts` |
| Message রাখা | 90 দিন (cron চললে) | `migrations/..._ai_core.sql` |

## 4. Platform সীমা (Supabase ডকুমেন্ট, 18 Dec 2026-এ দেখা)

[Edge Functions limits](https://supabase.com/docs/guides/functions/limits): memory 256 MB; wall clock Free plan-এ 150 সেকেন্ড, paid-এ 400 সেকেন্ড; CPU time 2 সেকেন্ড (I/O বাদে); request idle timeout 150 সেকেন্ড। ছবি base64 করা বা PDF-এর মতো কাজ CPU সীমার কাছাকাছি যেতে পারে; production log-এ `546` বা `CPUTime` খুঁজুন।

[Backups](https://supabase.com/docs/guides/database/backups): daily backup Pro ও তার ওপরে, Pro-তে 7 দিন; Storage-এর ফাইল backup-এ থাকে না।

## 5. Release 5 (S5): আগে ও পরে, 22 Dec 2026

`tools/perf/run.sh` (পুরোনো migration ফোল্ডার দিলে আগে সেটি, তারপর বর্তমানটি)। Data: ১০০টি ছোট দোকান ও একটি ব্যস্ত দোকান (২০,০০০ order, ৮,০০০ পণ্য, ৮,০০০ customer, ২,০০০ chat-এ ৪০টি করে message), ৬ লাখ AI run। এই sandbox-এর লোকাল PostgreSQL 16, নেটওয়ার্ক নেই: দুই কলাম নিজেদের মধ্যে তুলনা করুন, ফোনের অভিজ্ঞতার সাথে নয়। একই মেশিনে দুইবার চালিয়ে "আগে"-র সংখ্যা ১৩০ থেকে ২১৫ ms-এর মধ্যে ঘুরেছে; নিচে শেষ চালানোর সংখ্যা।

| Query (বেশি দোকানের RLS-সহ) | আগে | পরে |
|---|---|---|
| order status count | 133.6 ms | 5.3 ms |
| Home-এর ৭ দিনের chart | 136.7 ms | 0.5 ms |
| ৯০ দিনের analytics | 137.7 ms | 2.4 ms |
| customer list (প্রথম ১০০০) | 196.2 ms | 24.5 ms |
| order list (নতুন ৩০০) | 2.3 ms | 0.2 ms |
| inbox questions | 26.8 ms | 2.2 ms |
| admin AI health (২৪ ঘণ্টার run) | 132.1 ms | 2.3 ms |
| বাজেট check (মাসের টোকেন যোগ) | 52.1 ms | 61.7 ms |

বাজেট check বদলায়নি: মাসের সব row যোগ করতে হয়, ঘণ্টায় একবার চলে। এখন দুই টেবিলের যোগফল।

| Load (pgbench, ৮ সেকেন্ড) | আগে | পরে |
|---|---|---|
| ব্যস্ত দোকানের Home ও order list, ১ জন | 3.9 বার/সেকেন্ড (257 ms) | 89 বার/সেকেন্ড (11 ms) |
| ওই একই, ১৬ জন একসাথে | 3.5 বার/সেকেন্ড (প্রতিটি 4.6 সেকেন্ড) | 110 বার/সেকেন্ড (প্রতিটি 146 ms) |
| এক দোকানে reply গোনা, ৬৪ জন একসাথে | 1,548/সেকেন্ড | 1,569/সেকেন্ড (বদলায়নি) |
| ১০১ দোকানে ছড়িয়ে reply গোনা, ৬৪ জন | 1,806/সেকেন্ড | 1,885/সেকেন্ড |

Reply গোনার লক (`ai_consume_reply` প্রতি দোকানে একটা একটা করে) বাধা নয়: একটি দোকান সেকেন্ডে কয়েকটি reply পায় (প্রতিটির জন্য model-এ কয়েক সেকেন্ড লাগে), লক ১,৫০০+ সামলায়। Sharded counter লাগবে না।

**মাপা হয়নি (sandbox-এ সম্ভব নয়):** Flutter cold start ও rebuild, Edge Function cold start ও region latency, Gemini-র সময়, Webhook spike-এর পুরো পথ। `docs/system-audit/BASELINE_METRICS.md`-এর প্রথম অংশের production সংখ্যা আপনার `baseline_metrics.sql` চালানোর অপেক্ষায়।

