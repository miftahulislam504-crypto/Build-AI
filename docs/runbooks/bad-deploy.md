# খারাপ deploy / rollback

- **Functions:** আগের ভালো commit থেকে Deploy functions workflow চালান।
- **Web:** Vercel, Deployments, আগেরটি Promote করুন।
- **Database:** migration মুছবেন না। উল্টো পরিবর্তনের নতুন migration দিন; data নষ্ট হলে `backup-restore.md`।
- **Android:** ফেরত নেওয়া যায় না; rollout থামিয়ে বেশি version code দিয়ে নতুন build দিন।
- **যাচাই (smoke test):** login, পণ্য দেখা, Playground-এ AI উত্তর, order তৈরি, invoice, billing, `ops-health` `ok: true`।
- **Rehearsal:** প্রথম launch-এর আগে একবার functions ও web rollback করে সময় লিখে রাখুন।
