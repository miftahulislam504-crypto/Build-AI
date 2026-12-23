-- S4 (strengthening plan, Release 4, workstream E): courier booking, tracking and login hardening.
-- Server only: nothing here is granted to the app. Three parts.
--
--  1. E2  courier_booking_attempts. Every booking attempt is written down with its outcome (started, succeeded,
--         failed, unknown). A booking that got no answer is "unknown": the order is not booked again blindly, the
--         courier is asked for the reference first, or the owner confirms by hand (two presses of Book).
--  2. E3  orders.courier_sync_failures and courier_due_parcels(). A parcel whose check keeps failing is asked about
--         less and less often (30, 60, 120, 240, at most 360 minutes), and the count is reset by one good answer.
--  3. E4  courier_secrets lease columns, courier_lease_try / courier_lease_release and courier_secret_save_if.
--         One worker at a time renews a Pathao token, and a renewed token never overwrites a login the owner
--         has just replaced.
--
-- courier_record_status is the one function copied from 20261123000000_couriers.sql; only the marked line is new.

-- ---------------------------------------------------------------------------
-- 1. Booking attempts
-- ---------------------------------------------------------------------------

create table public.courier_booking_attempts (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.orders (id) on delete cascade,
  shop_id      uuid not null references public.shops (id) on delete cascade,
  provider     text not null check (provider in ('steadfast', 'pathao', 'redx', 'paperfly', 'carrybee')),
  -- What was sent to the courier as our reference (BAI-12, BAI-12-2 ...).
  reference    text not null check (char_length(reference) <= 64),
  status       text not null default 'started' check (status in ('started', 'succeeded', 'failed', 'unknown')),
  -- What was sent, so a parcel found later can be saved with the same numbers.
  cod_amount   numeric(12,2),
  weight_grams integer,
  -- Only the kind of error and the HTTP code. Never an answer body, a login or customer data.
  error_kind   text check (error_kind is null or error_kind in ('auth', 'validation', 'rejected', 'unavailable', 'unsupported', 'unexpected')),
  http_status  integer check (http_status is null or http_status between 100 and 599),
  note         text check (note is null or char_length(note) <= 200),
  -- Set when the owner pressed Book after an unknown attempt and was told to check the courier first.
  ack_at       timestamptz,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);

create index courier_booking_attempts_order_idx on public.courier_booking_attempts (order_id, started_at desc);
create index courier_booking_attempts_open_idx on public.courier_booking_attempts (order_id) where status in ('started', 'unknown');

alter table public.courier_booking_attempts enable row level security;
revoke all on public.courier_booking_attempts from anon, authenticated;

comment on table public.courier_booking_attempts is
  'S4/E2: one row per booking attempt. Server only. started = the courier is being called, unknown = no answer (a parcel may exist), failed = a clear no, succeeded = the parcel is saved on the order.';

-- A booking starts. The order must be claimed for this courier (courier_claim ran).
create function public.courier_attempt_start(
  p_order_id     uuid,
  p_provider     text,
  p_reference    text,
  p_cod_amount   numeric default null,
  p_weight_grams integer default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_id    uuid;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.' using hint = 'not_found';
  end if;
  if v_order.courier_status is distinct from 'booking' or v_order.courier_provider is distinct from p_provider then
    raise exception 'The booking of this order is no longer open.' using hint = 'not_claimed';
  end if;
  insert into public.courier_booking_attempts (order_id, shop_id, provider, reference, cod_amount, weight_grams)
  values (v_order.id, v_order.shop_id, p_provider, p_reference, p_cod_amount, p_weight_grams)
  returning id into v_id;
  return v_id;
end;
$$;

-- The outcome of an attempt. An attempt that is still open (started or unknown) can be settled once;
-- a succeeded or failed attempt never changes again.
create function public.courier_attempt_finish(
  p_attempt_id  uuid,
  p_status      text,
  p_error_kind  text default null,
  p_http_status integer default null,
  p_note        text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('succeeded', 'failed', 'unknown') then
    raise exception 'Not a final outcome: %.', p_status;
  end if;
  update public.courier_booking_attempts
     set status = p_status,
         error_kind = p_error_kind,
         http_status = p_http_status,
         note = nullif(left(btrim(coalesce(p_note, '')), 200), ''),
         finished_at = now()
   where id = p_attempt_id
     and status in ('started', 'unknown');
  return found;
end;
$$;

-- Before an order is booked: is an earlier attempt still open?
--   clear   - nothing open (or the order already has its parcel: open attempts are closed as succeeded)
--   running - a booking started less than 5 minutes ago (courier_claim will refuse a second one)
--   unknown - an earlier attempt never got an answer and its 5 minutes are over. It is marked unknown here.
create function public.courier_attempt_check(p_shop_id uuid, p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_att   public.courier_booking_attempts;
begin
  select * into v_order from public.orders where id = p_order_id and shop_id = p_shop_id for update;
  if not found then
    return jsonb_build_object('state', 'clear');
  end if;

  if v_order.courier_consignment_id is not null then
    update public.courier_booking_attempts
       set status = 'succeeded', finished_at = coalesce(finished_at, now())
     where order_id = v_order.id and status in ('started', 'unknown');
    return jsonb_build_object('state', 'clear');
  end if;

  if v_order.courier_status = 'booking' and v_order.courier_synced_at is not null
     and v_order.courier_synced_at > now() - interval '5 minutes' then
    return jsonb_build_object('state', 'running');
  end if;

  select * into v_att
    from public.courier_booking_attempts
   where order_id = v_order.id and status in ('started', 'unknown')
   order by started_at desc
   limit 1;
  if not found then
    return jsonb_build_object('state', 'clear');
  end if;

  if v_att.status = 'started' then
    update public.courier_booking_attempts
       set status = 'unknown', finished_at = now(), note = coalesce(note, 'no outcome was recorded')
     where id = v_att.id;
  end if;

  return jsonb_build_object(
    'state', 'unknown',
    'attempt_id', v_att.id,
    'provider', v_att.provider,
    'reference', v_att.reference,
    'cod_amount', v_att.cod_amount,
    'weight_grams', v_att.weight_grams,
    'ack_at', v_att.ack_at
  );
end;
$$;

-- The owner pressed Book after an unknown attempt: remember that they were told to check the courier.
-- A second press after at least 10 seconds (and within 15 minutes) counts as "I checked".
-- Returns the time of the acknowledgement; an older one than 15 minutes is replaced.
create function public.courier_attempt_ack(p_shop_id uuid, p_order_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_att public.courier_booking_attempts;
begin
  select a.* into v_att
    from public.courier_booking_attempts a
   where a.order_id = p_order_id and a.shop_id = p_shop_id and a.status in ('started', 'unknown')
   order by a.started_at desc
   limit 1
     for update;
  if not found then
    return null;
  end if;
  if v_att.ack_at is null or v_att.ack_at < now() - interval '15 minutes' then
    update public.courier_booking_attempts set ack_at = now() where id = v_att.id returning ack_at into v_att.ack_at;
  end if;
  return v_att.ack_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Checking parcels: fewer checks for a parcel that keeps failing
-- ---------------------------------------------------------------------------

alter table public.orders
  add column courier_sync_failures integer not null default 0 check (courier_sync_failures >= 0);

comment on column public.orders.courier_sync_failures is
  'S4/E3: checks of this parcel that failed in a row. Reset by one good answer. Makes the next check wait longer.';

-- A check failed (the courier was down, the answer made no sense, the courier is no longer connected).
-- The check is noted so the parcel leaves the front of the queue, and the next one waits longer.
create function public.courier_sync_failed(p_order_id uuid)
returns integer
language sql
security definer
set search_path = ''
as $$
  update public.orders
     set courier_synced_at = now(),
         courier_sync_failures = least(courier_sync_failures + 1, 10)
   where id = p_order_id
     and courier_consignment_id is not null
  returning courier_sync_failures;
$$;

-- courier_record_status, from 20261123000000_couriers.sql. New: a good answer resets the failure count.
create or replace function public.courier_record_status(
  p_order_id     uuid,
  p_status_raw   text,
  p_status_label text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order   public.orders;
  v_changed boolean;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.courier_consignment_id is null then
    return false;
  end if;

  v_changed := nullif(btrim(coalesce(p_status_raw, '')), '') is not null
               and v_order.courier_status is distinct from p_status_raw;

  update public.orders
     set courier_synced_at = now(),
         courier_status = case when v_changed then p_status_raw else courier_status end,
         courier_status_label = case when v_changed then coalesce(p_status_label, p_status_raw) else courier_status_label end,
         -- S4/E3: the courier answered, so the next check is on time again.
         courier_sync_failures = case when nullif(btrim(coalesce(p_status_raw, '')), '') is not null then 0 else courier_sync_failures end
   where id = v_order.id;

  if v_changed then
    insert into public.order_events (order_id, shop_id, kind, note)
    values (v_order.id, v_order.shop_id, 'courier',
            left(public.courier_display_name(v_order.courier_provider) || ': ' || coalesce(nullif(btrim(coalesce(p_status_label, '')), ''), p_status_raw), 1000));
  end if;
  return v_changed;
end;
$$;

-- The parcels to check now, oldest check first. The wait after a check is p_poll_minutes, doubled for every failure
-- in a row (30, 60, 120, 240 minutes with the default), and never more than 6 hours (or p_poll_minutes if that is longer).
create function public.courier_due_parcels(
  p_limit        integer,
  p_poll_minutes integer,
  p_booked_after timestamptz
)
returns setof public.orders
language sql
stable
security definer
set search_path = ''
as $$
  select o.*
    from public.orders o
   where o.courier_consignment_id is not null
     and o.status in ('booked', 'in_transit')
     and o.courier_booked_at > p_booked_after
     and (
       o.courier_synced_at is null
       or o.courier_synced_at < now() - make_interval(
            mins => greatest(p_poll_minutes, least(p_poll_minutes * (2 ^ least(o.courier_sync_failures, 4))::integer, 360)))
     )
   order by o.courier_synced_at asc nulls first
   limit greatest(p_limit, 1)
$$;

-- ---------------------------------------------------------------------------
-- 3. The login of an account: one renewer at a time, and no overwrite of a new login
-- ---------------------------------------------------------------------------

alter table public.courier_secrets
  add column refresh_holder text,
  add column refresh_until  timestamptz;

comment on column public.courier_secrets.refresh_holder is
  'S4/E4: who is renewing the Pathao token right now (a random id per request). With refresh_until it is a short lease.';

-- Takes the renewal lease for p_seconds. True when this holder has it (a free lease, an expired one, or its own).
create function public.courier_lease_try(p_account_id uuid, p_holder text, p_seconds integer default 30)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.courier_secrets
     set refresh_holder = p_holder,
         refresh_until = now() + make_interval(secs => greatest(least(p_seconds, 120), 1))
   where account_id = p_account_id
     and (refresh_until is null or refresh_until < now() or refresh_holder = p_holder);
  return found;
end;
$$;

create function public.courier_lease_release(p_account_id uuid, p_holder text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.courier_secrets
     set refresh_holder = null, refresh_until = null
   where account_id = p_account_id and refresh_holder = p_holder;
$$;

-- Saves new ciphertext only when the stored one is still the one the caller read. False means someone else
-- saved in between (the owner connected again, or another worker renewed first): the caller drops its write.
create function public.courier_secret_save_if(p_account_id uuid, p_expected text, p_ciphertext text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.courier_secrets
     set ciphertext = p_ciphertext, updated_at = now()
   where account_id = p_account_id and ciphertext = p_expected;
  return found;
end;
$$;

-- ---------------------------------------------------------------------------
-- Server only
-- ---------------------------------------------------------------------------

revoke execute on function public.courier_attempt_start(uuid, text, text, numeric, integer) from public, anon, authenticated;
revoke execute on function public.courier_attempt_finish(uuid, text, text, integer, text) from public, anon, authenticated;
revoke execute on function public.courier_attempt_check(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.courier_attempt_ack(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.courier_sync_failed(uuid) from public, anon, authenticated;
revoke execute on function public.courier_due_parcels(integer, integer, timestamptz) from public, anon, authenticated;
revoke execute on function public.courier_lease_try(uuid, text, integer) from public, anon, authenticated;
revoke execute on function public.courier_lease_release(uuid, text) from public, anon, authenticated;
revoke execute on function public.courier_secret_save_if(uuid, text, text) from public, anon, authenticated;

grant execute on function public.courier_attempt_start(uuid, text, text, numeric, integer) to service_role;
grant execute on function public.courier_attempt_finish(uuid, text, text, integer, text) to service_role;
grant execute on function public.courier_attempt_check(uuid, uuid) to service_role;
grant execute on function public.courier_attempt_ack(uuid, uuid) to service_role;
grant execute on function public.courier_sync_failed(uuid) to service_role;
grant execute on function public.courier_due_parcels(integer, integer, timestamptz) to service_role;
grant execute on function public.courier_lease_try(uuid, text, integer) to service_role;
grant execute on function public.courier_lease_release(uuid, text) to service_role;
grant execute on function public.courier_secret_save_if(uuid, text, text) to service_role;
