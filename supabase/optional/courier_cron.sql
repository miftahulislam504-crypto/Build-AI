-- OPTIONAL but needed for automatic tracking. Run once in the Supabase SQL editor, after deploying the
-- courier-worker function and running the Phase 7 migration.
--
-- Every 15 minutes the database calls courier-worker, which asks each courier about the parcels that
-- are on their way, updates the orders, and emails the owner when a parcel came back, was cancelled or
-- was only partly delivered. A parcel is asked about at most every COURIER_POLL_MINUTES (default 30)
-- and for COURIER_POLL_MAX_DAYS (default 30) after booking.
-- Without this the app still books parcels; the owner can refresh a parcel by hand on the order screen
-- and change the order status by hand, but nothing updates by itself.
--
-- Needs the pg_cron and pg_net extensions (Database, Extensions in the dashboard).
-- The two vault secrets are the same ones embed_cron.sql and messenger_cron.sql create. If you already
-- ran one of those files, delete the two create_secret lines here (creating them twice is an error).
-- Do not commit this file with real values.

select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'project_url');
select vault.create_secret('YOUR-SERVICE-ROLE-KEY', 'service_role_key');

select cron.schedule(
  'courier-worker-every-15-minutes',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/courier-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
