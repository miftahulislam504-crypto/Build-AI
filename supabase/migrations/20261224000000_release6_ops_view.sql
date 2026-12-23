-- Release 6, the rest (I2, I3): counts of refused requests, the result of each backup, and one snapshot for the
-- Admin health screen. Counts and times only: no customer data, no request content, no addresses.
-- Adds tables and functions. The only change to something that exists is ops_health_extra, whose two checks are kept.

-- ---------------------------------------------------------------------------
-- 1. Refused requests, counted per hour. One row per kind, function and hour, so a flood cannot fill the database.
-- ---------------------------------------------------------------------------
create table public.security_events (
  kind   text        not null check (kind in ('bad_signature', 'access_denied')),
  source text        not null check (source ~ '^[a-z][a-z-]{1,30}$'),
  hour   timestamptz not null,
  n      integer     not null default 1,
  primary key (kind, source, hour)
);
alter table public.security_events enable row level security;
revoke all on public.security_events from anon, authenticated;

create function public.note_security_event(p_kind text, p_source text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_hour timestamptz := date_trunc('hour', now());
begin
  update public.security_events set n = n + 1
   where kind = p_kind and source = p_source and hour = v_hour and n < 10000;
  if found then return; end if;
  insert into public.security_events as e (kind, source, hour) values (p_kind, p_source, v_hour)
  on conflict (kind, source, hour) do update set n = e.n + 1 where e.n < 10000;
  -- A new hour began: drop counts older than 30 days.
  if found then
    delete from public.security_events where hour < now() - interval '30 days';
  end if;
end $$;
revoke execute on function public.note_security_event(text, text) from public, anon, authenticated;
grant  execute on function public.note_security_event(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Backups. tools/backup/backup.sh writes one row each run, with the database password it already has.
-- ---------------------------------------------------------------------------
create table public.backup_runs (
  id         bigint generated always as identity primary key,
  ok         boolean not null,
  bytes      bigint not null default 0 check (bytes >= 0),
  created_at timestamptz not null default now()
);
alter table public.backup_runs enable row level security;
revoke all on public.backup_runs from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. More watchdog checks. A project that never ran backup.sh gets no backup alert.
-- ---------------------------------------------------------------------------
create or replace function public.ops_health_extra()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'severity', severity, 'count', n, 'detail', detail)), '[]'::jsonb)
  from (
    select 'channel_needs_reconnect' as code, 'warning' as severity, count(*) as n,
           'Channel(s) need reconnecting; customers get no AI reply there. See docs/runbooks/meta-outage.md.' as detail
      from public.channels where status = 'needs_reconnect'
    union all
    select 'courier_tracking_failing', 'warning', count(*),
           'Parcel(s) failed 5 or more tracking checks in a row. See docs/runbooks/courier-booking.md.'
      from public.orders where status = 'in_transit' and courier_sync_failures >= 5
    union all
    select 'webhook_signature_failures', 'warning',
           case when coalesce(sum(n), 0) >= 10 then sum(n) else 0 end,
           format('Requests with a wrong signature or secret were refused in the last 2 hours (%s). Compare META_APP_SECRET or BILLING_WEBHOOK_SECRET. See docs/runbooks/security-incident.md.',
                  string_agg(distinct source, ', '))
      from public.security_events
     where kind = 'bad_signature' and hour >= date_trunc('hour', now()) - interval '1 hour'
    union all
    select 'access_denied_spike', 'warning',
           case when coalesce(sum(n), 0) >= 30 then sum(n) else 0 end,
           format('Many requests were refused in the last 2 hours (%s): someone may be trying keys or the Admin screen. See docs/runbooks/security-incident.md.',
                  string_agg(distinct source, ', '))
      from public.security_events
     where kind = 'access_denied' and hour >= date_trunc('hour', now()) - interval '1 hour'
    union all
    select 'backup_failed', 'critical', count(*),
           'The last database backup failed. See docs/runbooks/backup-restore.md.'
      from (select ok from public.backup_runs order by created_at desc, id desc limit 1) last
     where not ok
    union all
    select 'backup_stale', 'warning', count(*),
           'The last good database backup is more than 8 days old. See docs/runbooks/backup-restore.md.'
      from (select max(created_at) as at from public.backup_runs where ok) good
     where good.at < now() - interval '8 days'
  ) p
  where n > 0
$$;
revoke execute on function public.ops_health_extra() from public, anon, authenticated;
grant  execute on function public.ops_health_extra() to service_role;

-- ---------------------------------------------------------------------------
-- 4. The Admin health screen (I3): how each part is doing now. Shops appear as the first 8 characters of their id.
-- ---------------------------------------------------------------------------
create function public.admin_ops_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'channels', (select jsonb_build_object(
        'connected',       count(*) filter (where status = 'connected' and not paused),
        'paused',          count(*) filter (where status = 'connected' and paused),
        'needs_reconnect', count(*) filter (where status = 'needs_reconnect'),
        'disconnected',    count(*) filter (where status = 'disconnected'))
      from public.channels),
    'queue', (select jsonb_build_object(
        'waiting',        count(*) filter (where status in ('pending', 'processing')),
        'retrying',       count(*) filter (where status = 'pending' and attempts > 0),
        'failed_24h',     count(*) filter (where status = 'failed' and processed_at > now() - interval '24 hours'),
        'oldest_minutes', coalesce(round(extract(epoch from now() - min(created_at) filter (where status in ('pending', 'processing'))) / 60), 0))
      from public.channel_events where kind <> 'echo'),
    'ai', (select jsonb_build_object(
        'turns_24h',            count(*),
        'errors_24h',           count(*) filter (where status = 'error'),
        'checks_failed_24h',    count(*) filter (where cardinality(guard_failures) > 0),
        'p95_latency_ms',       coalesce(round(percentile_cont(0.95) within group (order by latency_ms)), 0))
      from public.ai_runs where created_at > now() - interval '24 hours'),
    'billing', jsonb_build_object(
        'payments_pending',     (select count(*) from public.payments where status = 'pending'),
        'payments_approved_7d', (select count(*) from public.payments where status = 'approved' and decided_at > now() - interval '7 days'),
        'ledger_mismatches',    (select count(*) from public.credit_ledger_mismatches()),
        'shops_at_limit',       (select count(*) from public.shops where ai_state = 'limit_reached')),
    'courier', jsonb_build_object(
        'in_transit',           (select count(*) from public.orders where status = 'in_transit'),
        'booking_stuck',        (select count(*) from public.orders where courier_status = 'booking' and courier_synced_at < now() - interval '10 minutes'),
        'unknown_bookings_24h', (select count(*) from public.courier_booking_attempts where status = 'unknown' and ack_at is null and started_at > now() - interval '24 hours'),
        'tracking_failing',     (select count(*) from public.orders where status = 'in_transit' and courier_sync_failures >= 5)),
    'security', (select jsonb_build_object(
        'bad_signature_24h', coalesce(sum(n) filter (where kind = 'bad_signature'), 0),
        'access_denied_24h', coalesce(sum(n) filter (where kind = 'access_denied'), 0))
      from public.security_events where hour > now() - interval '24 hours'),
    'backup', jsonb_build_object(
        'last_run_ok',     (select ok from public.backup_runs order by created_at desc, id desc limit 1),
        'last_success_at', (select max(created_at) from public.backup_runs where ok)),
    'usage', (select coalesce(jsonb_agg(jsonb_build_object('shop', left(shop_id::text, 8), 'tokens', tokens) order by tokens desc), '[]'::jsonb)
      from (
        select shop_id, sum(input_tokens + output_tokens) as tokens
          from (
            select shop_id, input_tokens, output_tokens from public.ai_runs where created_at > now() - interval '24 hours'
            union all
            select shop_id, input_tokens, output_tokens from public.ai_token_log where created_at > now() - interval '24 hours' and shop_id is not null
          ) x
         group by shop_id
         order by 2 desc
         limit 10
      ) top)
  )
$$;
revoke execute on function public.admin_ops_snapshot() from public, anon, authenticated;
grant  execute on function public.admin_ops_snapshot() to service_role;
