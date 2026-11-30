-- Build AI - Phase 2: AI core.
--
-- Adds what the AI worker needs: conversations and messages, the owner question loop, a first
-- version of orders (Phase 4 extends it), usage metering with extra-message credits, a run log for
-- cost measurement, an AI-only item search that returns variants, and two shop settings.
--
-- Security rules that carry over from Phase 0 and 1:
--  * Row Level Security on every table. The app can read its own shop's rows; the AI worker and the
--    Edge Functions write (service_role bypasses RLS, so their protection is in code).
--  * The AI worker must never read items_private (cost prices). tools/check_ai_no_private.py enforces
--    that in CI by scanning the AI code.

-- ---------------------------------------------------------------------------
-- Shop settings for the AI
-- ---------------------------------------------------------------------------

alter table public.shops
  add column ai_use_emoji boolean not null default false;

grant insert (ai_use_emoji) on public.shops to authenticated;
grant update (ai_use_emoji) on public.shops to authenticated;

-- ---------------------------------------------------------------------------
-- conversations
-- ---------------------------------------------------------------------------

create table public.conversations (
  id                   uuid primary key default gen_random_uuid(),
  shop_id              uuid not null references public.shops (id) on delete cascade,
  channel              text not null check (channel in ('playground', 'messenger', 'whatsapp')),
  -- the customer's id on the channel (page-scoped id or phone); null in the playground
  customer_ref         text,
  customer_name        text,
  state                text not null default 'open' check (state in ('open', 'ordered', 'closed')),
  blocked              boolean not null default false,
  -- the AI stays quiet until this time (owner replied by hand, Phase 3)
  silent_until         timestamptz,
  last_customer_msg_at timestamptz,
  -- order being collected: {lines, customer, extra, note, status, awaiting_since}
  order_draft          jsonb not null default '{}'::jsonb check (jsonb_typeof(order_draft) = 'object'),
  -- simple lock so two workers never answer the same conversation at once
  processing_until     timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index conversations_shop_updated_idx on public.conversations (shop_id, updated_at desc);
create unique index conversations_channel_customer_key
  on public.conversations (shop_id, channel, customer_ref)
  where customer_ref is not null;

create trigger conversations_set_updated_at
  before update on public.conversations
  for each row execute function public.set_updated_at();

alter table public.conversations enable row level security;

create policy "conversations: owner read"
  on public.conversations for select to authenticated
  using (public.owns_shop(shop_id));

-- The owner may wipe their own playground chats (the "New chat" button). Real customer
-- conversations are never deleted from the app.
create policy "conversations: owner delete playground"
  on public.conversations for delete to authenticated
  using (public.owns_shop(shop_id) and channel = 'playground');

revoke all on public.conversations from anon, authenticated;
grant select, delete on public.conversations to authenticated;

-- ---------------------------------------------------------------------------
-- messages (deleted automatically after expires_at, default 90 days)
-- ---------------------------------------------------------------------------

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  shop_id         uuid not null references public.shops (id) on delete cascade,
  role            text not null check (role in ('customer', 'assistant', 'owner', 'system')),
  text            text not null check (char_length(text) <= 8000),
  media_ref       text,
  -- assistant messages: {tools: [...], input_tokens, output_tokens, via}
  meta            jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default (now() + interval '90 days')
);

create index messages_conversation_idx on public.messages (conversation_id, created_at);
create index messages_expires_idx on public.messages (expires_at);

alter table public.messages enable row level security;

create policy "messages: owner read"
  on public.messages for select to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.messages from anon, authenticated;
grant select on public.messages to authenticated;

-- ---------------------------------------------------------------------------
-- orders: first version, written by the AI. Phase 4 adds the screens and more columns.
-- ---------------------------------------------------------------------------

create table public.orders (
  id               uuid primary key default gen_random_uuid(),
  shop_id          uuid not null references public.shops (id) on delete cascade,
  conversation_id  uuid references public.conversations (id) on delete set null,
  customer_name    text,
  customer_phone   text,
  customer_address text,
  -- other order fields the shop asked for (size, colour, date, ...)
  extra            jsonb not null default '{}'::jsonb,
  -- [{item_id, name, variant, quantity, unit_price}], prices copied from the item at order time
  lines            jsonb not null default '[]'::jsonb,
  subtotal         numeric(12,2) not null default 0,
  delivery_charge  numeric(12,2) not null default 0,
  total            numeric(12,2) not null default 0,
  source           text not null check (source in ('messenger', 'whatsapp', 'manual', 'playground')),
  status           text not null default 'pending'
                     check (status in ('draft', 'needs_review', 'pending', 'confirmed', 'booked',
                                       'in_transit', 'delivered', 'cancelled', 'returned')),
  review_reason    text,
  note             text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index orders_shop_created_idx on public.orders (shop_id, created_at desc);
create index orders_shop_phone_idx on public.orders (shop_id, customer_phone, created_at desc);

create trigger orders_set_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

alter table public.orders enable row level security;

create policy "orders: owner read"
  on public.orders for select to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.orders from anon, authenticated;
grant select on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- owner_questions: things the AI could not answer, waiting for the owner
-- ---------------------------------------------------------------------------

create table public.owner_questions (
  id               uuid primary key default gen_random_uuid(),
  shop_id          uuid not null references public.shops (id) on delete cascade,
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  reason           text not null default 'unknown_info'
                     check (reason in ('unknown_info', 'discount_request', 'complaint', 'order_review', 'other')),
  -- written by the AI as a standalone question for the owner
  question         text not null check (char_length(btrim(question)) between 1 and 1000),
  -- what the customer actually wrote
  customer_message text check (customer_message is null or char_length(customer_message) <= 2000),
  order_id         uuid references public.orders (id) on delete set null,
  status           text not null default 'open' check (status in ('open', 'answered', 'expired', 'dismissed')),
  answer           text check (answer is null or char_length(answer) <= 4000),
  answered_at      timestamptz,
  notified_at      timestamptz,
  created_at       timestamptz not null default now()
);

create index owner_questions_shop_idx on public.owner_questions (shop_id, status, created_at desc);
create index owner_questions_conversation_idx on public.owner_questions (conversation_id);

alter table public.owner_questions enable row level security;

create policy "owner questions: owner read"
  on public.owner_questions for select to authenticated
  using (public.owns_shop(shop_id));

-- Answers go through the owner-answer Edge Function, which also writes to the customer.
revoke all on public.owner_questions from anon, authenticated;
grant select on public.owner_questions to authenticated;

-- ---------------------------------------------------------------------------
-- usage and credits
-- ---------------------------------------------------------------------------

create table public.usage (
  shop_id            uuid not null references public.shops (id) on delete cascade,
  day                date not null,                       -- Asia/Dhaka calendar day
  ai_replies         integer not null default 0,          -- paid from the plan's daily limit
  credit_replies     integer not null default 0,          -- paid from extra message packs
  playground_replies integer not null default 0,          -- test chat, not counted against the plan
  input_tokens       bigint not null default 0,
  output_tokens      bigint not null default 0,
  primary key (shop_id, day)
);

alter table public.usage enable row level security;

create policy "usage: owner read"
  on public.usage for select to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.usage from anon, authenticated;
grant select on public.usage to authenticated;

-- Ledger of extra message packs (Phase 11 adds rows when a payment arrives).
-- Balance = sum of extra_pack and adjustment rows minus usage.credit_replies.
create table public.credits (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops (id) on delete cascade,
  kind       text not null check (kind in ('extra_pack', 'adjustment')),
  delta      integer not null,
  note       text,
  created_at timestamptz not null default now()
);

create index credits_shop_idx on public.credits (shop_id);

alter table public.credits enable row level security;

create policy "credits: owner read"
  on public.credits for select to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.credits from anon, authenticated;
grant select on public.credits to authenticated;

-- ---------------------------------------------------------------------------
-- ai_runs: one row per AI turn, for cost and quality measurement. Server only.
-- ---------------------------------------------------------------------------

create table public.ai_runs (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete set null,
  channel         text not null,
  model           text,
  status          text not null,       -- replied, fallback_owner, limit_reached, skipped, error
  llm_calls       integer not null default 0,
  input_tokens    integer not null default 0,
  output_tokens   integer not null default 0,
  tools           text[] not null default '{}',
  guard_failures  text[] not null default '{}',
  latency_ms      integer,
  created_at      timestamptz not null default now()
);

create index ai_runs_shop_created_idx on public.ai_runs (shop_id, created_at desc);

alter table public.ai_runs enable row level security;
revoke all on public.ai_runs from anon, authenticated;

-- Average cost inputs per replied turn, by day. Run it in the SQL editor to price the plans.
create view public.ai_runs_daily
with (security_invoker = true) as
select (created_at at time zone 'Asia/Dhaka')::date as day,
       model,
       count(*) filter (where status in ('replied', 'fallback_owner'))  as replied_turns,
       count(*)                                                         as turns,
       round(avg(input_tokens)  filter (where status in ('replied', 'fallback_owner')), 1) as avg_input_tokens,
       round(avg(output_tokens) filter (where status in ('replied', 'fallback_owner')), 1) as avg_output_tokens,
       round(avg(llm_calls)     filter (where status in ('replied', 'fallback_owner')), 2) as avg_llm_calls,
       round(avg(latency_ms)    filter (where status in ('replied', 'fallback_owner')))    as avg_latency_ms,
       count(*) filter (where cardinality(guard_failures) > 0)          as turns_with_guard_failure
  from public.ai_runs
 group by 1, 2;

revoke all on public.ai_runs_daily from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Metering. All three functions are for the server only (service_role).
-- ---------------------------------------------------------------------------

-- Replies still available today: what is left of the daily plan limit plus extra-pack credits.
create function public.ai_remaining(p_shop_id uuid, p_day date, p_daily_limit integer)
returns integer
language sql
stable
security invoker
set search_path = public
as $$
  select greatest(p_daily_limit - coalesce((select u.ai_replies from public.usage u
                                              where u.shop_id = p_shop_id and u.day = p_day), 0), 0)
         + greatest(
             coalesce((select sum(c.delta) from public.credits c where c.shop_id = p_shop_id), 0)
             - coalesce((select sum(u.credit_replies) from public.usage u where u.shop_id = p_shop_id), 0),
             0)
$$;

-- Counts one AI reply. The plan's daily limit is used first, then extra-pack credits.
-- Playground replies are counted separately against a small safety cap (p_daily_limit).
-- Returns {source: plan | credit | playground | denied, limit_reached_now: boolean}.
create function public.ai_consume_reply(
  p_shop_id       uuid,
  p_day           date,
  p_daily_limit   integer,
  p_playground    boolean default false,
  p_input_tokens  integer default 0,
  p_output_tokens integer default 0
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_usage    public.usage;
  v_credits  integer;
  v_source   text;
  v_left     integer;
  v_reached  boolean := false;
begin
  -- One reply at a time per shop, so two parallel replies cannot both take the last slot.
  perform 1 from public.shops where id = p_shop_id for update;

  insert into public.usage (shop_id, day) values (p_shop_id, p_day)
  on conflict (shop_id, day) do nothing;

  select * into v_usage from public.usage where shop_id = p_shop_id and day = p_day;

  if p_playground then
    if v_usage.playground_replies >= p_daily_limit then
      return jsonb_build_object('source', 'denied', 'limit_reached_now', false);
    end if;
    update public.usage
       set playground_replies = playground_replies + 1,
           input_tokens = input_tokens + greatest(p_input_tokens, 0),
           output_tokens = output_tokens + greatest(p_output_tokens, 0)
     where shop_id = p_shop_id and day = p_day;
    return jsonb_build_object('source', 'playground', 'limit_reached_now', false);
  end if;

  if v_usage.ai_replies < p_daily_limit then
    v_source := 'plan';
    update public.usage
       set ai_replies = ai_replies + 1,
           input_tokens = input_tokens + greatest(p_input_tokens, 0),
           output_tokens = output_tokens + greatest(p_output_tokens, 0)
     where shop_id = p_shop_id and day = p_day;
  else
    select coalesce(sum(c.delta), 0) into v_credits from public.credits c where c.shop_id = p_shop_id;
    select v_credits - coalesce(sum(u.credit_replies), 0) into v_credits
      from public.usage u where u.shop_id = p_shop_id;
    if v_credits <= 0 then
      return jsonb_build_object('source', 'denied', 'limit_reached_now', false);
    end if;
    v_source := 'credit';
    update public.usage
       set credit_replies = credit_replies + 1,
           input_tokens = input_tokens + greatest(p_input_tokens, 0),
           output_tokens = output_tokens + greatest(p_output_tokens, 0)
     where shop_id = p_shop_id and day = p_day;
  end if;

  v_left := public.ai_remaining(p_shop_id, p_day, p_daily_limit);
  if v_left <= 0 then
    update public.shops set ai_state = 'limit_reached'
     where id = p_shop_id and ai_state = 'active';
    v_reached := found;
  end if;

  return jsonb_build_object('source', v_source, 'limit_reached_now', v_reached);
end;
$$;

-- Take or give back the right to answer one conversation (a few minutes at most).
create function public.ai_claim_conversation(p_conversation_id uuid, p_ttl_seconds integer default 120)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  update public.conversations
     set processing_until = now() + make_interval(secs => greatest(p_ttl_seconds, 5))
   where id = p_conversation_id
     and (processing_until is null or processing_until < now())
  returning id into v_id;
  return v_id is not null;
end;
$$;

create function public.ai_release_conversation(p_conversation_id uuid)
returns void
language sql
security invoker
set search_path = public
as $$
  update public.conversations set processing_until = null where id = p_conversation_id;
$$;

revoke execute on function public.ai_remaining(uuid, date, integer) from public, anon, authenticated;
revoke execute on function public.ai_consume_reply(uuid, date, integer, boolean, integer, integer) from public, anon, authenticated;
revoke execute on function public.ai_claim_conversation(uuid, integer) from public, anon, authenticated;
revoke execute on function public.ai_release_conversation(uuid) from public, anon, authenticated;
grant execute on function public.ai_remaining(uuid, date, integer) to service_role;
grant execute on function public.ai_consume_reply(uuid, date, integer, boolean, integer, integer) to service_role;
grant execute on function public.ai_claim_conversation(uuid, integer) to service_role;
grant execute on function public.ai_release_conversation(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- AI item search. Like search_items, plus description, variants and attributes.
-- Never returns cost price (it is in items_private, which this function does not touch)
-- or the embedding. Server only.
-- ---------------------------------------------------------------------------

create function public.ai_search_items(
  p_shop_id         uuid,
  p_query           text,
  p_query_embedding extensions.vector(1024) default null,
  p_limit           integer default 8
)
returns table (
  id          uuid,
  name        text,
  type        text,
  category    text,
  description text,
  price       numeric,
  stock       integer,
  variants    jsonb,
  attributes  jsonb,
  has_images  boolean,
  score       real
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select i.id, i.name, i.type, i.category, i.description, i.price, i.stock,
         i.variants, i.attributes, cardinality(i.images) > 0 as has_images,
         greatest(
           similarity(i.name, p_query),
           case when i.name ilike '%' || p_query || '%'
                  or coalesce(i.category, '') ilike '%' || p_query || '%'
                  or coalesce(i.description, '') ilike '%' || p_query || '%'
                then 0.6 else 0 end,
           coalesce(1 - (i.embedding <=> p_query_embedding), 0)
         )::real as score
    from public.items i
   where i.shop_id = p_shop_id
     and i.is_active
     and (
       i.name ilike '%' || p_query || '%'
       or coalesce(i.category, '') ilike '%' || p_query || '%'
       or coalesce(i.description, '') ilike '%' || p_query || '%'
       or similarity(i.name, p_query) > 0.2
       or (p_query_embedding is not null and i.embedding is not null)
     )
   order by score desc, i.name
   limit least(greatest(p_limit, 1), 20);
$$;

revoke execute on function public.ai_search_items(uuid, text, extensions.vector, integer) from public, anon, authenticated;
grant execute on function public.ai_search_items(uuid, text, extensions.vector, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Live updates in the app (Inbox, Playground). RLS still applies to what each user receives.
-- ---------------------------------------------------------------------------

do $$
begin
  alter publication supabase_realtime add table public.owner_questions;
exception when others then
  raise notice 'Could not add owner_questions to the realtime publication: %', sqlerrm;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when others then
  raise notice 'Could not add messages to the realtime publication: %', sqlerrm;
end;
$$;
