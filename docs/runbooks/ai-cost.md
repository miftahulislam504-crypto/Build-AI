# AI খরচ দেখা ও সামলানো (S5, H4)

প্রতিটি model call-এর টোকেন গোনা হয়: chat reply `ai_runs`-এ (সাথে `cached_tokens`), বাকিগুলো (summary, content, ad plan, daily chips) `ai_token_log`-এ। দুটোই শুধু server পড়ে; ব্যবহারকারী পড়তে পারে না। কোনো customer-এর লেখা এতে নেই।

## কে কত খরচ করছে

SQL editor-এ:

```sql
-- গত ৭ দিন, সবচেয়ে বেশি খরচ করা ২০টি (দোকান, feature, channel)
select * from public.ai_usage(now() - interval '7 days') order by input_tokens + output_tokens desc limit 20;

-- এক দোকান
select * from public.ai_usage(now() - interval '30 days', '<shop id>');

-- এক দোকানের chat-ভিত্তিক খরচ
select conversation_id, count(*) turns, sum(llm_calls) calls, sum(input_tokens) input, sum(output_tokens) output
  from public.ai_runs where shop_id = '<shop id>' and created_at > now() - interval '7 days'
 group by 1 order by input + output desc limit 10;

-- Gemini-র cache কতটা কাজ করছে (cached_input_percent)
select * from public.ai_runs_daily order by day desc limit 14;
```

`feature` মান: `chat`, `summary`, `content`, `ad_plan`, `chips` (`chips`-এর shop_id ফাঁকা, কোনো দোকানের নয়)। যে call ব্যর্থ বা timeout হয়েছে তার টোকেন জানা যায় না, গোনা হয় না: চূড়ান্ত হিসাব Google-এর invoice।

## Alert দুটি

- **মাসিক বাজেট email** (`AI_MONTHLY_TOKEN_BUDGET`, ৮০% ও ১০০%): এখন chat reply ও বাকি সব call যোগ করে। আগে শুধু chat reply গুনত, তাই বাজেট দেরিতে ধরা পড়ত।
- **`ai_usage_spike`** (watchdog, ঘণ্টায় একবার): ২৪ ঘণ্টায় কমপক্ষে ৫ লাখ টোকেন **এবং** আগের ৭ দিনের দৈনিক গড়ের ৫ গুণ। সংখ্যা বদলাতে চাইলে `public.ai_usage_spikes(p_floor, p_factor)`-এর default বদলে নতুন migration লিখুন। সবচেয়ে বেশি ৫টি দোকান দেখায়, শুধু ছোট shop id (প্রথম ৮ অক্ষর) দিয়ে।

## কী করবেন

1. `ai_usage` দিয়ে দেখুন খরচ কোন feature-এ: `chat` হলে `ai_runs` দিয়ে chat ধরে দেখুন; `llm_calls` বেশি হলে (প্রতি turn-এ ৩-র বেশি) guard বারবার উত্তর ফেরত পাঠাচ্ছে বা tool ঘুরছে (`guard_failures`, `tools` কলাম)।
2. `content` বা `ad_plan` হলে একজন ব্যবহারকারী বারবার generate করছে: plan-এর দৈনিক সীমা (`content_usage`, `ad_plan_usage`) মিলিয়ে দেখুন।
3. ব্যয় চলতে থাকলে সেই দোকানের AI pause করুন (অ্যাপের Channel controls) এবং কারণ খুঁজুন।
4. Deploy-এর পর `cached_input_percent` শূন্য থাকলে Gemini-র implicit cache কাজ করছে না: prompt ও tool তালিকা মিলে ন্যূনতম টোকেন (৪,০৯৬) ছুঁচ্ছে না, বা মডেল cache দেয় না। এটা ক্ষতি নয়, শুধু সাশ্রয় নেই।

## পুরোনো ইতিহাস মোছা

`supabase/optional/all_cron.sql`-এর `ai-delete-old-runs` job `ai_runs` ও `ai_token_log` ১৮০ দিনের পর মোছে। এটা ঐচ্ছিক ও **আপনাকে চালাতে হবে** (SQL editor-এ `all_cron.sql` আবার); না চালালে টেবিল বাড়তে থাকে।
