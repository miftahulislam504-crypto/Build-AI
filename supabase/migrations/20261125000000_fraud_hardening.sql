-- Build AI - Phase 8 follow-up: fraud network hardening.
--
-- A new migration, not an edit of 20261124000000: that one may already be applied.
--
--  1. Decision 25 Nov 2026: an order the owner cancels or rejects BEFORE booking counts as a
--     customer cancellation (the trigger now reports cancelled from needs_review, pending, confirmed,
--     booked and in_transit).
--  2. Decision 25 Nov 2026: returned parcels flag a number like cancelled ones
--     (fraud_settings.flag_counts_returned = true).
--  3. Collusion defence: a shop's cancelled or returned reports only count once the shop has
--     reporter_min_delivered delivered parcels in the network. Two brand-new accounts can no longer
--     flag a number on their own. (It adds friction; it does not prove honesty. See PHASE-8.md.)
--  4. Back-fill: fraud_backfill_orders() loads the orders that were already delivered, cancelled or
--     returned before the network existed. Run by hand, safe to run again.
--  5. Customer appeals: a customer proves the number is theirs with an SMS code, then sends an appeal.
--     The code is stored only as a keyed hash; the number is never stored.
--  6. Operator functions (SQL editor until the Admin exists in Phase 11): close an appeal, clear a
--     number's record.
--
-- Same privacy rules as before: every table here is server-only (row level security on, no policy,
-- no grant) and every function is revoked from the app's roles.

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------

alter table public.fraud_settings
  -- A shop's cancelled / returned reports count only after it has this many delivered parcels in the
  -- network (0 = off).
  add column reporter_min_delivered        integer not null default 3 check (reporter_min_delivered between 0 and 1000),
  -- SMS codes sent to customers per day, all numbers together (a cost and abuse cap).
  add column appeal_sms_daily_limit        integer not null default 300 check (appeal_sms_daily_limit between 1 and 100000),
  -- SMS codes sent to one number per day.
  add column appeal_codes_per_phone_daily  integer not null default 3 check (appeal_codes_per_phone_daily between 1 and 20),
  add column appeal_code_minutes           integer not null default 10 check (appeal_code_minutes between 1 and 60),
  add column appeal_code_max_tries         integer not null default 5 check (appeal_code_max_tries between 1 and 20),
  -- Appeals one verified number can send per day.
  add column appeal_customer_daily_limit   integer not null default 2 check (appeal_customer_daily_limit between 1 and 20);

alter table public.fraud_settings alter column flag_counts_returned set default true;
update public.fraud_settings set flag_counts_returned = true, updated_at = now() where id = 1;

-- ---------------------------------------------------------------------------
-- Appeals from customers
-- ---------------------------------------------------------------------------

alter table public.fraud_appeals
  add column source   text    not null default 'shop' check (source in ('shop', 'customer')),
  -- true: the sender proved the number with an SMS code
  add column verified boolean not null default false;

-- The code a customer was sent (one per number at a time). Only a keyed hash of it is kept.
create table public.fraud_appeal_codes (
  phone_hash text primary key,
  code_hash  text not null,
  expires_at timestamptz not null,
  tries      integer not null default 0,
  created_at timestamptz not null default now()
);

-- SMS codes sent per number per Dhaka day (limits). Rows older than a week are removed on the way.
create table public.fraud_appeal_sms (
  phone_hash text not null,
  day        date not null,
  sent       integer not null default 0,
  primary key (phone_hash, day)
);

create index fraud_appeal_sms_day_idx on public.fraud_appeal_sms (day);

alter table public.fraud_appeal_codes enable row level security;
alter table public.fraud_appeal_sms   enable row level security;

revoke all on public.fraud_appeal_codes from anon, authenticated;
revoke all on public.fraud_appeal_sms   from anon, authenticated;

-- ---------------------------------------------------------------------------
-- fraud_apply_event: now with the reporter gate and an optional event time (for the back-fill).
-- The old four-argument version is dropped so a call with four arguments is never ambiguous.
-- ---------------------------------------------------------------------------

drop function public.fraud_apply_event(uuid, uuid, text, text);

create function public.fraud_apply_event(
  p_shop_id  uuid,
  p_order_id uuid,
  p_phone    text,
  p_outcome  text,
  p_at       timestamptz default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s       public.fraud_settings;
  v_at      timestamptz := coalesce(p_at, now());
  v_phone_h text := public.fraud_phone_hash(p_phone);
  v_shop_h  text := public.fraud_hash('shop:' || p_shop_id::text);
  v_ref     text := public.fraud_hash('order:' || p_order_id::text);
  v_old     public.fraud_events;
  v_counted boolean := true;
  v_reason  text := null;
  v_n       integer;
begin
  if p_outcome not in ('delivered', 'cancelled', 'returned') then
    raise exception 'Unknown outcome "%".', p_outcome;
  end if;
  if v_phone_h is null or v_shop_h is null or v_ref is null then
    return 'skipped';
  end if;

  select * into v_s from public.fraud_settings where id = 1;

  select * into v_old from public.fraud_events where order_ref = v_ref for update;
  if found then
    if v_old.outcome = p_outcome then
      return 'duplicate';
    end if;
    -- The order changed its outcome (delivered, then returned): take the old count back first.
    if v_old.counted then
      update public.fraud_signals
         set delivered  = greatest(delivered  - (v_old.outcome = 'delivered')::integer, 0),
             cancelled  = greatest(cancelled  - (v_old.outcome = 'cancelled')::integer, 0),
             returned   = greatest(returned   - (v_old.outcome = 'returned')::integer, 0),
             updated_at = now()
       where phone_hash = v_old.phone_hash;
    end if;
  end if;

  -- Limit 1: one shop cannot pile up events for one number.
  select count(*) into v_n
    from public.fraud_events e
   where e.shop_hash = v_shop_h and e.phone_hash = v_phone_h and e.counted and e.order_ref <> v_ref;
  if v_n >= v_s.max_events_per_shop_phone then
    v_counted := false;
    v_reason := 'shop_phone_cap';
  elsif p_outcome in ('cancelled', 'returned') then
    -- Limit 2: one shop cannot report an endless stream of bad outcomes.
    select count(*) into v_n
      from public.fraud_events e
     where e.shop_hash = v_shop_h
       and e.outcome in ('cancelled', 'returned')
       and e.counted
       and e.updated_at <= v_at
       and e.updated_at > v_at - interval '1 day'
       and e.order_ref <> v_ref;
    if v_n >= v_s.shop_daily_negative_limit then
      v_counted := false;
      v_reason := 'shop_daily_limit';
    else
      -- Limit 3 (collusion defence): a shop that has never had a parcel delivered through the
      -- network cannot flag anyone yet.
      select count(*) into v_n
        from public.fraud_events e
       where e.shop_hash = v_shop_h and e.outcome = 'delivered' and e.counted and e.order_ref <> v_ref;
      if v_n < v_s.reporter_min_delivered then
        v_counted := false;
        v_reason := 'new_reporter';
      end if;
    end if;
  end if;

  insert into public.fraud_events (order_ref, shop_hash, phone_hash, outcome, counted, skipped_reason, created_at, updated_at)
  values (v_ref, v_shop_h, v_phone_h, p_outcome, v_counted, v_reason, v_at, v_at)
  on conflict (order_ref) do update
    set outcome = excluded.outcome,
        counted = excluded.counted,
        skipped_reason = excluded.skipped_reason,
        updated_at = excluded.updated_at;

  if v_counted then
    insert into public.fraud_signals (phone_hash, delivered, cancelled, returned, last_event_at)
    values (v_phone_h,
            (p_outcome = 'delivered')::integer,
            (p_outcome = 'cancelled')::integer,
            (p_outcome = 'returned')::integer,
            v_at)
    on conflict (phone_hash) do update
      set delivered     = public.fraud_signals.delivered + excluded.delivered,
          cancelled     = public.fraud_signals.cancelled + excluded.cancelled,
          returned      = public.fraud_signals.returned + excluded.returned,
          last_event_at = greatest(public.fraud_signals.last_event_at, excluded.last_event_at),
          updated_at    = now();
    return 'counted';
  end if;
  return 'capped';
end;
$$;

-- ---------------------------------------------------------------------------
-- The order trigger: cancelled now counts from every step before delivery (decision 1).
-- ---------------------------------------------------------------------------

create or replace function public.fraud_orders_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_counts boolean := false;
begin
  if new.source = 'playground' then
    return null;
  end if;

  if new.status = 'delivered' and old.status in ('confirmed', 'booked', 'in_transit') then
    v_counts := true;
  elsif new.status = 'returned' and old.status in ('booked', 'in_transit', 'delivered') then
    v_counts := true;
  elsif new.status = 'cancelled' and old.status in ('needs_review', 'pending', 'confirmed', 'booked', 'in_transit') then
    v_counts := true;
  end if;

  if not v_counts then
    return null;
  end if;

  begin
    perform public.fraud_apply_event(new.shop_id, new.id, new.customer_phone, new.status);
  exception when others then
    raise warning 'fraud network: could not record order %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Back-fill: orders that were already delivered, cancelled or returned before the network existed.
-- Run once by hand (select public.fraud_backfill_orders();). Orders already in the network are
-- skipped, so running it again is safe. Delivered orders go first, so a shop's own history is in
-- place before its cancelled and returned orders are judged. {ok, processed, counted, capped,
-- duplicate, skipped, more}; "more" true means run it again.
-- ---------------------------------------------------------------------------

create function public.fraud_backfill_orders(p_limit integer default 5000)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r         record;
  v_result  text;
  v_seen    integer := 0;
  v_counted integer := 0;
  v_capped  integer := 0;
  v_dup     integer := 0;
  v_skipped integer := 0;
begin
  if not public.fraud_ready() then
    return jsonb_build_object('ok', false, 'reason', 'not_ready');
  end if;

  for r in
    select o.shop_id, o.id, o.customer_phone, o.status, o.updated_at
      from public.orders o
     where o.status in ('delivered', 'cancelled', 'returned')
       and o.source <> 'playground'
       and public.normalize_bd_phone(o.customer_phone) is not null
       and not exists (
             select 1 from public.fraud_events e
              where e.order_ref = public.fraud_hash('order:' || o.id::text))
     order by (o.status = 'delivered') desc, o.updated_at
     limit greatest(p_limit, 1)
  loop
    v_seen := v_seen + 1;
    v_result := public.fraud_apply_event(r.shop_id, r.id, r.customer_phone, r.status, r.updated_at);
    if v_result = 'counted' then v_counted := v_counted + 1;
    elsif v_result = 'capped' then v_capped := v_capped + 1;
    elsif v_result = 'duplicate' then v_dup := v_dup + 1;
    else v_skipped := v_skipped + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true, 'processed', v_seen, 'counted', v_counted, 'capped', v_capped,
    'duplicate', v_dup, 'skipped', v_skipped, 'more', v_seen >= greatest(p_limit, 1));
end;
$$;

-- ---------------------------------------------------------------------------
-- Customer appeals. Step 1: ask for a code. The number is only ever a hash in the database. A code
-- is created (and an SMS should be sent) only for a number the network has something on, and the
-- caller answers the same either way, so the page cannot be used to find out which numbers are in
-- the network. {ok, send} or {ok: false, reason: invalid | not_ready | busy}.
-- ---------------------------------------------------------------------------

create function public.fraud_appeal_start(p_phone text, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s     public.fraud_settings;
  v_hash  text;
  v_day   date := (now() at time zone 'Asia/Dhaka')::date;
  v_total integer;
  v_sent  integer;
  v_known boolean;
begin
  if public.normalize_bd_phone(p_phone) is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if p_code is null or p_code !~ '^[0-9]{6}$' then
    raise exception 'The code must be six digits.';
  end if;
  v_hash := public.fraud_phone_hash(p_phone);
  if v_hash is null then
    return jsonb_build_object('ok', false, 'reason', 'not_ready');
  end if;

  select * into v_s from public.fraud_settings where id = 1;

  delete from public.fraud_appeal_sms where day < v_day - 7;

  select coalesce(sum(s.sent), 0)::integer into v_total from public.fraud_appeal_sms s where s.day = v_day;
  if v_total >= v_s.appeal_sms_daily_limit then
    return jsonb_build_object('ok', false, 'reason', 'busy');
  end if;

  select exists (
    select 1 from public.fraud_signals s
     where s.phone_hash = v_hash and s.delivered + s.cancelled + s.returned > 0
  ) into v_known;
  if not v_known then
    return jsonb_build_object('ok', true, 'send', false);
  end if;

  select s.sent into v_sent from public.fraud_appeal_sms s where s.phone_hash = v_hash and s.day = v_day;
  if coalesce(v_sent, 0) >= v_s.appeal_codes_per_phone_daily then
    return jsonb_build_object('ok', true, 'send', false);
  end if;

  insert into public.fraud_appeal_sms (phone_hash, day, sent) values (v_hash, v_day, 1)
  on conflict (phone_hash, day) do update set sent = public.fraud_appeal_sms.sent + 1;

  insert into public.fraud_appeal_codes (phone_hash, code_hash, expires_at, tries)
  values (v_hash, public.fraud_hash('otp:' || v_hash || ':' || p_code),
          now() + make_interval(mins => v_s.appeal_code_minutes), 0)
  on conflict (phone_hash) do update
    set code_hash = excluded.code_hash, expires_at = excluded.expires_at, tries = 0, created_at = now();

  return jsonb_build_object('ok', true, 'send', true);
end;
$$;

-- Step 2: the customer sends the code with the appeal. {ok} or {ok: false, reason: invalid |
-- not_ready | code | limit}. "code" covers a wrong, expired, used or never-sent code.
create function public.fraud_appeal_verify(
  p_phone   text,
  p_code    text,
  p_message text,
  p_contact text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s    public.fraud_settings;
  v_hash text;
  v_c    public.fraud_appeal_codes;
  v_n    integer;
begin
  if public.normalize_bd_phone(p_phone) is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  v_hash := public.fraud_phone_hash(p_phone);
  if v_hash is null then
    return jsonb_build_object('ok', false, 'reason', 'not_ready');
  end if;

  select * into v_s from public.fraud_settings where id = 1;

  select * into v_c from public.fraud_appeal_codes where phone_hash = v_hash for update;
  if not found or v_c.expires_at < now() or v_c.tries >= v_s.appeal_code_max_tries then
    return jsonb_build_object('ok', false, 'reason', 'code');
  end if;
  if p_code is null or v_c.code_hash <> public.fraud_hash('otp:' || v_hash || ':' || p_code) then
    update public.fraud_appeal_codes set tries = tries + 1 where phone_hash = v_hash;
    return jsonb_build_object('ok', false, 'reason', 'code');
  end if;

  select count(*) into v_n
    from public.fraud_appeals a
   where a.phone_hash = v_hash and a.source = 'customer' and a.created_at >= now() - interval '1 day';
  if v_n >= v_s.appeal_customer_daily_limit then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;

  insert into public.fraud_appeals (shop_id, phone_hash, message, contact, source, verified)
  values (null, v_hash,
          left(btrim(p_message), 1000),
          nullif(left(btrim(coalesce(p_contact, '')), 200), ''),
          'customer', true);

  -- A code works once.
  delete from public.fraud_appeal_codes where phone_hash = v_hash;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Operator functions, for the SQL editor until the Admin exists (Phase 11). Nobody but the database
-- owner can call them. supabase/optional/fraud_admin.sql shows how to use them.
-- ---------------------------------------------------------------------------

-- Close an appeal: status 'resolved' or 'rejected', with a note. true when an open appeal was closed.
create function public.fraud_resolve_appeal(p_id uuid, p_status text, p_note text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if p_status not in ('resolved', 'rejected') then
    raise exception 'Status must be resolved or rejected.';
  end if;
  update public.fraud_appeals
     set status = p_status,
         resolution_note = nullif(left(btrim(coalesce(p_note, '')), 1000), ''),
         resolved_at = now()
   where id = p_id and status = 'open';
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- Clear a number's record after an upheld appeal. The totals go to zero and the stored events stay,
-- marked as cleared and not counted, so the back-fill cannot load the same orders again.
create function public.fraud_clear_phone(p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := public.fraud_phone_hash(p_phone);
  v_n    integer;
begin
  if v_hash is null then
    return jsonb_build_object('ok', false);
  end if;
  update public.fraud_events
     set counted = false, skipped_reason = 'cleared', updated_at = now()
   where phone_hash = v_hash and counted;
  get diagnostics v_n = row_count;
  delete from public.fraud_signals where phone_hash = v_hash;
  return jsonb_build_object('ok', true, 'events_cleared', v_n);
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------

revoke execute on function public.fraud_apply_event(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.fraud_backfill_orders(integer) from public, anon, authenticated;
revoke execute on function public.fraud_appeal_start(text, text) from public, anon, authenticated;
revoke execute on function public.fraud_appeal_verify(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.fraud_resolve_appeal(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.fraud_clear_phone(text) from public, anon, authenticated;

grant execute on function public.fraud_apply_event(uuid, uuid, text, text, timestamptz) to service_role;
grant execute on function public.fraud_appeal_start(text, text) to service_role;
grant execute on function public.fraud_appeal_verify(text, text, text, text) to service_role;
