# Incident ও rollback rehearsal (Release 6)

## Sandbox-এ যা চালানো হয়েছে (২৩ ডিসেম্বর ২০২৬, আসল PostgreSQL 16; Supabase নয়)

| ঘটনা | ধরা পড়ল | সামলানোর পর |
|---|---|---|
| Channel-এর token বাতিল | `channel_needs_reconnect` | connect করার পর সরে গেল |
| Message ২০ মিনিট অপেক্ষায় | `queue_backlog` | message শেষ হলে সরে গেল |
| ভুল signature বারবার | `webhook_signature_failures` | থামার পর সরে গেল |
| ভুল key বারবার | `access_denied_spike` | পরীক্ষা শেষে মুছে ফেলা |
| Backup ব্যর্থ (নষ্ট `gpg` দিয়ে `backup.sh`) | `backup_failed` | পরের সফল run-এ সরে যায় |
| Restore drill | `restore_drill.sh`: PASSED | - |
| নতুন migration-এর উপর আগের database test | সব পাস (পুরোনো জিনিস ভাঙেনি) | - |

Database অংশটি আবার চালাতে: `bash tools/audit/db/run.sh` (ফাইল `release6.sql`)।

## আসল project-এ যা আপনাকে করতে হবে (staging থাকলে সেখানে)

1. **Alert পৌঁছায় কি:** Watchdog workflow হাতে চালান। তারপর একটি test channel disconnect না করে, SQL editor-এ staging-এ `select public.note_security_event('bad_signature', 'messenger-webhook') from generate_series(1, 10);` চালান, আবার Watchdog চালান: run ব্যর্থ হবে ও email আসবে। শেষে `delete from public.security_events;`।
2. **Functions rollback:** আগের commit থেকে Deploy functions চালান, smoke test (`bad-deploy.md`), তারপর নতুনটি আবার দিন। কত মিনিট লাগল লিখুন।
3. **Web rollback:** Vercel-এ আগের deployment Promote করুন, তারপর ফিরিয়ে আনুন।

Database migration rollback করা হয় না; এই release-এর migration শুধু যোগ করে, তাই আগের functions তার সঙ্গে চলে।

## ঘটনার পরে লিখবেন (post-incident review)

- কখন শুরু, কখন ধরা পড়ল, কীভাবে (alert / দোকানদার / নিজে)।
- কতটি দোকান ও কতজন customer ক্ষতিগ্রস্ত; টাকা, stock, order মিলিয়ে দেখা হয়েছে কি।
- মূল কারণ; কী করে থামানো হলো; কত সময় লাগল।
- আবার না হওয়ার জন্য কোন test বা alert যোগ হলো।
