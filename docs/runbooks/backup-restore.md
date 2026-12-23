# Backup ও restore (R-08)

**লক্ষ্য:** database হারালে বা ভুলে মুছে গেলে ফিরে পাওয়া, এবং সেটা যে সত্যিই কাজ করে তা আগে থেকে প্রমাণ করা।

## ১. আপনার project-এর backup কী আছে দেখুন (৫ মিনিট)

1. Supabase dashboard, **Database → Backups**।
2. Plan দেখুন। Supabase-এর নথি অনুযায়ী daily backup **Pro, Team, Enterprise** plan-এ থাকে; Pro-তে ৭ দিনের। Free plan-এ নিজে থেকে backup থাকে না।
3. Free plan হলে real দোকান আনার আগে Pro নিন, অথবা নিচের script নিয়মিত চালান (সপ্তাহে অন্তত একবার)।

> Storage-এর ফাইল (পণ্যের ছবি, invoice PDF) database backup-এ **থাকে না**। নিচে ধাপ ৩ দেখুন।

## ২. নিজের হাতে backup (script)

কম্পিউটারে PostgreSQL client tools (`pg_dump`, `psql`, সংস্করণ ১৫ বা তার বেশি) থাকতে হবে।

```bash
export DATABASE_URL='postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres'
export BACKUP_PASSPHRASE='একটি লম্বা গোপন বাক্য'      # না দিলে ফাইল encrypt হবে না
bash tools/backup/backup.sh
```

- `DATABASE_URL` পাবেন dashboard-এর **Connect → Session pooler** থেকে (port 5432)।
- ফোল্ডারে থাকবে `public.dump.gpg`, `auth.dump.gpg`, `manifest.txt` (প্রতিটি table-এর row সংখ্যা)।
- ফাইলে customer-এর নাম, ফোন, ঠিকানা আছে। ফোল্ডার ও passphrase আলাদা জায়গায়, ব্যক্তিগত রাখুন; GitHub-এ তুলবেন না।

## ৩. Storage-এর ফাইল

Dashboard, **Storage**, `item-images` ও `invoices` bucket থেকে ডাউনলোড করুন, অথবা Supabase CLI দিয়ে: `supabase storage cp -r ss:///item-images ./item-images`। ছবি হারালে ছবি আবার আপলোড করতে হবে, তাই অন্তত মাসে একবার নিন।

## ৪. Restore drill (মাসে একবার, প্রথম backup-এর পরেই)

Backup যে ফেরানো যায় তা না দেখা পর্যন্ত সেটা ভরসা মাত্র।

```bash
export SCRATCH_URL='postgresql://postgres:postgres@localhost:5432/postgres'   # খালি, ফেলে দেওয়ার মতো PostgreSQL
export BACKUP_PASSPHRASE='...'
bash tools/backup/restore_drill.sh ./backup-20261219-120000
```

- `SCRATCH_URL` কখনোই আসল project হবে না। Script Supabase-এর host দেখলে থেমে যায়।
- Script আলাদা database `restore_drill`-এ restore করে, `manifest.txt`-এর সঙ্গে row সংখ্যা মেলায়, সময় মাপে, শেষে **RESTORE DRILL PASSED** বা **FAILED** লেখে।
- Local-এ PostgreSQL না থাকলে: `docker run -e POSTGRES_PASSWORD=postgres -p 5432:5432 pgvector/pgvector:pg16`।
- যে সময়টা script দেখায়, বাস্তবে restore করতে হলে সেই সময়টাই ধরে রাখুন, আর কতদিনের data হারাতে পারেন (শেষ backup থেকে এখন পর্যন্ত) লিখে রাখুন।

**যাচাই করা হয়েছে:** এই sandbox-এ test database (৫৩টি table, ২টি দোকান, ৫টি order) backup করে, encrypt করে, আবার decrypt ও restore করা হয়েছে; row সংখ্যা মিলেছে। **আপনার আসল project-এ এখনো চালানো হয়নি।** চালিয়ে ফল জানাবেন।

## ৫. সত্যিকারের restore যদি লাগে

1. নতুন, খালি Supabase project বানান; `supabase db push` দিয়ে সব migration চালান (বা dashboard থেকে Backups, Restore)।
2. Dashboard-এর backup restore সবচেয়ে সহজ (Pro plan)। নিজের dump থেকে: `pg_restore --no-owner --no-privileges -d <নতুন project> public.dump`।
3. `supabase/optional/all_cron.sql` আবার চালান (cron job backup-এ আসে না), function secrets আবার বসান (deploy workflow), Vault-এর `fraud_hash_secret` আগের মানেই বসান; নইলে fraud network-এর পুরোনো record মিলবে না।
4. Meta-র token জীবিত আছে কি না channel-এর স্ট্যাটাসে দেখুন; মেয়াদ গেলে owner-কে আবার connect করতে বলুন।
5. `ops-health` চালিয়ে দেখুন (watchdog workflow, "Run workflow")।

## ৬. Backup-এর alert

`backup.sh` প্রতিবার ফল (`ok`, আকার, সময়) `backup_runs` table-এ লেখে। শেষ run ব্যর্থ হলে `backup_failed`, শেষ সফল run ৮ দিনের বেশি পুরোনো হলে `backup_stale` আসে। **Supabase dashboard-এর নিজের daily backup এখান থেকে দেখা যায় না**; সেটা dashboard-এ দেখতে হবে।
