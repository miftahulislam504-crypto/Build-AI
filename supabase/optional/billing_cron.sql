-- Phase 11: scheduled jobs for billing. Run once in the Supabase SQL editor, after deploying the
-- billing-worker function and running the Phase 11 migration. Needs the pg_cron and pg_net extensions
-- (Database, Extensions in the dashboard).
--
-- 1. billing-expire-plans (every 10 minutes): ends the plans whose end date plus the grace days has passed,
--    so the AI agent stops. Pure SQL, no URL needed. The migration registers it by itself when pg_cron was
--    already on; run it here if you enabled pg_cron afterwards. WITHOUT THIS JOB A PLAN NEVER RUNS OUT.
-- 2. billing-worker (every hour): sends the reminder emails (a plan ends soon, a plan ended).
--
-- The two vault secrets are the same ones embed_cron.sql, messenger_cron.sql and courier_cron.sql create. If you
-- already ran one of those files, delete the two create_secret lines here (creating them twice is an error).
-- Do not commit this file with real values.

select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'project_url');
select vault.create_secret('YOUR-SERVICE-ROLE-KEY', 'service_role_key');

select cron.schedule('billing-expire-plans', '*/10 * * * *', 'select public.billing_expire_plans();');

select cron.schedule(
  'billing-worker-hourly',
  '7 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/billing-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{}'::jsonb
  );
  $$
);

-- To stop a job: select cron.unschedule('billing-worker-hourly');
