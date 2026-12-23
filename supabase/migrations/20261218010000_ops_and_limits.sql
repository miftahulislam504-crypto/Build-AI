-- Reliability fixes from the Phase 0 audit (docs/system-audit/RISK_REGISTER.md).
--   R-13  rate limit and size limit for the public API
--   R-19  who changed an order (order_events.actor)
--   R-16  the key version that made each fraud hash
--   R-10, R-11, R-15  one health check that says what is wrong (queue, replies, cron, payments)

-- ---------------------------------------------------------------------------
-- R-13: request counters. One row per bucket and time window. The Edge Function counts every request of an API
-- key (and every failed sign-in per address) and refuses the ones above the limit.
-- ---------------------------------------------------------------------------

create table public.api_rate_limits (
  bucket       text not null,
  window_start timestamptz not null,
  hits         integer not null default 0,
  primary key (bucket, window_start)
);

alter table public.api_rate_limits enable row level security;
revoke all on public.api_rate_limits from anon, authenticated;

create function public.api_rate_hit(p_bucket text, p_limit integer, p_window_seconds integer default 60)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_hits  integer;
begin
  if p_bucket is null or char_length(p_bucket) > 200 or p_limit < 1 or p_window_seconds < 1 then
    raise exception 'invalid rate limit call';
  end if;
  v_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into public.api_rate_limits as r (bucket, window_start, hits)
  values (p_bucket, v_start, 1)
  on conflict (bucket, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;

  -- Old windows are of no use. Clean a little on one call in a hundred instead of needing a cron job.
  if random() < 0.01 then
    delete from public.api_rate_limits where window_start < now() - interval '1 day';
  end if;

  return jsonb_build_object(
    'allowed', v_hits <= p_limit,
    'hits', v_hits,
    'retry_after', greatest(1, ceil(extract(epoch from (v_start + make_interval(secs => p_window_seconds) - now())))::integer)
  );
end;
$$;

revoke execute on function public.api_rate_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.api_rate_hit(text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- R-19: the history of an order says who did it: the signed-in owner, the AI, the courier sync, or the system
-- (the service role: a webhook, a job). Filled by a trigger, so every existing and future insert is covered.
-- Rows written before this migration stay empty ("unknown").
-- ---------------------------------------------------------------------------

alter table public.order_events
  add column if not exists actor    text,
  add column if not exists actor_id uuid;

alter table public.order_events
  add constraint order_events_actor_check check (actor is null or actor in ('owner', 'ai', 'courier', 'system'));

create function public.order_events_set_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source text;
begin
  if new.actor is not null then
    return new;
  end if;
  if auth.uid() is not null then
    new.actor := 'owner';
    new.actor_id := auth.uid();
  elsif new.kind = 'courier' then
    new.actor := 'courier';
  elsif new.kind = 'created' then
    select o.source into v_source from public.orders o where o.id = new.order_id;
    new.actor := case when v_source in ('messenger', 'whatsapp', 'playground') then 'ai' else 'system' end;
  else
    new.actor := 'system';
  end if;
  return new;
end;
$$;

create trigger order_events_actor
  before insert on public.order_events
  for each row execute function public.order_events_set_actor();

-- ---------------------------------------------------------------------------
-- R-16: every stored hash says which key made it. Today there is one key (version 1). A new key would be
-- named fraud_hash_secret_v2 in Vault and fraud_hash_version() raised to 2; rows made with the old key keep
-- version 1 and are looked up with fraud_hash(value, 1). See docs/runbooks/fraud-hash-rotation.md.
-- ---------------------------------------------------------------------------

alter table public.fraud_signals add column if not exists hash_version smallint not null default 1;
alter table public.fraud_events  add column if not exists hash_version smallint not null default 1;
alter table public.fraud_appeals add column if not exists hash_version smallint not null default 1;

create function public.fraud_hash_version()
returns smallint
language sql
immutable
set search_path = ''
as $$ select 1::smallint $$;

create function public.fraud_hash(p_value text, p_version smallint)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  if p_value is null or p_version is null or p_version < 1 then
    return null;
  end if;
  select ds.decrypted_secret into v_secret
    from vault.decrypted_secrets ds
   where ds.name = case when p_version = 1 then 'fraud_hash_secret' else 'fraud_hash_secret_v' || p_version::text end
   limit 1;
  if v_secret is null then
    return null;
  end if;
  return encode(extensions.hmac(p_value, v_secret, 'sha256'), 'hex');
exception
  when undefined_table or invalid_schema_name or insufficient_privilege then
    return null;
end;
$$;

revoke execute on function public.fraud_hash_version() from public, anon, authenticated;
revoke execute on function public.fraud_hash(text, smallint) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- R-10, R-11, R-15: one health check. It returns what is wrong right now, as a list. The ops-health Edge
-- Function serves it to a watchdog that fails (and so emails the owner) when the list is not empty.
-- No customer names, phones or message text are in the answer: only counts and ages.
-- ---------------------------------------------------------------------------

create function public.ops_health()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_problems jsonb := '[]'::jsonb;
  v_n        bigint;
  v_age      numeric;
  v_job      record;
  v_has_cron boolean := to_regclass('cron.job') is not null;
  v_last     timestamptz;
begin
  -- Customer messages waiting too long: the sweep is not running or a worker is stuck.
  select count(*), coalesce(round(extract(epoch from now() - min(created_at)) / 60), 0)
    into v_n, v_age
    from public.channel_events
   where kind <> 'echo' and status in ('pending', 'processing') and created_at < now() - interval '10 minutes';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'queue_backlog', 'severity', 'critical', 'count', v_n,
      'detail', format('%s customer message(s) have waited more than 10 minutes; the oldest %s minutes. Check the channel-worker cron job and the function logs.', v_n, v_age));
  end if;

  -- Messages that could not be handled after every try.
  select count(*) into v_n from public.channel_events
   where kind <> 'echo' and status = 'failed' and processed_at > now() - interval '24 hours';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'failed_events', 'severity', case when v_n >= 5 then 'critical' else 'warning' end, 'count', v_n,
      'detail', format('%s customer message(s) failed in the last 24 hours (table channel_events, status failed, kept 30 days). Read the last_error column.', v_n));
  end if;

  -- Replies that were written but did not reach the customer.
  select count(*) into v_n from public.messages
   where role = 'assistant' and meta ->> 'delivery' = 'failed' and created_at > now() - interval '24 hours';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'undelivered_replies', 'severity', case when v_n >= 5 then 'critical' else 'warning' end, 'count', v_n,
      'detail', format('%s AI reply(ies) were not delivered in the last 24 hours (messages.meta.delivery = failed). Look at meta.delivery_error: an expired token or a closed window needs the owner.', v_n));
  end if;
  select count(*) into v_n from public.messages
   where role = 'assistant' and meta ->> 'delivery' = 'pending' and created_at < now() - interval '30 minutes';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'replies_stuck', 'severity', 'critical', 'count', v_n,
      'detail', format('%s reply(ies) are still waiting for another send attempt after 30 minutes. The sweep is not retrying them.', v_n));
  end if;

  -- AI errors in the last hour.
  select count(*) into v_n from public.ai_runs where status = 'error' and created_at > now() - interval '1 hour';
  if v_n >= 10 then
    v_problems := v_problems || jsonb_build_object('code', 'ai_errors', 'severity', 'critical', 'count', v_n,
      'detail', format('%s AI turns ended in an error in the last hour. Check the model key, quota and the Gemini status.', v_n));
  end if;

  -- Courier bookings stuck mid-way: a duplicate booking is possible if someone books again.
  select count(*) into v_n from public.orders where courier_status = 'booking' and courier_synced_at < now() - interval '10 minutes';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'courier_booking_stuck', 'severity', 'critical', 'count', v_n,
      'detail', format('%s courier booking(s) have been "booking" for over 10 minutes. Check with the courier before booking again.', v_n));
  end if;

  -- Stock below zero.
  select count(*) into v_n from public.items where stock < 0;
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'negative_stock', 'severity', 'warning', 'count', v_n,
      'detail', format('%s item(s) have negative stock.', v_n));
  end if;

  -- Money: an approved payment with no plan or credits is a customer who paid and got nothing.
  select count(*) into v_n from public.payments p
   where p.status = 'approved' and p.kind = 'plan' and p.shop_id is not null
     and not exists (select 1 from public.plan_grants g where g.payment_id = p.id);
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'payment_without_plan', 'severity', 'critical', 'count', v_n,
      'detail', format('%s approved plan payment(s) have no plan grant.', v_n));
  end if;
  select count(*) into v_n from public.payments p
   where p.status = 'approved' and p.kind = 'message_pack' and p.shop_id is not null
     and not exists (select 1 from public.credits c where c.payment_id = p.id);
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'payment_without_credits', 'severity', 'critical', 'count', v_n,
      'detail', format('%s approved message pack payment(s) have no credits.', v_n));
  end if;
  select count(*), coalesce(round(extract(epoch from now() - min(created_at)) / 3600), 0) into v_n, v_age
    from public.payments where status = 'pending' and created_at < now() - interval '48 hours';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'payments_waiting', 'severity', 'warning', 'count', v_n,
      'detail', format('%s payment(s) have waited for approval more than 48 hours; the oldest %s hours.', v_n, v_age));
  end if;

  -- Jobs that never ran: messages past their expiry date, plans that ended but are still set.
  select count(*) into v_n from public.messages where expires_at < now() - interval '3 hours';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'messages_not_deleted', 'severity', 'warning', 'count', v_n,
      'detail', 'Messages past their expiry date are not being deleted: the ai-delete-expired-messages cron job is not running.');
  end if;
  select count(*) into v_n from public.shops where plan_id is not null and plan_expires_at < now() - interval '1 day';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'plans_not_ended', 'severity', 'critical', 'count', v_n,
      'detail', format('%s shop(s) kept a plan that ended more than a day ago: the billing-expire-plans cron job is not running.', v_n));
  end if;

  -- The scheduled jobs themselves. (name, longest quiet time in minutes, severity if it is missing or silent)
  if not v_has_cron then
    v_problems := v_problems || jsonb_build_object('code', 'cron_not_installed', 'severity', 'critical', 'count', 1,
      'detail', 'The pg_cron extension is not installed, so no scheduled job runs. Run supabase/optional/all_cron.sql.');
  else
    for v_job in
      select * from (values
        ('channel-worker-every-minute', 10, 'critical'),
        ('billing-expire-plans', 30, 'critical'),
        ('ai-delete-expired-messages', 180, 'warning'),
        ('billing-worker-hourly', 180, 'warning'),
        ('courier-worker-every-15-minutes', 60, 'warning'),
        ('embed-items-every-2-min', 30, 'warning')
      ) as j(name, quiet_minutes, severity)
    loop
      execute 'select max(d.end_time) from cron.job j join cron.job_run_details d on d.jobid = j.jobid
                where j.jobname = $1 and j.active and d.status = ''succeeded'''
        into v_last using v_job.name;
      if v_last is null or v_last < now() - make_interval(mins => v_job.quiet_minutes) then
        v_problems := v_problems || jsonb_build_object('code', 'cron_job_silent', 'severity', v_job.severity, 'count', 1,
          'detail', format('The cron job %s has not succeeded in the last %s minutes (or is not scheduled). Run supabase/optional/all_cron.sql.', v_job.name, v_job.quiet_minutes));
      end if;
    end loop;
  end if;

  return jsonb_build_object('ok', jsonb_array_length(v_problems) = 0, 'checked_at', now(), 'problems', v_problems);
end;
$$;

revoke execute on function public.ops_health() from public, anon, authenticated;
grant execute on function public.ops_health() to service_role;
