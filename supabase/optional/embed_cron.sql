-- OPTIONAL. Run once in the Supabase SQL editor, after deploying the embed-items function.
-- It makes the database call embed-items every 2 minutes, so items and knowledge entries that
-- were saved while the app was closed (CSV import, API) still get their embeddings.
--
-- Replace the two placeholders first. Do not commit this file with real values.
-- Needs the pg_cron and pg_net extensions (Database, Extensions in the dashboard).

select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'project_url');
select vault.create_secret('YOUR-SERVICE-ROLE-KEY', 'service_role_key');

select cron.schedule(
  'embed-items-every-2-min',
  '*/2 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/embed-items',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{}'::jsonb
  );
  $$
);
