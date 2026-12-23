# Watchdog alert পেলে কী করবেন (R-10, R-11)

`.github/workflows/watchdog.yml` ঘণ্টায় একবার `ops-health` ফাংশন ডাকে (private repository-র Actions মিনিট বাঁচাতে; GitHub দেরি করলে ব্যবধান আরও বাড়তে পারে)। কিছু ভুল থাকলে সেই run **ব্যর্থ** হয় এবং GitHub আপনাকে email করে। Run খুলে "Ask the health check" ধাপের লেখা পড়ুন; প্রতিটি সমস্যার `code`, `severity` ও কী দেখতে হবে লেখা থাকে।

**একবার করে নিন:** GitHub, Settings, Notifications, Actions: "Send notifications for failed workflows only"। Secrets: `OPS_HEALTH_TOKEN` (Repository secret **এবং** function secret, একই মান; deploy workflow দ্বিতীয়টি বসায়)। দীর্ঘ random লেখা দিন, যেমন `openssl rand -hex 32`। Watchdog `OPS_HEALTH_TOKEN` ও `SUPABASE_PROJECT_REF` শুধু **Repository secret** থেকে পড়ে, environment secret থেকে নয়। Environment-এ একই নামে অন্য মান রাখবেন না।

হাতে দেখতে: Actions, Watchdog, Run workflow। অথবা:
`curl -H "Authorization: Bearer $OPS_HEALTH_TOKEN" https://<ref>.supabase.co/functions/v1/ops-health`

| Code | মানে | প্রথমে কী দেখবেন | তাৎক্ষণিক করণীয় |
|---|---|---|---|
| `queue_backlog` | Customer-এর message ১০ মিনিটের বেশি অপেক্ষায় | `channel-worker` function-এর log; cron job চলছে কি (`cron_job_silent`); `AI_*` key/quota | Cron ঠিক করুন (`all_cron.sql`); না হলে `channel-worker` হাতে ডাকুন |
| `failed_events` | সব চেষ্টার পরেও কিছু message সামলানো যায়নি (`last_error` `gave_up:` দিয়ে শুরু হলে মালিক owner question পেয়েছেন) | `channel_events` টেবিলে `status = 'failed'`, `last_error` কলাম (৩০ দিন থাকে); `queue-and-dead-letters.md` | কারণ ঠিক করে customer-কে হাতে উত্তর দিন |
| `undelivered_replies` | AI উত্তর লিখেছে কিন্তু Meta নেয়নি | `messages.meta->>'delivery_error'`: token মেয়াদ, 24 ঘণ্টার window, ব্লক | Owner-কে channel আবার connect করতে বলুন |
| `replies_stuck` | পাঠানোর পুনরায় চেষ্টা আটকে আছে | `channel-worker` চলছে কি | Sweep চালু করুন |
| `ai_errors` | ১ ঘণ্টায় ১০+ AI turn error | Gemini key, quota, Gemini status; `ai_runs` টেবিলে `status = 'error'` | Key/quota ঠিক করুন |
| `ai_usage_spike` | কোনো দোকান গত ২৪ ঘণ্টায় নিজের স্বাভাবিকের (আগের ৭ দিনের গড়) ৫ গুণ ও কমপক্ষে ৫ লাখ টোকেন ব্যবহার করেছে | `select * from public.ai_usage(now() - interval '1 day', '<shop id>');` (feature ও channel অনুযায়ী); একটি chat দেখতে `ai_runs` কে `conversation_id` দিয়ে group করুন; `ai-cost.md` | কোনো ভুল retry loop বা অস্বাভাবিক লম্বা chat হলে সেই chat বন্ধ বা AI pause করুন; স্বাভাবিক বৃদ্ধি হলে কিছু করার নেই (পরের দিন গড় ধরে নেবে) |
| `courier_booking_stuck` | Booking ১০ মিনিটের বেশি "booking" | Courier-এর panel-এ parcel আছে কি | **আগে courier-এ দেখুন, তারপর** আবার book করুন (দ্বিতীয় booking এড়াতে) |
| `negative_stock` | কোনো পণ্যের stock ০-র নিচে | সেই পণ্যের order history | Stock হাতে ঠিক করুন |
| `payment_without_plan` / `payment_without_credits` | টাকা নেওয়া হয়েছে, plan বা credit যায়নি | `payments` ও `plan_grants` / `credits` | `billing_grant_plan` দিয়ে হাতে দিন, কারণ লিখুন |
| `payments_waiting` | Payment ৪৮ ঘণ্টার বেশি অনুমোদনের অপেক্ষায় | Admin, Billing | অনুমোদন বা বাতিল |
| `messages_not_deleted` | মেয়াদ-শেষ message মুছছে না (privacy) | `ai-delete-expired-messages` cron | `all_cron.sql` |
| `plans_not_ended` | শেষ হওয়া plan এখনো চালু | `billing-expire-plans` cron | `all_cron.sql`; এর মধ্যে `select public.billing_expire_plans();` হাতে |
| `cron_not_installed` | `pg_cron` নেই | Dashboard, Database, Extensions | `pg_cron` ও `pg_net` চালু করে `all_cron.sql` |
| `cron_job_silent` | একটি cron job গত কিছুক্ষণে সফল হয়নি | `select * from cron.job_run_details order by start_time desc limit 20;` | `all_cron.sql` আবার চালান |

## Watchdog নিজে কাজ না করলে

- GitHub ৬০ দিন কোনো কাজ না হলে schedule বন্ধ করে দেয়: repository-তে কিছু push করুন বা workflow হাতে চালান।
- Run-এ "nothing is being watched" warning মানে secret বসেনি।
- HTTP 503 "The health check could not run": `ops_health` migration চালানো হয়েছে কি, function deploy হয়েছে কি দেখুন।

## Release 6-এ যোগ হওয়া alert

- `channel_needs_reconnect`: `meta-outage.md` দেখুন।
- `courier_tracking_failing`: courier-এর panel ও credential দেখুন (`courier-booking.md`)।
- `webhook_signature_failures` (warning): ২ ঘণ্টায় ১০+ request ভুল signature/secret-এ ফেরানো হয়েছে। `META_APP_SECRET` বা `BILLING_WEBHOOK_SECRET` বদলেছে কি মিলান; `security-incident.md`।
- `access_denied_spike` (warning): ২ ঘণ্টায় ৩০+ ভুল API key বা admin নয় এমন কেউ Admin ডেকেছে। `security-incident.md`।
- `backup_failed` (critical) / `backup_stale` (warning, ৮ দিনের বেশি পুরোনো): `backup-restore.md`। `backup.sh` কখনো না চালালে এই দুটি আসে না।

একই তালিকা এবং প্রতিটি অংশের সংখ্যা app-এ **Admin, System health**-এ দেখা যায়।
