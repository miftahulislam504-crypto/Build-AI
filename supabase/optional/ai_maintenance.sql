-- OPTIONAL. Run once in the Supabase SQL editor (needs the pg_cron extension).
--
-- 1. Deletes chat messages after they expire (messages.expires_at, 90 days by default).
-- 2. Wakes up shops whose AI stopped because of the daily limit, once the Bangladesh day has
--    rolled over. The AI worker also re-checks the real remaining count on every message, so this
--    only keeps the state shown in the app honest.
-- 3. Deletes the model-run history after 180 days (Release 5). ai_runs gets a row for every reply and ai_token_log a
--    row for every summary, content draft, ad plan and chip run; neither holds customer text. The budget email
--    reads the current month and the usage alert the last 8 days, so nothing that is read is older than that. Change
--    the 180 if you want to keep more.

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

select cron.schedule(
  'ai-delete-old-runs',
  '41 3 * * *',
  $$
    delete from public.ai_runs      where created_at < now() - interval '180 days';
    delete from public.ai_token_log where created_at < now() - interval '180 days';
  $$
);
