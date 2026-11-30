-- Build AI - Phase 8: Fraud Check Network.
--
-- Every Build AI shop adds to one shared record of what happened to parcels sent to a phone number:
-- how many were delivered, cancelled or returned. A shop (or its AI agent) can ask about a number
-- before shipping. A number with several cancelled parcels is FLAGGED. A flag is a warning for the
-- owner, never a block.
--
-- Privacy rules (from the plan, M9), built into the structure:
--  * A phone number is never stored in the network. It is normalized (+8801XXXXXXXXX) and turned into
--    an HMAC-SHA256 hash with a secret key that lives in Supabase Vault (fraud_hash_secret) and is
--    created below with a random value. The shop id and the order id are hashed the same way.
--  * What can be read back is numbers only: delivered, cancelled, returned, and the flag. Never a
--    name, an address, an order, or which shop reported.
--  * Every network table is server-only: row level security on, no policy, no grant. Only the
--    functions below (and the Edge Functions with the service role) touch them.
--  * One order counts once (order_ref). If a delivered order later comes back the old count is taken
--    back and the new one added, so an order is never counted twice.
--  * Abuse limits: one shop can only add a few counted events for one number, and only so many bad
--    events per day (fraud_settings). Manual lookups are limited per shop per day.
--  * Test-chat orders never count.
--
-- What counts as an event (set in the trigger below, shown in the docs):
--    delivered  <- an order that was confirmed, booked or in transit
--    cancelled  <- an order that was booked or in transit (a parcel was on its way). An order the
--                  owner cancels or rejects before booking is the owner's decision, not the
--                  customer's, so it does not count.
--    returned   <- an order that was booked, in transit or delivered
--
-- The Vault secret must never be changed or deleted: old hashes would stop matching anything.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- The hash key (random, created once, never leaves the database)
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'vault') then
    if not exists (select 1 from vault.secrets where name = 'fraud_hash_secret') then
      perform vault.create_secret(
        encode(extensions.gen_random_bytes(32), 'hex'),
        'fraud_hash_secret',
        'Key for the fraud network phone hashes. Never change or delete it: old hashes would stop matching.'
      );
    end if;
  else
    raise warning 'Supabase Vault is not enabled. The fraud network stays off until a Vault secret named fraud_hash_secret exists (see docs/phases/PHASE-8.md).';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Settings (one row). Changed by hand in the SQL editor now, from the Admin in Phase 11.
-- ---------------------------------------------------------------------------

create table public.fraud_settings (
  id                        integer primary key default 1 check (id = 1),
  -- A number is flagged when its cancelled parcels reach this many ...
  flag_min_cancelled        integer not null default 2 check (flag_min_cancelled between 1 and 100),
  -- ... reported by at least this many different shops (1 = plain count, 2 = two different shops).
  flag_min_sellers          integer not null default 1 check (flag_min_sellers between 1 and 100),
  -- When true, returned parcels count like cancelled ones for the flag.
  flag_counts_returned      boolean not null default false,
  -- One shop can add at most this many counted events for one number.
  max_events_per_shop_phone integer not null default 3 check (max_events_per_shop_phone between 1 and 100),
  -- One shop can add at most this many counted bad events (cancelled or returned) in 24 hours.
  shop_daily_negative_limit integer not null default 100 check (shop_daily_negative_limit between 1 and 10000),
  -- Manual lookups per shop per day (the AI's own checks are not counted).
  lookup_daily_limit        integer not null default 30 check (lookup_daily_limit between 1 and 10000),
  -- Appeals or reports one shop can send per day.
  appeal_daily_limit        integer not null default 5 check (appeal_daily_limit between 1 and 100),
  updated_at                timestamptz not null default now()
);

insert into public.fraud_settings (id) values (1);

-- ---------------------------------------------------------------------------
-- The network: totals per phone hash, and one row per counted order
-- ---------------------------------------------------------------------------

create table public.fraud_signals (
  phone_hash    text primary key,
  delivered     integer not null default 0 check (delivered >= 0),
  cancelled     integer not null default 0 check (cancelled >= 0),
  returned      integer not null default 0 check (returned >= 0),
  last_event_at timestamptz,
  updated_at    timestamptz not null default now()
);

create table public.fraud_events (
  -- HMAC of the order id: the same order can only be here once.
  order_ref      text primary key,
  -- HMAC of the shop id, used only for the per-shop limits and "different shops" counting.
  shop_hash      text not null,
  phone_hash     text not null,
  outcome        text not null check (outcome in ('delivered', 'cancelled', 'returned')),
  -- false when a limit stopped this event from adding to the totals
  counted        boolean not null default true,
  skipped_reason text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index fraud_events_phone_idx on public.fraud_events (phone_hash);
create index fraud_events_shop_phone_idx on public.fraud_events (shop_hash, phone_hash);
create index fraud_events_shop_recent_idx on public.fraud_events (shop_hash, updated_at desc);

-- Manual lookups used today (Asia/Dhaka day), per shop.
create table public.fraud_lookups (
  shop_id uuid not null references public.shops (id) on delete cascade,
  day     date not null,
  used    integer not null default 0,
  primary key (shop_id, day)
);

-- A shop reports a wrong flag, or a customer's complaint reaches the shop. Only the hash is kept:
-- whoever reviews it (the Admin, Phase 11) matches it by hashing the number the customer gives.
create table public.fraud_appeals (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid references public.shops (id) on delete set null,
  phone_hash      text not null,
  message         text not null check (char_length(message) between 1 and 1000),
  contact         text check (contact is null or char_length(contact) <= 200),
  status          text not null default 'open' check (status in ('open', 'resolved', 'rejected')),
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 1000),
  created_at      timestamptz not null default now(),
  resolved_at     timestamptz
);

create index fraud_appeals_status_idx on public.fraud_appeals (status, created_at);
create index fraud_appeals_phone_idx on public.fraud_appeals (phone_hash);
create index fraud_appeals_shop_idx on public.fraud_appeals (shop_id, created_at desc);

-- Server only: row level security with no policy and no grant.
alter table public.fraud_settings enable row level security;
alter table public.fraud_signals  enable row level security;
alter table public.fraud_events   enable row level security;
alter table public.fraud_lookups  enable row level security;
alter table public.fraud_appeals  enable row level security;

revoke all on public.fraud_settings from anon, authenticated;
revoke all on public.fraud_signals  from anon, authenticated;
revoke all on public.fraud_events   from anon, authenticated;
revoke all on public.fraud_lookups  from anon, authenticated;
revoke all on public.fraud_appeals  from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Hashing. Null when the key is missing: nothing is recorded or answered without it.
-- ---------------------------------------------------------------------------

create function public.fraud_hash(p_value text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  if p_value is null then
    return null;
  end if;
  select ds.decrypted_secret into v_secret
    from vault.decrypted_secrets ds
   where ds.name = 'fraud_hash_secret'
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

-- The hash of a phone number: normalized first (the same rule as the AI and the orders), null when
-- the number is not a valid Bangladesh mobile number.
create function public.fraud_phone_hash(p_raw text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select public.fraud_hash('phone:' || public.normalize_bd_phone(p_raw));
$$;

create function public.fraud_ready()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.fraud_hash('ready') is not null;
$$;

-- ---------------------------------------------------------------------------
-- What the network knows about one phone hash. Numbers and the flag, nothing else.
-- ---------------------------------------------------------------------------

create function public.fraud_state(p_phone_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_s       public.fraud_settings;
  v_sig     public.fraud_signals;
  v_sellers integer;
  v_bad     integer;
begin
  select * into v_s from public.fraud_settings where id = 1;
  select * into v_sig from public.fraud_signals where phone_hash = p_phone_hash;
  if not found then
    return jsonb_build_object('delivered', 0, 'cancelled', 0, 'returned', 0, 'flagged', false);
  end if;

  select count(distinct e.shop_hash)::integer into v_sellers
    from public.fraud_events e
   where e.phone_hash = p_phone_hash
     and e.counted
     and (e.outcome = 'cancelled' or (v_s.flag_counts_returned and e.outcome = 'returned'));

  v_bad := v_sig.cancelled + case when v_s.flag_counts_returned then v_sig.returned else 0 end;

  return jsonb_build_object(
    'delivered', v_sig.delivered,
    'cancelled', v_sig.cancelled,
    'returned',  v_sig.returned,
    'flagged',   (v_bad >= v_s.flag_min_cancelled and v_sellers >= v_s.flag_min_sellers)
  );
end;
$$;

-- Look up a raw phone number: {ready, valid, phone, delivered, cancelled, returned, flagged}.
-- Used by the Edge Functions (manual check) and the AI agent (order risk).
create function public.fraud_check(p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_norm text := public.normalize_bd_phone(p_phone);
  v_hash text;
begin
  if v_norm is null then
    return jsonb_build_object('ready', true, 'valid', false);
  end if;
  v_hash := public.fraud_phone_hash(v_norm);
  if v_hash is null then
    return jsonb_build_object('ready', false, 'valid', true, 'phone', v_norm);
  end if;
  return jsonb_build_object('ready', true, 'valid', true, 'phone', v_norm) || public.fraud_state(v_hash);
end;
$$;

-- ---------------------------------------------------------------------------
-- Recording what happened to an order
--
-- Returns 'counted', 'capped' (stored but a limit stopped it from adding to the totals),
-- 'duplicate' (this order already counted with this outcome) or 'skipped' (no valid number, or the
-- key is missing).
-- ---------------------------------------------------------------------------

create function public.fraud_apply_event(
  p_shop_id  uuid,
  p_order_id uuid,
  p_phone    text,
  p_outcome  text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s       public.fraud_settings;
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
       and e.updated_at >= now() - interval '1 day'
       and e.order_ref <> v_ref;
    if v_n >= v_s.shop_daily_negative_limit then
      v_counted := false;
      v_reason := 'shop_daily_limit';
    end if;
  end if;

  insert into public.fraud_events (order_ref, shop_hash, phone_hash, outcome, counted, skipped_reason)
  values (v_ref, v_shop_h, v_phone_h, p_outcome, v_counted, v_reason)
  on conflict (order_ref) do update
    set outcome = excluded.outcome,
        counted = excluded.counted,
        skipped_reason = excluded.skipped_reason,
        updated_at = now();

  if v_counted then
    insert into public.fraud_signals (phone_hash, delivered, cancelled, returned, last_event_at)
    values (v_phone_h,
            (p_outcome = 'delivered')::integer,
            (p_outcome = 'cancelled')::integer,
            (p_outcome = 'returned')::integer,
            now())
    on conflict (phone_hash) do update
      set delivered     = public.fraud_signals.delivered + excluded.delivered,
          cancelled     = public.fraud_signals.cancelled + excluded.cancelled,
          returned      = public.fraud_signals.returned + excluded.returned,
          last_event_at = now(),
          updated_at    = now();
    return 'counted';
  end if;
  return 'capped';
end;
$$;

-- ---------------------------------------------------------------------------
-- The order trigger: every road to delivered, cancelled or returned (the app's status buttons,
-- the courier tracking, a manual move) ends in an UPDATE of orders.status, so one trigger sees them
-- all and set_order_status / courier_apply_status stay untouched. It can never stop an order from
-- moving: any problem here is only a warning.
-- ---------------------------------------------------------------------------

create function public.fraud_orders_after_update()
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
  elsif new.status = 'cancelled' and old.status in ('booked', 'in_transit') then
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

create trigger orders_fraud_after_update
  after update of status on public.orders
  for each row
  when (old.status is distinct from new.status and new.status in ('delivered', 'cancelled', 'returned'))
  execute function public.fraud_orders_after_update();

-- ---------------------------------------------------------------------------
-- Limits for manual lookups and appeals
-- ---------------------------------------------------------------------------

-- Uses one manual lookup for the shop today (Asia/Dhaka). {allowed, used, limit}.
create function public.fraud_consume_lookup(p_shop_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s   public.fraud_settings;
  v_day date := (now() at time zone 'Asia/Dhaka')::date;
  v_n   integer;
begin
  select * into v_s from public.fraud_settings where id = 1;

  insert into public.fraud_lookups (shop_id, day, used)
  values (p_shop_id, v_day, 1)
  on conflict (shop_id, day) do update
    set used = public.fraud_lookups.used + 1
    where public.fraud_lookups.used < v_s.lookup_daily_limit
  returning used into v_n;

  if v_n is null then
    select l.used into v_n from public.fraud_lookups l where l.shop_id = p_shop_id and l.day = v_day;
    return jsonb_build_object('allowed', false, 'used', coalesce(v_n, 0), 'limit', v_s.lookup_daily_limit);
  end if;
  return jsonb_build_object('allowed', true, 'used', v_n, 'limit', v_s.lookup_daily_limit);
end;
$$;

-- How many manual lookups are left today, without using one. {used, limit}.
create function public.fraud_lookup_status(p_shop_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'used', coalesce((select l.used from public.fraud_lookups l
                       where l.shop_id = p_shop_id
                         and l.day = (now() at time zone 'Asia/Dhaka')::date), 0),
    'limit', (select s.lookup_daily_limit from public.fraud_settings s where s.id = 1)
  );
$$;

-- A shop sends an appeal or report about a number. {ok, reason?}. reason: 'invalid' (not a valid
-- number), 'not_ready' (no hash key), 'limit' (too many today).
create function public.fraud_submit_appeal(
  p_shop_id uuid,
  p_phone   text,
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
  select count(*) into v_n
    from public.fraud_appeals a
   where a.shop_id = p_shop_id and a.created_at >= now() - interval '1 day';
  if v_n >= v_s.appeal_daily_limit then
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;

  insert into public.fraud_appeals (shop_id, phone_hash, message, contact)
  values (p_shop_id, v_hash,
          left(btrim(p_message), 1000),
          nullif(left(btrim(coalesce(p_contact, '')), 200), ''));
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- The shop's own customers that the network has something on (for the caution tag in My Customers).
-- Only the signed-in owner of the shop gets rows. Only numbers and the flag come back.
-- ---------------------------------------------------------------------------

create function public.customer_network_flags(p_shop_id uuid)
returns table (
  customer_id uuid,
  delivered   integer,
  cancelled   integer,
  returned    integer,
  flagged     boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id,
         (s.st ->> 'delivered')::integer,
         (s.st ->> 'cancelled')::integer,
         (s.st ->> 'returned')::integer,
         (s.st ->> 'flagged')::boolean
    from public.customers c
   cross join lateral (select public.fraud_state(public.fraud_phone_hash(c.phone_key)) as st) s
   where public.owns_shop(p_shop_id)
     and c.shop_id = p_shop_id
     and c.phone_key like '+8801%'
     and (s.st ->> 'delivered')::integer + (s.st ->> 'cancelled')::integer + (s.st ->> 'returned')::integer > 0;
$$;

-- ---------------------------------------------------------------------------
-- Who may call what. Everything is server-only except the customer flags, which check the owner.
-- ---------------------------------------------------------------------------

revoke execute on function public.fraud_hash(text) from public, anon, authenticated;
revoke execute on function public.fraud_phone_hash(text) from public, anon, authenticated;
revoke execute on function public.fraud_ready() from public, anon, authenticated;
revoke execute on function public.fraud_state(text) from public, anon, authenticated;
revoke execute on function public.fraud_check(text) from public, anon, authenticated;
revoke execute on function public.fraud_apply_event(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.fraud_orders_after_update() from public, anon, authenticated;
revoke execute on function public.fraud_consume_lookup(uuid) from public, anon, authenticated;
revoke execute on function public.fraud_lookup_status(uuid) from public, anon, authenticated;
revoke execute on function public.fraud_submit_appeal(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.customer_network_flags(uuid) from public, anon;

grant execute on function public.fraud_ready() to service_role;
grant execute on function public.fraud_check(text) to service_role;
grant execute on function public.fraud_apply_event(uuid, uuid, text, text) to service_role;
grant execute on function public.fraud_consume_lookup(uuid) to service_role;
grant execute on function public.fraud_lookup_status(uuid) to service_role;
grant execute on function public.fraud_submit_appeal(uuid, text, text, text) to service_role;
grant execute on function public.customer_network_flags(uuid) to authenticated;
