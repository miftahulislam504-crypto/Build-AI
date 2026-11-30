-- OPTIONAL. Run once in the Supabase SQL editor, after deploying the content-worker function and
-- running the Phase 9 migration.
--
-- Once a day, at 02:00 in Bangladesh (20:00 UTC), the database calls content-worker, which writes the
-- day's sample product chips for the nine categories (the plan's "daily chips"). The app only reads
-- that cache. Without this the app still works: it shows the built-in chips.
--
-- Needs the pg_cron and pg_net extensions (Database, Extensions in the dashboard).
-- The two vault secrets are the same ones the other cron files create. If you already ran one of
-- those files, delete the two create_secret lines here (creating them twice is an error).
-- Do not commit this file with real values.

select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'project_url');
select vault.create_secret('YOUR-SERVICE-ROLE-KEY', 'service_role_key');

select cron.schedule(
  'content-worker-daily',
  '0 20 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/content-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);
