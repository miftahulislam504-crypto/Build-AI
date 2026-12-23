# Data access / security incident

- **আটকান:** ফাঁস হওয়া key সঙ্গে সঙ্গে বদলান (Supabase, Gemini, Meta, Resend, `OPS_HEALTH_TOKEN`); সন্দেহজনক account-এর session বাতিল করুন।
- **প্রমাণ রাখুন:** কিছু মোছার আগে Supabase Auth, API ও function log export করুন (মেয়াদ সীমিত)।
- **কারণ খুঁজুন:** কোন দোকান, কোন table, কখন থেকে; RLS policy ও সাম্প্রতিক migration দেখুন।
- **উদ্ধার:** ফাঁক বন্ধ করে regression test যোগ করুন।
- **জানান:** ক্ষতিগ্রস্ত দোকানকে কী হয়েছে জানান; আইনি বাধ্যবাধকতার জন্য আইনজীবীর পরামর্শ নিন।

## `webhook_signature_failures` বা `access_denied_spike` এলে

- **দেখুন:** `select kind, source, hour, n from public.security_events order by hour desc limit 24;` (শুধু সংখ্যা রাখা হয়; কে পাঠিয়েছে তা function log-এ খুঁজুন)।
- **source `messenger-webhook` / `whatsapp-webhook`, আর message আসছে না:** app secret মিলছে না। `META_APP_SECRET` ঠিক করে Deploy functions।
- **source `payment-webhook`:** SMS forwarding app-এর secret মিলান (`BILLING_WEBHOOK_SECRET`)।
- **source `public-api`:** কোনো দোকানের website বাতিল key পাঠাচ্ছে, অথবা কেউ key অনুমান করছে। কোন দোকান তা log থেকে দেখুন।
- **source `admin`:** অচেনা account হলে তার session বাতিল করুন।
- Secret ঠিক থাকলে ও message স্বাভাবিক এলে বাইরের scanner; ২ ঘণ্টা থেমে থাকলে alert নিজে চলে যায়।
