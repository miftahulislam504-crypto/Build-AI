-- Release 6: the new alerts and the Admin snapshot. It is also the incident drill: make the incident, see the alert,
-- do what the runbook says, see the alert go. Runs after release5.sql.
\set ON_ERROR_STOP on
reset role;

create function t.alert(p_code text) returns boolean language sql as
  $$ select exists (select 1 from jsonb_array_elements(public.ops_health_extra()) e where e->>'code' = p_code) $$;

delete from public.security_events;
delete from public.backup_runs;

-- Wrong signatures (a changed app secret looks like this).
select public.note_security_event('bad_signature', 'messenger-webhook') from generate_series(1, 9);
select t.ok('R6 signature: 9 refusals are not an alert', not t.alert('webhook_signature_failures'));
select public.note_security_event('bad_signature', 'whatsapp-webhook');
select t.ok('R6 signature: 10 refusals are an alert that names the functions',
  (select count(*) = 1 from jsonb_array_elements(public.ops_health_extra()) e
    where e->>'code' = 'webhook_signature_failures' and (e->>'count')::int = 10
      and e->>'detail' like '%messenger-webhook, whatsapp-webhook%'));
update public.security_events set hour = hour - interval '3 hours';
select t.ok('R6 signature: the alert goes once the refusals stop', not t.alert('webhook_signature_failures'));

-- Refused keys.
select public.note_security_event('access_denied', 'public-api') from generate_series(1, 30);
select t.ok('R6 access: 30 refusals are an alert', t.alert('access_denied_spike'));
select t.ok('R6 access: one row per hour however many refusals',
  (select count(*) = 1 and sum(n) = 30 from public.security_events where kind = 'access_denied'));
update public.security_events set n = 10000 where kind = 'access_denied';
select public.note_security_event('access_denied', 'public-api');
select t.ok('R6 access: the count of one hour stops at its limit',
  (select n = 10000 from public.security_events where kind = 'access_denied'));
insert into public.security_events (kind, source, hour) values ('access_denied', 'admin', now() - interval '40 days');
select public.note_security_event('access_denied', 'ops-test');
select t.ok('R6 access: counts older than 30 days are dropped',
  (select count(*) = 0 from public.security_events where hour < now() - interval '30 days'));
select t.raises('R6 access: free text cannot be stored as the source',
  $q$ select public.note_security_event('access_denied', '+8801711223344') $q$);
delete from public.security_events;

-- Backups.
select t.ok('R6 backup: a project that never used the script has no backup alert',
  not t.alert('backup_failed') and not t.alert('backup_stale'));
insert into public.backup_runs (ok, created_at) values (true, now() - interval '9 days');
select t.ok('R6 backup: a good backup 9 days old is stale', t.alert('backup_stale'));
insert into public.backup_runs (ok, created_at) values (false, now() - interval '1 minute');
select t.ok('R6 backup: a failed run is an alert', t.alert('backup_failed'));
insert into public.backup_runs (ok, bytes) values (true, 100);
select t.ok('R6 backup: the next good run clears both', not t.alert('backup_failed') and not t.alert('backup_stale'));

-- Drill: a channel loses its token.
update public.channels set status = 'needs_reconnect' where id = 'aaaaaaaa-0000-0000-0000-0000000000c1';
select t.ok('R6 drill channel: detected', t.alert('channel_needs_reconnect'));
select t.ok('R6 drill channel: shown on the Admin screen',
  (public.admin_ops_snapshot() -> 'channels' ->> 'needs_reconnect')::int >= 1);
update public.channels set status = 'connected' where id = 'aaaaaaaa-0000-0000-0000-0000000000c1';
select t.ok('R6 drill channel: cleared after reconnecting', not t.alert('channel_needs_reconnect'));

-- Drill: the sweep stops and a customer waits.
delete from public.channel_events;
insert into public.channel_events (id, channel_id, shop_id, conversation_id, external_id, kind, text, status, created_at) values
  ('aaaaaaaa-0000-0000-0000-0000000e0901', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a',
   'aaaaaaaa-0000-0000-0000-0000000000d1', 'r6-drill', 'text', 'secret words', 'pending', now() - interval '20 minutes');
select t.ok('R6 drill queue: detected',
  public.ops_health() -> 'problems' @> '[{"code":"queue_backlog"}]');
select t.ok('R6 drill queue: the Admin screen shows the wait',
  (public.admin_ops_snapshot() -> 'queue' ->> 'oldest_minutes')::int >= 19);
select t.ok('R6 privacy: the snapshot holds no message, name or phone',
  public.admin_ops_snapshot()::text !~* 'secret words|Shop A|Shop B|\+?880[0-9]{9}|example\.test');
update public.channel_events set status = 'done', processed_at = now() where external_id = 'r6-drill';
select t.ok('R6 drill queue: cleared once the message is handled',
  not (public.ops_health() -> 'problems' @> '[{"code":"queue_backlog"}]'));

-- The app's users can reach none of it.
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select t.raises('R6 access: an owner cannot read the refusal counts', 'select * from public.security_events');
select t.raises('R6 access: an owner cannot write a backup result', 'insert into public.backup_runs (ok) values (true)');
select t.raises('R6 access: an owner cannot call the snapshot', 'select public.admin_ops_snapshot()');
select t.raises('R6 access: an owner cannot count events', $q$ select public.note_security_event('access_denied', 'admin') $q$);
reset role;
delete from public.backup_runs;
