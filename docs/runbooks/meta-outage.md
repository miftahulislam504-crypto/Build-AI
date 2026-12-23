# Meta webhook বন্ধ / token বাতিল

- **চেনার উপায়:** `channel_needs_reconnect`, `undelivered_replies`, বা message আসছেই না।
- **আটকান:** owner-কে হাতে উত্তর দিতে বলুন।
- **কারণ খুঁজুন:** metastatus.com; Meta App Dashboard-এর webhook delivery; `messenger-webhook` / `whatsapp-webhook` log (signature ভুল হলে app secret মিলান)।
- **ঠিক করুন:** Channels থেকে আবার connect করুন; secret বদলালে Deploy functions চালান।
- **মিলান:** বন্ধ থাকার সময়ের chat inbox-এ দেখে বাকি উত্তর দিন।
