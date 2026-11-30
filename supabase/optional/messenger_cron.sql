-- OPTIONAL but recommended. Run once in the Supabase SQL editor, after deploying the channel-worker
-- function and running the Phase 3 migration.
--
-- Every minute the database calls channel-worker, which
--   * answers customer messages that were left waiting (a worker stopped, or the chat was busy for long),
--   * sends the owner's optional reminders for half-finished orders (never between 22:00 and 08:00 Dhaka time),
--   * deletes expired Facebook logins and finished events older than 48 hours.
-- Without it the AI still answers every message right away; only those left-over cases wait, and
-- reminders are never sent.
--
-- Needs the pg_cron and pg_net extensions (Database, Extensions in the dashboard).
-- The two vault secrets below are the same ones embed_cron.sql creates. If you already ran that file,
-- delete the two create_secret lines here (creating them twice is an error).
-- Do not commit this file with real values.

select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'project_url');
select vault.create_secret('YOUR-SERVICE-ROLE-KEY', 'service_role_key');

select cron.schedule(
  'channel-worker-every-minute',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/channel-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{}'::jsonb
  );
  $$
);
