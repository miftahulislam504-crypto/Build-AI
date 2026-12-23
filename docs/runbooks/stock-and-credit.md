# Stock, cancel অনুরোধ ও credit ledger (R-15, R-18)

`ops_health()` দুটি সতর্কতা দেয় (watchdog ইমেইলে আসে, `watchdog-alerts.md` দেখুন)। কোনোটিতেই গ্রাহকের নাম, ফোন বা ঠিকানা থাকে না।

## ক. `cancel_waiting_parcel` (warning): cancel চাওয়ার ১৪ দিন পরও পার্সেল ফেরেনি

**কেন হয়:** মালিক (বা কুরিয়ার) ট্রানজিটে থাকা পার্সেল বাতিল চেয়েছেন। অর্ডার `in_transit`-এ আছে এবং stock বাইরে ধরা আছে, যতক্ষণ না পার্সেল ফিরে অর্ডার `returned` হয়।

**কী করবেন**
1. খুঁজে বের করুন (SQL editor):
   ```sql
   select id, shop_id, order_no, cancel_requested_at
     from public.orders
    where status = 'in_transit' and cancel_requested_at < now() - interval '14 days';
   ```
2. কুরিয়ারকে জিজ্ঞেস করুন পার্সেল কোথায়।
3. **পার্সেল ফিরে এলে:** অ্যাপে অর্ডারটি **Mark as returned** করুন। stock একবারই ফেরত যায়। হাতে `stock` বদলাবেন না, নইলে দুইবার গোনা হবে।
4. **পার্সেল গ্রাহক নিয়ে নিলে:** **Mark as delivered** করুন। cancel অনুরোধ মুছে যায়, stock বাইরেই থাকে।
5. **পার্সেল হারিয়ে গেলে:** অর্ডার `returned` করলে stock ফেরত আসবে, যা ভুল। বিক্রয়যোগ্য stock বাড়াবেন না; ক্ষতিটা আলাদা করে হিসাবে লিখুন। (এই ক্ষেত্রের জন্য আলাদা অবস্থা এখনো নেই।)

**ফেরত পণ্যের নিয়ম:** `returned` মানে পুরো পরিমাণ stock-এ ফেরত। নষ্ট বা ক্ষতিগ্রস্ত পণ্য হলে মালিক inventory-তে হাতে সংখ্যা কমিয়ে নেবেন।

## খ. `credit_ledger_mismatch` (critical): credit-এর হিসাব মিলছে না

**কেন হয়:** কোনো দোকানের ledger (`credit_events`) আর usage counter (`usage.credit_replies`) আলাদা সংখ্যা দেখাচ্ছে, অথবা balance শূন্যের নিচে।

**কী করবেন**
1. দেখুন কোন দোকান:
   ```sql
   select * from public.credit_ledger_mismatches();
   ```
   `ledger_used` = ledger অনুযায়ী খরচ, `counter_used` = counter অনুযায়ী খরচ, `balance` = বাকি credit।
2. কেউ হাতে `usage` বা `credits` বদলেছে কি না দেখুন। ঠিক হলে ঘটনাটি লিখে রাখুন।
3. ভুলটি কোন দিকে তা ঠিক করে নিয়ে admin অ্যাপের **credit adjustment** (কারণ লিখে) দিয়ে সংশোধন করুন। হাতে `credit_events` বদলাবেন না।
4. `select * from public.credit_ledger_mismatches();` আবার চালান। ফাঁকা এলে ঠিক হয়েছে।

**Balance যেভাবে হিসাব হয়:** `credits.delta` (pack ও adjustment) যোগ `credit_events.delta` (প্রতিটি pack-reply, ঋণাত্মক)। `select public.credit_balance('<shop id>');` দিয়ে দেখা যায়।

**Refund:** refund হলে ব্যবহৃত ও অব্যবহৃত credit-এর কী হবে সেটা Terms-এর সিদ্ধান্ত, যা এখনো হয়নি। হলে এখানে লেখা হবে।
