-- Build AI - Phase 7: Couriers.
--
-- Adds what is needed to book parcels with Steadfast, Pathao, RedX, Paperfly and CarryBee and to
-- follow them: connected courier accounts (credentials encrypted, server only), courier columns on
-- orders, and a few SECURITY DEFINER functions that only the server (service role) can call.
--
-- Security rules that carry over from the earlier phases:
--  * Row Level Security on every table. The app can read its own shop's rows, nothing else.
--  * Credentials never reach the app: courier_secrets has no policy and no grant.
--  * The app has no write grant on orders or courier_accounts. Every change goes through the
--    courier Edge Function (signed-in owner) or the courier worker (cron, service role).
--  * Status moves made by a courier follow the same rules and the same stock handling as
--    set_order_status (order_transition_allowed, stock given back on cancel or return), but they run
--    without a signed-in user, so they are separate functions that only the service role may call.

-- ---------------------------------------------------------------------------
-- courier_accounts: one row per courier per shop. Settings only, no secrets.
-- ---------------------------------------------------------------------------

create table public.courier_accounts (
  id                  uuid primary key default gen_random_uuid(),
  shop_id             uuid not null references public.shops (id) on delete cascade,
  provider            text not null check (provider in ('steadfast', 'pathao', 'redx', 'paperfly', 'carrybee')),
  status              text not null default 'connected' check (status in ('connected', 'needs_reconnect')),
  -- Pathao, RedX and CarryBee have a test server. Owners use it only to try the connection.
  sandbox             boolean not null default false,
  -- false when the courier has no way to test the login (Paperfly): it is checked at the first booking
  verified            boolean not null default true,
  -- a name the owner recognises (the courier account or store)
  label               text check (label is null or char_length(label) <= 120),
  -- the pickup store: Pathao store_id, RedX pickup_store_id, CarryBee store_id (as text).
  -- For Paperfly this holds nothing; its store name is store_name.
  store_id            text check (store_id is null or char_length(store_id) <= 64),
  store_name          text check (store_name is null or char_length(store_name) <= 120),
  default_weight_grams integer not null default 500 check (default_weight_grams between 1 and 25000),
  last_error          text check (last_error is null or char_length(last_error) <= 500),
  connected_at        timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint courier_accounts_shop_provider_key unique (shop_id, provider)
);

create trigger courier_accounts_set_updated_at
  before update on public.courier_accounts
  for each row execute function public.set_updated_at();

alter table public.courier_accounts enable row level security;

create policy "courier accounts: owner read"
  on public.courier_accounts for select to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.courier_accounts from anon, authenticated;
grant select on public.courier_accounts to authenticated;

-- ---------------------------------------------------------------------------
-- courier_secrets: the encrypted login of a courier account. Server only.
-- ---------------------------------------------------------------------------

create table public.courier_secrets (
  account_id  uuid primary key references public.courier_accounts (id) on delete cascade,
  -- "v1.<iv>.<ciphertext>" (base64url), AES-256-GCM, the same format as channel_secrets.
  -- The plain text is a JSON object: the login fields, and for Pathao the current tokens.
  ciphertext  text not null,
  updated_at  timestamptz not null default now()
);

alter table public.courier_secrets enable row level security;
revoke all on public.courier_secrets from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Courier columns on orders
-- ---------------------------------------------------------------------------

alter table public.orders
  add column courier_provider       text
    check (courier_provider is null or courier_provider in ('steadfast', 'pathao', 'redx', 'paperfly', 'carrybee')),
  -- The courier's own id of the parcel (what status and cancel calls use).
  add column courier_consignment_id text,
  -- What the customer can quote (often the same as the consignment id).
  add column courier_tracking_code  text,
  -- The courier's own word for the last status we saw, kept as sent. "booking" while a booking runs.
  add column courier_status         text,
  -- The same in plain English for the owner.
  add column courier_status_label   text,
  -- The cash on delivery amount sent to the courier, and the weight.
  add column courier_cod            numeric(12,2),
  add column courier_weight_grams   integer,
  add column courier_booked_at      timestamptz,
  add column courier_synced_at      timestamptz,
  -- How many parcels were booked for this order so far. Makes the reference sent to the courier
  -- unique again after a booking was cancelled and made anew.
  add column courier_attempts       integer not null default 0;

-- The worker looks for active parcels that have not been checked lately.
create index orders_courier_poll_idx
  on public.orders (courier_synced_at nulls first)
  where courier_consignment_id is not null and status in ('booked', 'in_transit');

-- The history on the order screen gets courier entries.
alter table public.order_events drop constraint order_events_kind_check;
alter table public.order_events
  add constraint order_events_kind_check
  check (kind in ('created', 'status', 'edited', 'message', 'courier'));

-- ---------------------------------------------------------------------------
-- A switch for the courier status email (the others are from Phase 4)
-- ---------------------------------------------------------------------------

alter table public.shops
  add column notify_courier boolean not null default true;

grant insert (notify_courier) on public.shops to authenticated;
grant update (notify_courier) on public.shops to authenticated;

-- ---------------------------------------------------------------------------
-- The courier's name as people write it (initcap would turn RedX into Redx).
-- ---------------------------------------------------------------------------

create function public.courier_display_name(p_provider text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_provider
    when 'steadfast' then 'Steadfast'
    when 'pathao'    then 'Pathao'
    when 'redx'      then 'RedX'
    when 'paperfly'  then 'Paperfly'
    when 'carrybee'  then 'CarryBee'
    else p_provider
  end
$$;

-- ---------------------------------------------------------------------------
-- Internal: move an order to a new status for a courier event.
--
-- Same rules as set_order_status, minus the signed-in owner check: the move must be allowed by
-- order_transition_allowed, and stock goes back on cancel or return. A move that is not allowed is not
-- an error (couriers repeat themselves and arrive out of order): the function answers 'skipped'.
-- ---------------------------------------------------------------------------

create function public.courier_apply_status(
  p_order_id uuid,
  p_status   text,
  p_note     text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_from  text;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    return 'skipped';
  end if;

  v_from := v_order.status;
  if v_from = p_status or not public.order_transition_allowed(v_from, p_status) then
    return 'skipped';
  end if;

  if p_status in ('cancelled', 'returned') and v_order.stock_moves is not null then
    perform public.order_return_stock(v_order.id);
  end if;

  update public.orders set status = p_status where id = v_order.id;

  insert into public.order_events (order_id, shop_id, kind, from_status, to_status, note)
  values (v_order.id, v_order.shop_id, 'status', v_from, p_status,
          nullif(left(btrim(coalesce(p_note, '')), 1000), ''));

  return 'moved';
end;
$$;

-- ---------------------------------------------------------------------------
-- Booking, step 1: claim the order so two taps (or two devices) cannot book twice.
--
-- The order must belong to the shop, be confirmed, have no parcel yet, and not be in the middle of
-- another booking. A claim older than 5 minutes (a function that died) can be taken over.
-- Raises an error with a hint the server turns into a readable message.
-- ---------------------------------------------------------------------------

create function public.courier_claim(
  p_shop_id  uuid,
  p_order_id uuid,
  p_provider text
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  select * into v_order
    from public.orders
   where id = p_order_id and shop_id = p_shop_id
     for update;
  if not found then
    raise exception 'Order not found.' using hint = 'not_found';
  end if;
  if v_order.source = 'playground' then
    raise exception 'This order came from the test chat.' using hint = 'invalid';
  end if;
  if v_order.status <> 'confirmed' then
    raise exception 'Only a confirmed order can be booked. This one is "%".', v_order.status
      using hint = 'bad_status';
  end if;
  if v_order.courier_consignment_id is not null then
    raise exception 'A parcel is already booked for this order.' using hint = 'already_booked';
  end if;
  if v_order.courier_status = 'booking'
     and v_order.courier_synced_at is not null
     and v_order.courier_synced_at > now() - interval '5 minutes' then
    raise exception 'A booking for this order is already running.' using hint = 'in_progress';
  end if;

  update public.orders
     set courier_provider = p_provider,
         courier_status = 'booking',
         courier_status_label = 'Booking',
         courier_synced_at = now()
   where id = v_order.id
  returning * into v_order;
  return v_order;
end;
$$;

-- Booking failed before a parcel was made: let go of the order.
create function public.courier_release(p_order_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.orders
     set courier_provider = null,
         courier_status = null,
         courier_status_label = null,
         courier_synced_at = null
   where id = p_order_id
     and courier_status = 'booking'
     and courier_consignment_id is null;
$$;

-- ---------------------------------------------------------------------------
-- Booking, step 2: the courier made the parcel. Save it and move the order to "booked".
-- ---------------------------------------------------------------------------

create function public.courier_attach(
  p_order_id       uuid,
  p_provider       text,
  p_consignment_id text,
  p_tracking_code  text,
  p_cod            numeric,
  p_weight_grams   integer,
  p_status_raw     text,
  p_status_label   text
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.' using hint = 'not_found';
  end if;
  if v_order.courier_status is distinct from 'booking' or v_order.courier_provider is distinct from p_provider then
    raise exception 'The booking of this order is no longer open.' using hint = 'not_claimed';
  end if;

  update public.orders
     set courier_consignment_id = p_consignment_id,
         courier_tracking_code = nullif(btrim(coalesce(p_tracking_code, '')), ''),
         courier_status = coalesce(nullif(btrim(coalesce(p_status_raw, '')), ''), 'created'),
         courier_status_label = coalesce(nullif(btrim(coalesce(p_status_label, '')), ''), 'Booked'),
         courier_cod = p_cod,
         courier_weight_grams = p_weight_grams,
         courier_booked_at = now(),
         courier_synced_at = now(),
         courier_attempts = courier_attempts + 1
   where id = v_order.id;

  perform public.courier_apply_status(v_order.id, 'booked',
    'Parcel booked with ' || public.courier_display_name(p_provider) || '.');

  insert into public.order_events (order_id, shop_id, kind, note)
  values (v_order.id, v_order.shop_id, 'courier',
          left('Booked with ' || public.courier_display_name(p_provider) || '. Tracking: '
               || coalesce(nullif(btrim(coalesce(p_tracking_code, '')), ''), p_consignment_id) || '.', 1000));

  select * into v_order from public.orders where id = p_order_id;
  return v_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- The parcel was cancelled with the courier before it left: take it off the order, which goes back to
-- "confirmed" so a new booking can be made. Not a move in order_transition_allowed on purpose: it only
-- ever happens here, for an order that is still "booked" (nothing was picked up yet).
-- ---------------------------------------------------------------------------

create function public.courier_clear(p_order_id uuid, p_note text default null)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_from  text;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.' using hint = 'not_found';
  end if;
  if v_order.courier_consignment_id is null then
    raise exception 'There is no parcel on this order.' using hint = 'no_parcel';
  end if;
  if v_order.status <> 'booked' then
    raise exception 'Only a parcel that has not been picked up can be cancelled.' using hint = 'bad_status';
  end if;

  v_from := v_order.status;
  update public.orders
     set status = 'confirmed',
         courier_provider = null,
         courier_consignment_id = null,
         courier_tracking_code = null,
         courier_status = null,
         courier_status_label = null,
         courier_cod = null,
         courier_weight_grams = null,
         courier_booked_at = null,
         courier_synced_at = null
   where id = v_order.id;

  insert into public.order_events (order_id, shop_id, kind, from_status, to_status, note)
  values (v_order.id, v_order.shop_id, 'status', v_from, 'confirmed',
          nullif(left(btrim(coalesce(p_note, 'Parcel cancelled with the courier.')), 1000), ''));

  select * into v_order from public.orders where id = p_order_id;
  return v_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- The latest courier status of a parcel (from a check). Records a history line only when the
-- courier's word changed, so repeated checks leave no noise.
-- ---------------------------------------------------------------------------

create function public.courier_record_status(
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
         courier_status_label = case when v_changed then coalesce(p_status_label, p_status_raw) else courier_status_label end
   where id = v_order.id;

  if v_changed then
    insert into public.order_events (order_id, shop_id, kind, note)
    values (v_order.id, v_order.shop_id, 'courier',
            left(public.courier_display_name(v_order.courier_provider) || ': ' || coalesce(nullif(btrim(coalesce(p_status_label, '')), ''), p_status_raw), 1000));
  end if;
  return v_changed;
end;
$$;

revoke execute on function public.courier_display_name(text) from public, anon;
revoke execute on function public.courier_apply_status(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.courier_claim(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.courier_release(uuid) from public, anon, authenticated;
revoke execute on function public.courier_attach(uuid, text, text, text, numeric, integer, text, text) from public, anon, authenticated;
revoke execute on function public.courier_clear(uuid, text) from public, anon, authenticated;
revoke execute on function public.courier_record_status(uuid, text, text) from public, anon, authenticated;

grant execute on function public.courier_display_name(text) to authenticated, service_role;
grant execute on function public.courier_apply_status(uuid, text, text) to service_role;
grant execute on function public.courier_claim(uuid, uuid, text) to service_role;
grant execute on function public.courier_release(uuid) to service_role;
grant execute on function public.courier_attach(uuid, text, text, text, numeric, integer, text, text) to service_role;
grant execute on function public.courier_clear(uuid, text) to service_role;
grant execute on function public.courier_record_status(uuid, text, text) to service_role;
