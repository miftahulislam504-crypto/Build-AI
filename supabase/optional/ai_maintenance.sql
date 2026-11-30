-- OPTIONAL. Run once in the Supabase SQL editor (needs the pg_cron extension).
--
-- 1. Deletes chat messages after they expire (messages.expires_at, 90 days by default).
-- 2. Wakes up shops whose AI stopped because of the daily limit, once the Bangladesh day has
--    rolled over. The AI worker also re-checks the real remaining count on every message, so this
--    only keeps the state shown in the app honest.

select cron.schedule(
  'ai-delete-expired-messages',
  '17 * * * *',
  $$ delete from public.messages where expires_at < now(); $$
);

-- 18:00 UTC is midnight in Bangladesh (UTC+6).
select cron.schedule(
  'ai-daily-limit-reset',
  '0 18 * * *',
  $$ update public.shops set ai_state = 'active' where ai_state = 'limit_reached' and plan_id is not null; $$
);
