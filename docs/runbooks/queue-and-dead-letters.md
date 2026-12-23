# Message queue, retry ও dead letter (S3, workstream C)

Customer-এর message `channel_events` টেবিলে অপেক্ষা করে। AI উত্তর দিলে event `done` হয়। উত্তর দিতে না পারলে কী হয়, তা এই পাতায়।

## একটি message-এর জীবন

| অবস্থা | মানে |
|---|---|
| `pending` | অপেক্ষায়। `next_attempt_at` থাকলে তার আগে sweep ধরে না |
| `processing` | একটি worker কাজ করছে (`claimed_at`)। ২ মিনিটের বেশি পুরোনো হলে আটকে গেছে ধরা হয় |
| `done` / `skipped` | শেষ। text মুছে যায় |
| `failed` | **dead letter।** `last_error` কারণ বলে। ৩০ দিন থাকে; text মুছে ফেলা হয় (message আগেই transcript-এ থাকে, না থাকলে owner-question-এ আছে) |

## Retry-র নিয়ম (`ChannelConfig`)

- **সাময়িক ভুল** (model বন্ধ, timeout, rate limit): ৩০ সেকেন্ড, ১, ২, ৪, ৮ মিনিট (সর্বোচ্চ ১০ মিনিট) পরে আবার, সঙ্গে ২০% পর্যন্ত jitter। মোট **৬ বার** চেষ্টা। প্রায় ১৫ মিনিটের outage ঢাকে।
- **স্থায়ী ভুল** (shop বা chat আর নেই): retry নয়, সঙ্গে সঙ্গে `failed`।
- **৬০ মিনিটের বেশি অপেক্ষা:** আর উত্তর দেওয়া হয় না। এক ঘণ্টা পরের উত্তর বদলে যাওয়া অবস্থার উত্তর হয়ে যায়।
- সংখ্যাগুলো বদলাতে function secret: `CHANNEL_MAX_ATTEMPTS`, `CHANNEL_RETRY_BASE_SECONDS`, `CHANNEL_RETRY_MAX_SECONDS`, `CHANNEL_EVENT_EXPIRE_MINUTES`।

## Dead letter হলে কী ঘটে

1. event `failed` হয়, `last_error` শুরু হয় `gave_up:` দিয়ে (`gave_up: 6 tries without an answer`, `gave_up: waited more than 60 minutes`, বা `gave_up: <কারণ>`)।
2. মালিক অ্যাপের Inbox-এ **owner question** পান ("The AI could not answer a customer message after several tries..."), customer-এর কথাসহ, এবং সাধারণ owner-question ইমেইল যায়। এক chat-এ খোলা ৩টির বেশি হয় না।
3. customer-কে কিছু পাঠানো হয় না (অনুমান করে উত্তর নয়)।

## `queue_backlog` বা `failed_events` alert এলে

1. কারণ দেখুন (SQL editor):
   ```sql
   select last_error, count(*), min(created_at), max(created_at)
     from public.channel_events
    where status = 'failed' and processed_at > now() - interval '1 day'
    group by last_error order by 2 desc;
   ```
2. **একই কারণ অনেকগুলোর:** সাধারণত provider সমস্যা (Gemini key বা quota: `ai_errors` alert, Meta token)। আগে সেটি ঠিক করুন। নতুন message আবার চলবে।
3. **`pending`-এ আটকে আছে:** `channel-worker` function ও cron job চলছে কি (`cron_job_silent`)। `all_cron.sql` চালান; না হলে function হাতে ডাকুন।
4. **`processing`-এ আটকে আছে:** ২ মিনিট পর sweep ধরে। ৬ বার ব্যর্থ হলে আপনা-আপনি dead letter হয়ে মালিককে জানায়।
5. যাদের message dead letter হয়েছে তাদের উত্তর দেওয়া হয়েছে কি, মালিককে জিজ্ঞেস করুন। প্রতিটি owner question উত্তর দিলে বা dismiss করলে বন্ধ হয়।

## জেনে রাখুন

- **Replay নেই।** Dead letter আবার চালানোর বোতাম ইচ্ছে করে বানানো হয়নি: পুরোনো message-এ নতুন করে উত্তর পাঠালে বদলে যাওয়া অবস্থায় ভুল উত্তর যেতে পারে, আর মালিক তো আগেই জানছেন। দরকার পড়লে বলুন।
- Duplicate webhook (Meta একই message আবার পাঠালে) event id দিয়ে ধরা পড়ে; উত্তর একবারই যায়। `done` event ৪৮ ঘণ্টা থাকে, `failed` ৩০ দিন।
- একই chat-এর message সব সময় লেখার সময়ের ক্রমে একসঙ্গে যায়, উল্টো ক্রমে এলেও।

## পরীক্ষা

`channels/retry_dead_letter.test.ts` (TypeScript) ও `tools/audit/db/reliability.sql` (আসল PostgreSQL)।
