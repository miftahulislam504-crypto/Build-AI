-- Build AI - Phase 8 follow-up: a daily limit on what My Customers can read from the fraud network.
--
-- The gap (PHASE-8.md, known gaps): customer_network_flags(shop) returns the network's numbers
-- (delivered, cancelled, returned, flagged) for EVERY customer of the shop. Customers are created by
-- orders, and a manual order can carry any phone number. So a scraper could make a manual order per
-- number, open My Customers, and read the network without ever touching the daily limit of the manual
-- check (fraud_settings.lookup_daily_limit).
--
-- The fix: the first time the network's word on a number is shown to a shop, that is a "reveal", and
-- reveals are limited per shop per Dhaka day (fraud_settings.customer_reveal_daily_limit).
--
--  * A number a shop has already seen keeps showing, live, and costs nothing again. Opening My Customers
--    ten times a day uses the same reveals once.
--  * A number counts as revealed even when the network has nothing on it: "no history" is also an
--    answer a scraper wants.
--  * When the day's reveals are used up, new numbers show no network tag until the next day (newest
--    customers come first). Numbers already revealed are not affected.
--  * The AI agent's own checks (check_phone_risk) are not counted here, as for the manual limit.
--
-- The reveal record keeps only two hashes and a day (shop hash, phone hash). Same privacy rules as the
-- rest of the network: server-only table, no policy, no grant. It is not removed when a shop is deleted,
-- like fraud_events: it holds nothing that names the shop or the number.
--
-- A new migration, not an edit of 20261124000000: that one may already be applied.

-- ---------------------------------------------------------------------------
-- Setting
-- ---------------------------------------------------------------------------

alter table public.fraud_settings
  -- New numbers per shop per day whose network record My Customers (and the order screens) may show.
  -- The manual check stays at lookup_daily_limit; this is higher because real shops get real new
  -- customers every day, and a customer that waits one day is only delayed.
  add column customer_reveal_daily_limit integer not null default 100
    check (customer_reveal_daily_limit between 1 and 10000);

-- ---------------------------------------------------------------------------
-- The reveal record
-- ---------------------------------------------------------------------------

create table public.fraud_customer_reveals (
  -- HMAC of the shop id (the same hash fraud_events uses)
  shop_hash  text not null,
  phone_hash text not null,
  -- The Asia/Dhaka day the shop first saw this number's record
  day        date not null,
  primary key (shop_hash, phone_hash)
);

create index fraud_customer_reveals_day_idx on public.fraud_customer_reveals (shop_hash, day);

alter table public.fraud_customer_reveals enable row level security;

revoke all on public.fraud_customer_reveals from anon, authenticated;

-- ---------------------------------------------------------------------------
-- customer_network_flags: same arguments, same columns, same owner check; now with the limit.
-- It writes the reveal record, so it is no longer a stable (read-only) function.
-- ---------------------------------------------------------------------------

create or replace function public.customer_network_flags(p_shop_id uuid)
returns table (
  customer_id uuid,
  delivered   integer,
  cancelled   integer,
  returned    integer,
  flagged     boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s      public.fraud_settings;
  v_shop_h text;
  v_day    date := (now() at time zone 'Asia/Dhaka')::date;
  v_left   integer;
  v_known  boolean;
  v_hash   text;
  v_st     jsonb;
  r        record;
begin
  if not public.owns_shop(p_shop_id) then
    return;
  end if;

  -- No key: the network is off and has nothing to show (same as before).
  v_shop_h := public.fraud_hash('shop:' || p_shop_id::text);
  if v_shop_h is null then
    return;
  end if;

  select * into v_s from public.fraud_settings where id = 1;

  -- One call at a time per shop, so two parallel calls cannot both spend the last reveals.
  perform pg_advisory_xact_lock(hashtextextended('fraud_reveal:' || p_shop_id::text, 0));

  select greatest(v_s.customer_reveal_daily_limit - count(*), 0)::integer
    into v_left
    from public.fraud_customer_reveals rv
   where rv.shop_hash = v_shop_h
     and rv.day = v_day;

  -- Newest customers first: when the limit bites, the numbers the owner is dealing with today win.
  for r in
    select c.id as cid, c.phone_key as pkey
      from public.customers c
     where c.shop_id = p_shop_id
       and c.phone_key like '+8801%'
     order by c.created_at desc, c.id
  loop
    v_hash := public.fraud_phone_hash(r.pkey);
    if v_hash is null then
      continue;
    end if;

    select exists (
      select 1 from public.fraud_customer_reveals rv
       where rv.shop_hash = v_shop_h and rv.phone_hash = v_hash
    ) into v_known;

    if not v_known then
      -- A new number for this shop: it needs one of today's reveals.
      if v_left <= 0 then
        continue;
      end if;
      insert into public.fraud_customer_reveals (shop_hash, phone_hash, day)
      values (v_shop_h, v_hash, v_day)
      on conflict (shop_hash, phone_hash) do nothing;
      v_left := v_left - 1;
    end if;

    v_st := public.fraud_state(v_hash);
    if (v_st ->> 'delivered')::integer + (v_st ->> 'cancelled')::integer + (v_st ->> 'returned')::integer > 0 then
      customer_id := r.cid;
      delivered   := (v_st ->> 'delivered')::integer;
      cancelled   := (v_st ->> 'cancelled')::integer;
      returned    := (v_st ->> 'returned')::integer;
      flagged     := (v_st ->> 'flagged')::boolean;
      return next;
    end if;
  end loop;
end;
$$;

-- Same grants as before (create or replace keeps them; stated again so this file stands on its own).
revoke execute on function public.customer_network_flags(uuid) from public, anon;
grant execute on function public.customer_network_flags(uuid) to authenticated;
