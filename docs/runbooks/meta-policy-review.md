# Meta-র WhatsApp pricing নিয়ম পুনরায় যাচাই (S3, C4)

WhatsApp channel-এর কিছু সংখ্যা Meta-র নিয়মের ওপর দাঁড়িয়ে (`_shared/whatsapp/config.ts`)। Meta আগেও ত্রৈমাসিকের শুরুতে দাম ও নিয়ম বদলেছে (১ জুলাই ২০২৫, ১ অক্টোবর ২০২৬)। তাই **অন্তত প্রতি কোয়ার্টারে একবার** মিলিয়ে দেখতে হবে।

## কখন দরকার

`ops-health` function-এর উত্তরে `meta_policy.review_due: true` এলে (শেষ যাচাই আগের কোয়ার্টারে)। এটি তথ্য মাত্র; watchdog লাল করে না।

```
GET /functions/v1/ops-health   ->  { ..., "meta_policy": { "version", "verified_on", "review_due", "source" } }
```

## কী মেলাতে হবে

Meta-র pricing পাতা: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/

| কী দেখবেন | কোডে কোথায় | ১৯ ডিসেম্বর ২০২৬-এ পাওয়া |
|---|---|---|
| প্রতি business phone number ও মাসে কতটি service message ফ্রি | `freeServiceMessages` (১০০০) | মিলেছে |
| Free entry point window কত সময় খোলা থাকে | `fepWindowHours` (৭২) | Meta বলে ৭ দিন পর্যন্ত; আমরা ৭২ ঘণ্টা ধরি, অর্থাৎ নিরাপদ দিকে |
| মাসের গোনা কখন শুরু | `usage` UTC মাসে গোনা হয় | Meta গোনে messaging account-এর timezone-এ রাত ১২টা থেকে; কয়েক ঘণ্টার ফারাক `freeBuffer` (১০০) সামলায় |

## কীভাবে

1. পাতাটি পড়ুন। সংখ্যা বদলালে function secret দিয়ে (`WHATSAPP_FREE_SERVICE_MESSAGES`, `WHATSAPP_FEP_WINDOW_HOURS`) বদলান। কোড বদলাতে হয় না।
2. `META_POLICY` (`config.ts`)-এ `version` ও `verifiedOn` (আজকের তারিখ) বদলান; `checked`-এ নতুন যা পেলেন লিখুন। commit করে deploy করুন।
3. `ops-health`-এ `review_due: false` দেখুন।

## আলাদা বিষয়: Meta-র AI Providers শর্ত

Meta ১৫ জানুয়ারি ২০২৬ থেকে WhatsApp Business-এর শর্তে AI provider-দের (LLM বা সাধারণ-উদ্দেশ্যের AI assistant দেয় এমন) জন্য আলাদা নিয়ম রেখেছে। একটি দোকানের নিজস্ব sales assistant এর আওতায় পড়ে কি না তা এই কোড বা আমি ঠিক করতে পারি না। Meta-র শর্ত পড়ে বা আইনজীবীর সঙ্গে কথা বলে নিশ্চিত হোন।
