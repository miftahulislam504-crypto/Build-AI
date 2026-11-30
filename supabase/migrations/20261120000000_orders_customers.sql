-- Build AI - Phase 4: Orders and Customers.
--
-- Extends the orders table that the AI wrote in Phase 2, and adds everything the owner needs to
-- run orders from the app: a numbered order list, manual orders, the status flow with stock
-- handling, customers with a caution mark, a status history, and daily analytics.
--
-- Security rules that carry over from the earlier phases:
--  * Row Level Security on every table. The app can read its own shop's rows.
--  * The app has NO write grants on orders. Every change goes through a function below, so totals,
--    status moves and stock cannot be faked from the client. The functions are SECURITY DEFINER
--    and check owns_shop() themselves.
--  * Cost prices are never touched here (items_private is not read by any function in this file).

-- ---------------------------------------------------------------------------
-- Phone helpers (the same rule as normalizeBdPhone in the AI code)
-- ---------------------------------------------------------------------------

-- +8801XXXXXXXXX for a valid Bangladesh mobile number, otherwise null. Bengali digits are fine.
create function public.normalize_bd_phone(p_raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  d text;
begin
  if p_raw is null or btrim(p_raw) = '' then
    return null;
  end if;
  d := translate(p_raw, E'\u09E6\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE\u09EF', '0123456789');
  d := regexp_replace(d, '[[:space:]().-]', '', 'g');
  if left(d, 1) = '+' then
    d := substr(d, 2);
  end if;
  if d !~ '^[0-9]+$' then
    return null;
  end if;
  if left(d, 3) = '880' then
    d := '0' || substr(d, 4);
  end if;
  if d !~ '^01[3-9][0-9]{8}$' then
    return null;
  end if;
  return '+88' || d;
end;
$$;

-- The key that identifies a customer inside one shop: the normalized number, or for a number that
-- is not a valid mobile number (the customer insisted on it) "raw:" plus its digits.
create function public.customer_phone_key(p_raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  n text;
  d text;
begin
  n := public.normalize_bd_phone(p_raw);
  if n is not null then
    return n;
  end if;
  if p_raw is null then
    return null;
  end if;
  d := regexp_replace(
         translate(p_raw, E'\u09E6\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE\u09EF', '0123456789'),
         '[^0-9]', '', 'g');
  if char_length(d) < 5 then
    return null;
  end if;
  return 'raw:' || d;
end;
$$;

revoke execute on function public.normalize_bd_phone(text) from public, anon;
revoke execute on function public.customer_phone_key(text) from public, anon;
grant execute on function public.normalize_bd_phone(text) to authenticated, service_role;
grant execute on function public.customer_phone_key(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Shop settings used by this phase
-- ---------------------------------------------------------------------------

alter table public.shops
  -- shown on invoices
  add column contact_phone text check (contact_phone is null or char_length(contact_phone) <= 40),
  add column address       text check (address is null or char_length(address) <= 300),
  -- which email alerts the owner wants (the channel-broken alert is always sent)
  add column notify_new_orders     boolean not null default true,
  add column notify_owner_questions boolean not null default true,
  add column notify_limit          boolean not null default true,
  -- next human-readable order number for this shop (server only)
  add column next_order_no integer not null default 1;

grant insert (contact_phone, address, notify_new_orders, notify_owner_questions, notify_limit)
  on public.shops to authenticated;
grant update (contact_phone, address, notify_new_orders, notify_owner_questions, notify_limit)
  on public.shops to authenticated;
-- next_order_no is deliberately not granted.

-- ---------------------------------------------------------------------------
-- customers: one row per phone number per shop
-- ---------------------------------------------------------------------------

create table public.customers (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid not null references public.shops (id) on delete cascade,
  name         text check (name is null or char_length(name) <= 200),
  phone        text check (phone is null or char_length(phone) <= 40),
  phone_key    text not null,
  address      text check (address is null or char_length(address) <= 500),
  note         text check (note is null or char_length(note) <= 1000),
  -- A warning for the owner, never an automatic block. Phase 8 adds network-based flags.
  caution      boolean not null default false,
  caution_note text check (caution_note is null or char_length(caution_note) <= 500),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint customers_shop_phone_key unique (shop_id, phone_key)
);

create index customers_shop_created_idx on public.customers (shop_id, created_at desc);

create trigger customers_set_updated_at
  before update on public.customers
  for each row execute function public.set_updated_at();

alter table public.customers enable row level security;

create policy "customers: owner read"
  on public.customers for select to authenticated
  using (public.owns_shop(shop_id));

create policy "customers: owner update"
  on public.customers for update to authenticated
  using (public.owns_shop(shop_id))
  with check (public.owns_shop(shop_id));

-- Customers are created by orders (trigger below), never by hand and never deleted from the app.
revoke all on public.customers from anon, authenticated;
grant select on public.customers to authenticated;
grant update (name, address, note, caution, caution_note) on public.customers to authenticated;

-- ---------------------------------------------------------------------------
-- orders: new columns
-- ---------------------------------------------------------------------------

alter table public.orders
  add column order_no          integer,
  add column customer_id       uuid references public.customers (id) on delete set null,
  add column discount          numeric(12,2) not null default 0 check (discount >= 0),
  -- null: stock not taken yet. A list (maybe empty): stock was taken, and exactly this much, so
  -- cancel/return gives back the same amounts. [{item_id, variant, qty, target: item|variant}]
  add column stock_moves       jsonb check (stock_moves is null or jsonb_typeof(stock_moves) = 'array'),
  -- when the owner was emailed about this order (new or to review)
  add column owner_notified_at timestamptz;

-- Order numbers: 1, 2, 3 ... per shop, in the order the orders were created.
with numbered as (
  select id, row_number() over (partition by shop_id order by created_at, id) as n
    from public.orders
)
update public.orders o set order_no = numbered.n from numbered where o.id = numbered.id;

update public.shops s
   set next_order_no = coalesce((select max(o.order_no) from public.orders o where o.shop_id = s.id), 0) + 1;

alter table public.orders alter column order_no set not null;
create unique index orders_shop_order_no_key on public.orders (shop_id, order_no);
create index orders_customer_idx on public.orders (customer_id);
create index orders_shop_status_idx on public.orders (shop_id, status, created_at desc);
create index orders_unnotified_idx on public.orders (shop_id, created_at)
  where owner_notified_at is null and status in ('pending', 'needs_review');

-- Existing orders: do not email about them after this migration runs.
update public.orders set owner_notified_at = now() where status in ('pending', 'needs_review');

-- Customers for the orders that already exist (test-chat orders do not count).
insert into public.customers (shop_id, name, phone, phone_key, address)
select distinct on (o.shop_id, public.customer_phone_key(o.customer_phone))
       o.shop_id, o.customer_name, o.customer_phone, public.customer_phone_key(o.customer_phone), o.customer_address
  from public.orders o
 where o.source <> 'playground'
   and public.customer_phone_key(o.customer_phone) is not null
 order by o.shop_id, public.customer_phone_key(o.customer_phone), o.created_at desc
on conflict (shop_id, phone_key) do nothing;

update public.orders o
   set customer_id = c.id
  from public.customers c
 where c.shop_id = o.shop_id
   and c.phone_key = public.customer_phone_key(o.customer_phone)
   and o.source <> 'playground';

-- On every new order: give it the next number and attach (or create) the customer.
-- The AI worker inserts with the service role and manual orders come from create_manual_order,
-- so this runs for both. SECURITY DEFINER so it works whichever role inserts.
create function public.orders_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_customer uuid;
begin
  update public.shops
     set next_order_no = next_order_no + 1
   where id = new.shop_id
  returning next_order_no - 1 into new.order_no;

  if new.source <> 'playground' then
    v_key := public.customer_phone_key(new.customer_phone);
    if v_key is not null then
      insert into public.customers as cu (shop_id, name, phone, phone_key, address)
      values (new.shop_id, nullif(btrim(coalesce(new.customer_name, '')), ''),
              new.customer_phone, v_key, nullif(btrim(coalesce(new.customer_address, '')), ''))
      on conflict (shop_id, phone_key) do update
        set name    = coalesce(cu.name, excluded.name),
            address = coalesce(excluded.address, cu.address)
      returning cu.id into v_customer;
      new.customer_id := v_customer;
    end if;
  end if;
  return new;
end;
$$;

create trigger orders_before_insert
  before insert on public.orders
  for each row execute function public.orders_before_insert();

revoke execute on function public.orders_before_insert() from public, anon, authenticated;

-- Test-chat orders disappear together with the test chat, so they never pile up.
create function public.conversations_before_delete_playground()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.channel = 'playground' then
    delete from public.orders where conversation_id = old.id and source = 'playground';
  end if;
  return old;
end;
$$;

create trigger conversations_before_delete_playground
  before delete on public.conversations
  for each row execute function public.conversations_before_delete_playground();

revoke execute on function public.conversations_before_delete_playground() from public, anon, authenticated;

-- Taking stock for an order changes the stock number inside an item's variants. That must not mark
-- the item for a new embedding (the AI search text has no stock in it), so the trigger from
-- Phase 1 now compares the variants without their stock.
create function public.variants_for_embedding(p_variants jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(
           case when jsonb_typeof(t.e) = 'object' then t.e - 'stock' else t.e end
           order by t.ord), '[]'::jsonb)
    from jsonb_array_elements(coalesce(p_variants, '[]'::jsonb)) with ordinality as t(e, ord)
$$;

create or replace function public.items_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    if (new.name, new.type, new.description, new.category, new.attributes,
        public.variants_for_embedding(new.variants))
       is distinct from
       (old.name, old.type, old.description, old.category, old.attributes,
        public.variants_for_embedding(old.variants)) then
      new.embedding_status := 'pending';
      new.embedding_attempts := 0;
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- order_events: the history shown on the order screen
-- ---------------------------------------------------------------------------

create table public.order_events (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.orders (id) on delete cascade,
  shop_id     uuid not null references public.shops (id) on delete cascade,
  kind        text not null check (kind in ('created', 'status', 'edited', 'message')),
  from_status text,
  to_status   text,
  note        text check (note is null or char_length(note) <= 1000),
  created_at  timestamptz not null default now()
);

create index order_events_order_idx on public.order_events (order_id, created_at);

alter table public.order_events enable row level security;

create policy "order events: owner read"
  on public.order_events for select to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.order_events from anon, authenticated;
grant select on public.order_events to authenticated;

-- ---------------------------------------------------------------------------
-- Status flow
-- ---------------------------------------------------------------------------

-- needs_review -> pending (approve) | cancelled (reject)
-- pending      -> confirmed | cancelled
-- confirmed    -> booked | in_transit | delivered | cancelled
-- booked       -> in_transit | delivered | cancelled | returned
-- in_transit   -> delivered | cancelled | returned
-- delivered    -> returned
-- cancelled and returned are final.
create function public.order_transition_allowed(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_from
    when 'needs_review' then p_to in ('pending', 'cancelled')
    when 'pending'      then p_to in ('confirmed', 'cancelled')
    when 'confirmed'    then p_to in ('booked', 'in_transit', 'delivered', 'cancelled')
    when 'booked'       then p_to in ('in_transit', 'delivered', 'cancelled', 'returned')
    when 'in_transit'   then p_to in ('delivered', 'cancelled', 'returned')
    when 'delivered'    then p_to in ('returned')
    else false
  end
$$;

revoke execute on function public.order_transition_allowed(text, text) from public, anon;
grant execute on function public.order_transition_allowed(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Stock. Internal: only the functions below call these.
-- ---------------------------------------------------------------------------

-- Takes stock for every line of the order. A line with a variant that has its own stock uses that;
-- otherwise the item's stock; an item with no stock number is not tracked and is skipped.
-- Not enough stock raises an error with hint 'short_stock', unless p_allow_short is true: then the
-- stock goes down to zero and only what was really available is recorded.
create function public.order_take_stock(p_order_id uuid, p_allow_short boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order  public.orders;
  v_line   jsonb;
  v_item   public.items;
  v_qty    integer;
  v_var    text;
  v_avail  integer;
  v_target text;
  v_take   integer;
  v_label  text;
  v_moves  jsonb := '[]'::jsonb;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then
    raise exception 'Order not found.';
  end if;

  for v_line in select * from jsonb_array_elements(v_order.lines)
  loop
    if v_line ->> 'item_id' is null then
      continue;                                   -- a custom line: nothing to take stock from
    end if;

    select * into v_item
      from public.items
     where id = (v_line ->> 'item_id')::uuid and shop_id = v_order.shop_id
       for update;
    if not found then
      continue;                                   -- the item was deleted since
    end if;

    v_qty := (v_line ->> 'quantity')::integer;
    v_var := nullif(btrim(coalesce(v_line ->> 'variant', '')), '');
    v_avail := null;
    v_target := null;

    if v_var is not null then
      select (e ->> 'stock')::integer into v_avail
        from jsonb_array_elements(v_item.variants) as e
       where lower(e ->> 'name') = lower(v_var)
         and jsonb_typeof(e -> 'stock') = 'number'
       limit 1;
      if v_avail is not null then
        v_target := 'variant';
      end if;
    end if;
    if v_target is null and v_item.stock is not null then
      v_avail := v_item.stock;
      v_target := 'item';
    end if;
    if v_target is null then
      continue;                                   -- stock is not tracked for this line
    end if;

    if v_qty > v_avail then
      if not p_allow_short then
        v_label := v_item.name || coalesce(' (' || v_var || ')', '');
        raise exception 'Not enough stock: % has % left, the order needs %.', v_label, v_avail, v_qty
          using errcode = 'P0001', hint = 'short_stock';
      end if;
      v_take := greatest(v_avail, 0);
    else
      v_take := v_qty;
    end if;

    if v_target = 'variant' then
      update public.items i
         set variants = (
               select jsonb_agg(
                        case when lower(e.v ->> 'name') = lower(v_var)
                                  and jsonb_typeof(e.v -> 'stock') = 'number'
                             then jsonb_set(e.v, '{stock}', to_jsonb(((e.v ->> 'stock')::integer) - v_take))
                             else e.v end
                        order by e.ord)
                 from jsonb_array_elements(i.variants) with ordinality as e(v, ord)
             )
       where i.id = v_item.id;
    else
      update public.items set stock = stock - v_take where id = v_item.id;
    end if;

    v_moves := v_moves || jsonb_build_object(
      'item_id', v_item.id, 'variant', v_var, 'qty', v_take, 'target', v_target);
  end loop;

  update public.orders set stock_moves = v_moves where id = p_order_id;
  return v_moves;
end;
$$;

-- Gives back exactly what order_take_stock recorded. Safe to call twice (the second call does
-- nothing because stock_moves is cleared).
create function public.order_return_stock(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_move  jsonb;
  v_qty   integer;
  v_var   text;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found or v_order.stock_moves is null then
    return;
  end if;

  for v_move in select * from jsonb_array_elements(v_order.stock_moves)
  loop
    v_qty := (v_move ->> 'qty')::integer;
    v_var := v_move ->> 'variant';
    if v_qty is null or v_qty <= 0 then
      continue;
    end if;

    if v_move ->> 'target' = 'variant' then
      update public.items i
         set variants = (
               select jsonb_agg(
                        case when lower(e.v ->> 'name') = lower(v_var)
                                  and jsonb_typeof(e.v -> 'stock') = 'number'
                             then jsonb_set(e.v, '{stock}', to_jsonb(((e.v ->> 'stock')::integer) + v_qty))
                             else e.v end
                        order by e.ord)
                 from jsonb_array_elements(i.variants) with ordinality as e(v, ord)
             )
       where i.id = (v_move ->> 'item_id')::uuid and i.shop_id = v_order.shop_id;
    else
      -- Only when the item still tracks stock (the owner may have switched tracking off).
      update public.items
         set stock = stock + v_qty
       where id = (v_move ->> 'item_id')::uuid and shop_id = v_order.shop_id and stock is not null;
    end if;
  end loop;

  update public.orders set stock_moves = null where id = p_order_id;
end;
$$;

revoke execute on function public.order_take_stock(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.order_return_stock(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- set_order_status: the only way to move an order along (app and later the couriers)
-- ---------------------------------------------------------------------------

create function public.set_order_status(
  p_order_id    uuid,
  p_status      text,
  p_note        text default null,
  p_allow_short boolean default false
)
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
  if not found or not public.owns_shop(v_order.shop_id) then
    raise exception 'Order not found.';
  end if;

  v_from := v_order.status;
  if not public.order_transition_allowed(v_from, p_status) then
    raise exception 'An order that is "%" cannot be moved to "%".', v_from, p_status
      using hint = 'bad_transition';
  end if;

  -- An order from the test chat must never take real stock.
  if v_order.source = 'playground' and p_status = 'confirmed' then
    raise exception 'This order came from the test chat, so it cannot be confirmed. Cancel it instead.'
      using hint = 'invalid';
  end if;

  -- Stock is taken when the order is confirmed, and given back when a confirmed order is
  -- cancelled or returned.
  if p_status = 'confirmed' and v_order.stock_moves is null then
    perform public.order_take_stock(v_order.id, p_allow_short);
  elsif p_status in ('cancelled', 'returned') and v_order.stock_moves is not null then
    perform public.order_return_stock(v_order.id);
  end if;

  update public.orders set status = p_status where id = v_order.id returning * into v_order;

  insert into public.order_events (order_id, shop_id, kind, from_status, to_status, note)
  values (v_order.id, v_order.shop_id, 'status', v_from, p_status,
          nullif(left(btrim(coalesce(p_note, '')), 1000), ''));

  -- Leaving review settles the matching question in the Inbox.
  if v_from = 'needs_review' then
    update public.owner_questions
       set status = 'answered',
           answer = case when p_status = 'pending' then 'Order approved.' else 'Order rejected.' end,
           answered_at = now()
     where order_id = v_order.id and status = 'open';
  end if;

  return v_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- create_manual_order
--   p_customer: {name, phone, address}
--   p_lines:    [{item_id?, name, variant?, quantity, unit_price}]
--   p_status:   'confirmed' (default, takes stock) or 'pending'
-- ---------------------------------------------------------------------------

create function public.create_manual_order(
  p_shop_id         uuid,
  p_customer        jsonb,
  p_lines           jsonb,
  p_delivery_charge numeric default 0,
  p_discount        numeric default 0,
  p_note            text default null,
  p_extra           jsonb default '{}'::jsonb,
  p_status          text default 'confirmed',
  p_allow_short     boolean default false
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name     text := nullif(btrim(coalesce(p_customer ->> 'name', '')), '');
  v_phone_in text := nullif(btrim(coalesce(p_customer ->> 'phone', '')), '');
  v_phone    text;
  v_address  text := nullif(btrim(coalesce(p_customer ->> 'address', '')), '');
  v_line     jsonb;
  v_lines    jsonb := '[]'::jsonb;
  v_item     public.items;
  v_item_id  uuid;
  v_lname    text;
  v_variant  text;
  v_qty      integer;
  v_price    numeric;
  v_subtotal numeric := 0;
  v_charge   numeric := coalesce(p_delivery_charge, 0);
  v_discount numeric := coalesce(p_discount, 0);
  v_order    public.orders;
begin
  if not public.owns_shop(p_shop_id) then
    raise exception 'Shop not found.';
  end if;
  if p_status not in ('confirmed', 'pending') then
    raise exception 'A new order starts as confirmed or pending.';
  end if;
  if v_name is null then
    raise exception 'Enter the customer''s name.' using hint = 'invalid';
  end if;
  if char_length(v_name) > 200 then
    raise exception 'The customer''s name is too long.' using hint = 'invalid';
  end if;
  if v_phone_in is not null then
    v_phone := public.normalize_bd_phone(v_phone_in);
    if v_phone is null then
      raise exception 'Enter a valid Bangladesh mobile number, like 01712345678.' using hint = 'invalid';
    end if;
  end if;
  if v_address is not null and char_length(v_address) > 500 then
    raise exception 'The address is too long.' using hint = 'invalid';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 50 then
    raise exception 'Add 1 to 50 items to the order.' using hint = 'invalid';
  end if;
  if v_charge < 0 or v_charge > 1000000 then
    raise exception 'The delivery charge is not valid.' using hint = 'invalid';
  end if;
  if v_discount < 0 then
    raise exception 'The discount cannot be negative.' using hint = 'invalid';
  end if;
  if p_extra is null or jsonb_typeof(p_extra) <> 'object' then
    p_extra := '{}'::jsonb;
  end if;

  for v_line in select * from jsonb_array_elements(p_lines)
  loop
    v_lname := nullif(btrim(coalesce(v_line ->> 'name', '')), '');
    v_variant := nullif(btrim(coalesce(v_line ->> 'variant', '')), '');
    begin
      v_qty := (v_line ->> 'quantity')::integer;
      v_price := (v_line ->> 'unit_price')::numeric;
    exception when others then
      raise exception 'Every item needs a quantity and a price.' using hint = 'invalid';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 99 then
      raise exception 'Quantity must be a whole number from 1 to 99.' using hint = 'invalid';
    end if;
    if v_price is null or v_price < 0 or v_price > 10000000 then
      raise exception 'A price is not valid.' using hint = 'invalid';
    end if;

    v_item_id := null;
    if v_line ->> 'item_id' is not null then
      begin
        v_item_id := (v_line ->> 'item_id')::uuid;
      exception when others then
        raise exception 'An item id is not valid.' using hint = 'invalid';
      end;
      select * into v_item from public.items where id = v_item_id and shop_id = p_shop_id;
      if not found then
        raise exception 'An item in this order was not found in your inventory.' using hint = 'invalid';
      end if;
      v_lname := coalesce(v_lname, v_item.name);
      if jsonb_array_length(v_item.variants) > 0 then
        if v_variant is null then
          raise exception 'Choose a variant for %.', v_item.name using hint = 'invalid';
        end if;
        if not exists (select 1 from jsonb_array_elements(v_item.variants) e
                        where lower(e ->> 'name') = lower(v_variant)) then
          raise exception '"%" is not an option for %.', v_variant, v_item.name using hint = 'invalid';
        end if;
      else
        v_variant := null;
      end if;
    elsif v_lname is null then
      raise exception 'Every item needs a name.' using hint = 'invalid';
    end if;
    if char_length(v_lname) > 200 then
      raise exception 'An item name is too long.' using hint = 'invalid';
    end if;

    v_lines := v_lines || jsonb_build_object(
      'item_id', v_item_id, 'name', v_lname, 'variant', v_variant,
      'quantity', v_qty, 'unit_price', v_price);
    v_subtotal := v_subtotal + v_qty * v_price;
  end loop;

  if v_discount > v_subtotal + v_charge then
    raise exception 'The discount is more than the order total.' using hint = 'invalid';
  end if;

  insert into public.orders (
    shop_id, customer_name, customer_phone, customer_address, extra, lines,
    subtotal, delivery_charge, discount, total, source, status, note)
  values (
    p_shop_id, v_name, coalesce(v_phone, v_phone_in), v_address, p_extra, v_lines,
    round(v_subtotal, 2), round(v_charge, 2), round(v_discount, 2),
    round(v_subtotal + v_charge - v_discount, 2), 'manual', p_status,
    nullif(left(btrim(coalesce(p_note, '')), 1000), ''))
  returning * into v_order;

  insert into public.order_events (order_id, shop_id, kind, to_status, note)
  values (v_order.id, p_shop_id, 'created', p_status, 'Created by hand.');

  if p_status = 'confirmed' then
    perform public.order_take_stock(v_order.id, p_allow_short);
    select * into v_order from public.orders where id = v_order.id;
  end if;

  return v_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- update_order: fix contact details, note, delivery charge and discount.
-- p_changes keys: customer_name, customer_phone, customer_address, note, delivery_charge, discount.
-- The items of an order are not edited: cancel it and create a new one.
-- ---------------------------------------------------------------------------

create function public.update_order(p_order_id uuid, p_changes jsonb)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order   public.orders;
  v_name    text;
  v_phone   text;
  v_address text;
  v_note    text;
  v_charge  numeric;
  v_disc    numeric;
  v_phone_in text;
  v_key     text;
  v_cust    uuid;
  v_changed text[] := '{}';
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or not public.owns_shop(v_order.shop_id) then
    raise exception 'Order not found.';
  end if;
  if v_order.status in ('cancelled', 'returned') then
    raise exception 'A cancelled or returned order cannot be edited.' using hint = 'invalid';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'Nothing to change.' using hint = 'invalid';
  end if;

  v_name := v_order.customer_name;
  v_phone := v_order.customer_phone;
  v_address := v_order.customer_address;
  v_note := v_order.note;
  v_charge := v_order.delivery_charge;
  v_disc := v_order.discount;

  if p_changes ? 'customer_name' then
    v_name := nullif(btrim(coalesce(p_changes ->> 'customer_name', '')), '');
    if v_name is null then
      raise exception 'Enter the customer''s name.' using hint = 'invalid';
    end if;
    if char_length(v_name) > 200 then
      raise exception 'The customer''s name is too long.' using hint = 'invalid';
    end if;
  end if;
  if p_changes ? 'customer_phone' then
    v_phone_in := nullif(btrim(coalesce(p_changes ->> 'customer_phone', '')), '');
    if v_phone_in is null then
      v_phone := null;
    else
      v_phone := public.normalize_bd_phone(v_phone_in);
      if v_phone is null then
        raise exception 'Enter a valid Bangladesh mobile number, like 01712345678.' using hint = 'invalid';
      end if;
    end if;
  end if;
  if p_changes ? 'customer_address' then
    v_address := nullif(btrim(coalesce(p_changes ->> 'customer_address', '')), '');
    if v_address is not null and char_length(v_address) > 500 then
      raise exception 'The address is too long.' using hint = 'invalid';
    end if;
  end if;
  if p_changes ? 'note' then
    v_note := nullif(left(btrim(coalesce(p_changes ->> 'note', '')), 1000), '');
  end if;
  begin
    if p_changes ? 'delivery_charge' then
      v_charge := (p_changes ->> 'delivery_charge')::numeric;
    end if;
    if p_changes ? 'discount' then
      v_disc := (p_changes ->> 'discount')::numeric;
    end if;
  exception when others then
    raise exception 'The delivery charge or discount is not a number.' using hint = 'invalid';
  end;
  if v_charge is null or v_charge < 0 or v_charge > 1000000 then
    raise exception 'The delivery charge is not valid.' using hint = 'invalid';
  end if;
  if v_disc is null or v_disc < 0 then
    raise exception 'The discount cannot be negative.' using hint = 'invalid';
  end if;
  if v_disc > v_order.subtotal + v_charge then
    raise exception 'The discount is more than the order total.' using hint = 'invalid';
  end if;

  if v_name is distinct from v_order.customer_name then v_changed := v_changed || 'name'; end if;
  if v_phone is distinct from v_order.customer_phone then v_changed := v_changed || 'phone'; end if;
  if v_address is distinct from v_order.customer_address then v_changed := v_changed || 'address'; end if;
  if v_note is distinct from v_order.note then v_changed := v_changed || 'note'; end if;
  if v_charge <> v_order.delivery_charge then v_changed := v_changed || 'delivery charge'; end if;
  if v_disc <> v_order.discount then v_changed := v_changed || 'discount'; end if;

  if cardinality(v_changed) = 0 then
    return v_order;
  end if;

  -- A new phone number may belong to another customer.
  v_cust := v_order.customer_id;
  if v_phone is distinct from v_order.customer_phone and v_order.source <> 'playground' then
    v_key := public.customer_phone_key(v_phone);
    if v_key is null then
      v_cust := null;
    else
      insert into public.customers as cu (shop_id, name, phone, phone_key, address)
      values (v_order.shop_id, v_name, v_phone, v_key, v_address)
      on conflict (shop_id, phone_key) do update
        set name = coalesce(cu.name, excluded.name)
      returning cu.id into v_cust;
    end if;
  end if;

  update public.orders
     set customer_name = v_name,
         customer_phone = v_phone,
         customer_address = v_address,
         note = v_note,
         delivery_charge = round(v_charge, 2),
         discount = round(v_disc, 2),
         total = round(v_order.subtotal + v_charge - v_disc, 2),
         customer_id = v_cust
   where id = v_order.id
  returning * into v_order;

  insert into public.order_events (order_id, shop_id, kind, note)
  values (v_order.id, v_order.shop_id, 'edited', 'Changed: ' || array_to_string(v_changed, ', ') || '.');

  return v_order;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

-- How many orders are in each status (the filter chips and the review badge).
create function public.order_status_counts(p_shop_id uuid)
returns table (status text, total integer)
language sql
stable
security invoker
set search_path = public
as $$
  select o.status, count(*)::integer
    from public.orders o
   where o.shop_id = p_shop_id and o.source <> 'playground'
   group by o.status
$$;

-- Customers with their order numbers. Spent = confirmed, booked, in transit and delivered orders
-- (not cancelled, returned, or still waiting for you).
create view public.customer_overview
with (security_invoker = true) as
select c.id, c.shop_id, c.name, c.phone, c.address, c.note, c.caution, c.caution_note, c.created_at,
       s.orders_count, s.delivered_count, s.cancelled_count, s.returned_count,
       s.total_spent, s.last_order_at,
       exists (
         select 1
           from public.orders o
           join public.conversations cv on cv.id = o.conversation_id
          where o.customer_id = c.id and cv.blocked
       ) as has_blocked_chat
  from public.customers c
  left join lateral (
    select count(*)::integer                                                         as orders_count,
           (count(*) filter (where o.status = 'delivered'))::integer                 as delivered_count,
           (count(*) filter (where o.status = 'cancelled'))::integer                 as cancelled_count,
           (count(*) filter (where o.status = 'returned'))::integer                  as returned_count,
           coalesce(sum(o.total) filter (
             where o.status in ('confirmed', 'booked', 'in_transit', 'delivered')), 0) as total_spent,
           max(o.created_at)                                                         as last_order_at
      from public.orders o
     where o.customer_id = c.id
  ) s on true;

revoke all on public.customer_overview from anon, authenticated;
grant select on public.customer_overview to authenticated;

-- One row per Asia/Dhaka day in the range, with zeros for quiet days.
-- sales = total of confirmed, booked, in transit and delivered orders created that day.
create function public.analytics_daily(p_shop_id uuid, p_from date, p_to date)
returns table (
  day            date,
  orders         integer,
  sales          numeric,
  messenger      integer,
  whatsapp       integer,
  manual         integer,
  cancelled      integer,
  ai_replies     integer,
  credit_replies integer
)
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if p_to < p_from or p_to - p_from > 365 then
    raise exception 'Choose a range of at most 366 days.';
  end if;
  return query
  select d.day::date,
         coalesce(o.orders, 0), coalesce(o.sales, 0),
         coalesce(o.messenger, 0), coalesce(o.whatsapp, 0), coalesce(o.manual, 0),
         coalesce(o.cancelled, 0),
         coalesce(u.ai_replies, 0), coalesce(u.credit_replies, 0)
    from generate_series(p_from, p_to, interval '1 day') as d(day)
    left join (
      select (x.created_at at time zone 'Asia/Dhaka')::date as day,
             count(*)::integer                                                                  as orders,
             coalesce(sum(x.total) filter (
               where x.status in ('confirmed', 'booked', 'in_transit', 'delivered')), 0)        as sales,
             (count(*) filter (where x.source = 'messenger'))::integer                          as messenger,
             (count(*) filter (where x.source = 'whatsapp'))::integer                           as whatsapp,
             (count(*) filter (where x.source = 'manual'))::integer                             as manual,
             (count(*) filter (where x.status = 'cancelled'))::integer                          as cancelled
        from public.orders x
       where x.shop_id = p_shop_id
         and x.source <> 'playground'
         and (x.created_at at time zone 'Asia/Dhaka')::date between p_from and p_to
       group by 1
    ) o on o.day = d.day::date
    left join public.usage u on u.shop_id = p_shop_id and u.day = d.day::date
   order by d.day;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants. The app calls these functions; it has no direct write access to orders.
-- ---------------------------------------------------------------------------

revoke execute on function public.set_order_status(uuid, text, text, boolean) from public, anon;
revoke execute on function public.create_manual_order(uuid, jsonb, jsonb, numeric, numeric, text, jsonb, text, boolean) from public, anon;
revoke execute on function public.update_order(uuid, jsonb) from public, anon;
revoke execute on function public.order_status_counts(uuid) from public, anon;
revoke execute on function public.analytics_daily(uuid, date, date) from public, anon;

grant execute on function public.set_order_status(uuid, text, text, boolean) to authenticated;
grant execute on function public.create_manual_order(uuid, jsonb, jsonb, numeric, numeric, text, jsonb, text, boolean) to authenticated;
grant execute on function public.update_order(uuid, jsonb) to authenticated;
grant execute on function public.order_status_counts(uuid) to authenticated;
grant execute on function public.analytics_daily(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- AI order alerts (server only). The AI worker emails the owner about new orders.
-- ---------------------------------------------------------------------------

-- Live updates in the app: new AI orders appear in the list without a refresh.
do $$
begin
  alter publication supabase_realtime add table public.orders;
exception when others then
  raise notice 'Could not add orders to the realtime publication: %', sqlerrm;
end;
$$;
