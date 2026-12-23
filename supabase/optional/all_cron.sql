-- ONE file for every scheduled job (R-10). Run it ONCE in the Supabase SQL editor, after the first deploy, and run it
-- again after changing the project URL or the service key. It is safe to run many times: it replaces the two
-- secrets and re-creates each job under the same name, so nothing doubles.
--
-- Needs the pg_cron and pg_net extensions: Database, Extensions in the dashboard, turn both on first.
-- This file replaces running embed_cron.sql, messenger_cron.sql, courier_cron.sql, content_cron.sql,
-- billing_cron.sql and ai_maintenance.sql one by one. Those files still work; do not run both.
--
-- Fill in the two values below. Do not commit this file with real values.
--
-- What each job does:
--   channel-worker-every-minute   answers messages left waiting, sends order reminders, cleans old events
--   embed-items-every-2-min       makes the search index for new or changed products
--   courier-worker-every-15-minutes   updates parcel tracking
--   content-worker-daily          prepares the festival and season content ideas
--   billing-worker-hourly         plan reminders and the AI spending alert
--   billing-expire-plans          ends plans that have run out
--   ai-delete-expired-messages    deletes chat messages past their keep time (privacy)
--   ai-daily-limit-reset          lets shops that hit the daily AI limit start again at midnight Dhaka time
--   ai-delete-old-runs            deletes the model-run history (ai_runs, ai_token_log) after 180 days
-- The watchdog (.github/workflows/watchdog.yml) checks every hour that these jobs really ran.

delete from vault.secrets where name in ('project_url', 'service_role_key');
select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'project_url');
select vault.create_secret('YOUR-SERVICE-ROLE-KEY', 'service_role_key');

-- Jobs that call an Edge Function.
do $cron$
declare
  j record;
begin
  for j in
    select * from (values
      ('channel-worker-every-minute',       '* * * * *',    'channel-worker'),
      ('embed-items-every-2-min',           '*/2 * * * *',  'embed-items'),
      ('courier-worker-every-15-minutes',   '*/15 * * * *', 'courier-worker'),
      ('content-worker-daily',              '0 20 * * *',   'content-worker'),
      ('billing-worker-hourly',             '7 * * * *',    'billing-worker')
    ) as t(job_name, schedule, fn)
  loop
    perform cron.schedule(
      j.job_name,
      j.schedule,
      format(
        $cmd$
        select net.http_post(
          url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
                 || '/functions/v1/%s',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' ||
              (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
          ),
          body := '{}'::jsonb
        );
        $cmd$,
        j.fn
      )
    );
  end loop;
end
$cron$;

-- Jobs that only touch the database.
select cron.schedule('billing-expire-plans', '*/10 * * * *', 'select public.billing_expire_plans();');
select cron.schedule('ai-delete-expired-messages', '17 * * * *', 'delete from public.messages where expires_at < now();');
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

-- Check: this lists the jobs. Nine rows are expected.
select jobname, schedule, active from cron.job order by jobname;
