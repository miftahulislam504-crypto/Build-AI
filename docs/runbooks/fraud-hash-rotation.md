# Fraud hash key বদলানো (R-16)

Fraud network-এ ফোন নম্বর ও দোকানের পরিচয় সরাসরি রাখা হয় না; Vault-এর secret `fraud_hash_secret` দিয়ে HMAC করা hash রাখা হয়। Hash থেকে ফোন নম্বর ফেরত আনা যায় না, তাই key বদলালে **পুরোনো record নতুন key দিয়ে আর মিলবে না**।

## এখন কী আছে

- প্রতিটি record (`fraud_signals`, `fraud_events`, `fraud_appeals`) `hash_version` রাখে। এখন সবই `1`।
- `fraud_hash_version()` বর্তমান সংস্করণ দেয় (১)।
- `fraud_hash(মান, সংস্করণ)` নির্দিষ্ট সংস্করণের key দিয়ে hash করে: সংস্করণ ১ = `fraud_hash_secret`, সংস্করণ ২ = `fraud_hash_secret_v2`।

## কী এখনো নেই

**একসঙ্গে দুই key দিয়ে খোঁজা।** `fraud_state`, `fraud_check` ইত্যাদি lookup শুধু বর্তমান সংস্করণ দিয়ে খোঁজে। তাই:

> **Key ততক্ষণ বদলাবেন না**, যতক্ষণ না lookup-গুলো সব সক্রিয় সংস্করণ দিয়ে খুঁজতে শেখানো হয় (`... = any(array of hashes)`)।

## কখন key বদলাতে হবে

Key ফাঁস হলে বা সন্দেহ হলে। ফাঁস হলেও আক্রমণকারীকে ফোন নম্বরের তালিকা (বা আন্দাজ) লাগবে hash মেলাতে, তাই তাৎক্ষণিক বিপদ কম; কিন্তু বদলানোই নিয়ম।

## বদলানোর ধাপ (lookup কাজ শেষ হলে)

1. Vault-এ `fraud_hash_secret_v2` বসান (নতুন দীর্ঘ random মান)।
2. Lookup function-গুলো সংস্করণ ১ ও ২ দুটিই খোঁজে, এই migration চালান ও test করুন (`tools/audit/db/fixes.sql`-এ R-16 test বাড়ান)।
3. `fraud_hash_version()` কে `2` করুন; নতুন record `hash_version = 2` পাবে।
4. পুরোনো সংস্করণের record-এর মেয়াদ (retention) শেষ না হওয়া পর্যন্ত `fraud_hash_secret` মুছবেন না।
5. Secret হারালে ওই সংস্করণের record অকেজো; সেগুলো মুছে দিন।
