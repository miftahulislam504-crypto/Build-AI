-- Release 5 (strengthening plan, workstream H): performance and AI cost.
-- Every change here is measured by tools/perf (before and after on the same data) and keeps what the screens return.
--
--   1. Ownership is looked up once per query, not once per row. The seven read policies of the tables that grow
--      (orders, order_events, customers, conversations, messages, owner_questions, items) called owns_shop() for
--      every row. It is a security definer function, so Postgres cannot fold it into the query. Now the shops of the
--      signed-in user are read once and each row is compared with that list. Same rule, same result.
--      Write policies, and every other table, are not touched.
--   2. analytics_daily compared the Dhaka date of every order. The index on created_at could not be used, so a
--      7 day chart read all orders of the shop. It now asks for a time range that is the same Dhaka days.
--   3. ai_runs gets an index on created_at alone (the hourly budget check and the admin summary have no shop).
--   4. Tokens of every model call are counted: ai_runs.cached_tokens (what Gemini served from its cache) and the new
--      ai_token_log for the calls that are not a chat reply (rolling summary, content, ad plan, daily chips).
--      ai_tokens_since, used by the budget email, now adds both.
--   5. Reports for the operator: ai_usage (per shop, feature and channel), ai_usage_spikes (a shop far above its own
--      normal) and ai_run_summary (the admin AI health panel counted at most 1000 rows; this counts all).

-- ---------------------------------------------------------------------------
-- 1. Ownership once per query
-- ---------------------------------------------------------------------------

create function public.my_shop_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(s.id), '{}'::uuid[])
    from public.shops s
   where s.owner_id = (select auth.uid());
$$;

revoke execute on function public.my_shop_ids() from public, anon;
grant execute on function public.my_shop_ids() to authenticated;

alter policy "items: owner read"           on public.items           using (shop_id = any ((select public.my_shop_ids())::uuid[]));
alter policy "conversations: owner read"   on public.conversations   using (shop_id = any ((select public.my_shop_ids())::uuid[]));
alter policy "messages: owner read"        on public.messages        using (shop_id = any ((select public.my_shop_ids())::uuid[]));
alter policy "orders: owner read"          on public.orders          using (shop_id = any ((select public.my_shop_ids())::uuid[]));
alter policy "owner questions: owner read" on public.owner_questions using (shop_id = any ((select public.my_shop_ids())::uuid[]));
alter policy "customers: owner read"       on public.customers       using (shop_id = any ((select public.my_shop_ids())::uuid[]));
alter policy "order events: owner read"    on public.order_events    using (shop_id = any ((select public.my_shop_ids())::uuid[]));

-- ---------------------------------------------------------------------------
-- 2. analytics_daily: a range the index on created_at can use
-- ---------------------------------------------------------------------------
-- Asia/Dhaka has no daylight saving, so "the Dhaka date is between p_from and p_to" is exactly
-- "created_at is at or after midnight of p_from and before midnight of the day after p_to".

create or replace function public.analytics_daily(p_shop_id uuid, p_from date, p_to date)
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
         and x.created_at >= (p_from::timestamp at time zone 'Asia/Dhaka')
         and x.created_at <  ((p_to + 1)::timestamp at time zone 'Asia/Dhaka')
       group by 1
    ) o on o.day = d.day::date
    left join public.usage u on u.shop_id = p_shop_id and u.day = d.day::date
   order by d.day;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3 and 4. Token accounting
-- ---------------------------------------------------------------------------

create index ai_runs_created_idx on public.ai_runs (created_at);

-- Input tokens Gemini read from its cache (billed at a lower price). 0 when the model reports none.
alter table public.ai_runs add column cached_tokens integer not null default 0 check (cached_tokens >= 0);

-- Model calls that are not a chat reply. A chat reply is already one row of ai_runs.
create table public.ai_token_log (
  id            bigint generated always as identity primary key,
  shop_id       uuid references public.shops (id) on delete cascade,   -- null for the daily sample chips (no shop)
  feature       text not null check (feature in ('summary', 'content', 'ad_plan', 'chips')),
  model         text,
  input_tokens  integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cached_tokens integer not null default 0 check (cached_tokens >= 0),
  created_at    timestamptz not null default now()
);

create index ai_token_log_created_idx on public.ai_token_log (created_at);
create index ai_token_log_shop_created_idx on public.ai_token_log (shop_id, created_at desc);

alter table public.ai_token_log enable row level security;
revoke all on public.ai_token_log from anon, authenticated;

-- Same columns as before, one new column at the end: the share of input tokens served from Gemini's cache.
create or replace view public.ai_runs_daily
with (security_invoker = true) as
select (created_at at time zone 'Asia/Dhaka')::date as day,
       model,
       count(*) filter (where status in ('replied', 'fallback_owner'))  as replied_turns,
       count(*)                                                         as turns,
       round(avg(input_tokens)  filter (where status in ('replied', 'fallback_owner')), 1) as avg_input_tokens,
       round(avg(output_tokens) filter (where status in ('replied', 'fallback_owner')), 1) as avg_output_tokens,
       round(avg(llm_calls)     filter (where status in ('replied', 'fallback_owner')), 2) as avg_llm_calls,
       round(avg(latency_ms)    filter (where status in ('replied', 'fallback_owner')))    as avg_latency_ms,
       count(*) filter (where cardinality(guard_failures) > 0)          as turns_with_guard_failure,
       round(100.0 * sum(cached_tokens) / nullif(sum(input_tokens), 0), 1) as cached_input_percent
  from public.ai_runs
 group by 1, 2;

-- The monthly budget email: chat replies plus every other model call.
create or replace function public.ai_tokens_since(p_since timestamptz) returns bigint
language sql stable set search_path = public as
$$
  select (select coalesce(sum(input_tokens + output_tokens), 0) from public.ai_runs      where created_at >= p_since)
       + (select coalesce(sum(input_tokens + output_tokens), 0) from public.ai_token_log where created_at >= p_since)
$$;

-- ---------------------------------------------------------------------------
-- 5. Reports (server only)
-- ---------------------------------------------------------------------------

-- Tokens since a moment, per shop, feature and channel. Pass a shop id to look at one shop.
--   select * from public.ai_usage(now() - interval '7 days') order by input_tokens + output_tokens desc limit 20;
-- Per conversation: group public.ai_runs by conversation_id.
create function public.ai_usage(p_since timestamptz, p_shop_id uuid default null)
returns table (shop_id uuid, feature text, channel text, calls bigint, input_tokens bigint, output_tokens bigint, cached_tokens bigint)
language sql stable set search_path = public as
$$
  select r.shop_id, 'chat'::text, r.channel, coalesce(sum(r.llm_calls), 0)::bigint,
         coalesce(sum(r.input_tokens), 0)::bigint, coalesce(sum(r.output_tokens), 0)::bigint, coalesce(sum(r.cached_tokens), 0)::bigint
    from public.ai_runs r
   where r.created_at >= p_since and (p_shop_id is null or r.shop_id = p_shop_id)
   group by r.shop_id, r.channel
  union all
  select l.shop_id, l.feature, null::text, count(*)::bigint,
         coalesce(sum(l.input_tokens), 0)::bigint, coalesce(sum(l.output_tokens), 0)::bigint, coalesce(sum(l.cached_tokens), 0)::bigint
    from public.ai_token_log l
   where l.created_at >= p_since and (p_shop_id is null or l.shop_id = p_shop_id)
   group by l.shop_id, l.feature
$$;

-- Shops whose last 24 hours are far above their own normal: at least p_floor tokens and at least p_factor times
-- the average day of the 7 days before. Most expensive first, at most 5 rows.
create function public.ai_usage_spikes(p_floor bigint default 500000, p_factor numeric default 5)
returns table (shop_id uuid, tokens_24h bigint, daily_average_7d bigint)
language sql stable set search_path = public as
$$
  with spend as (
    select shop_id,
           sum(input_tokens + output_tokens) filter (where created_at >= now() - interval '24 hours')::bigint as last_day,
           sum(input_tokens + output_tokens) filter (where created_at <  now() - interval '24 hours')::bigint as before
      from (
        select shop_id, input_tokens, output_tokens, created_at from public.ai_runs      where created_at >= now() - interval '8 days'
        union all
        select shop_id, input_tokens, output_tokens, created_at from public.ai_token_log where created_at >= now() - interval '8 days' and shop_id is not null
      ) x
     group by shop_id
  )
  select s.shop_id, s.last_day, (coalesce(s.before, 0) / 7)::bigint
    from spend s
   where s.last_day >= p_floor
     and s.last_day >= p_factor * (coalesce(s.before, 0) / 7.0)
   order by s.last_day desc
   limit 5
$$;

-- Runs of the last period by status, all of them (the admin panel used to read the first 1000 rows).
create function public.ai_run_summary(p_since timestamptz)
returns table (status text, runs bigint)
language sql stable set search_path = public as
$$ select r.status, count(*)::bigint from public.ai_runs r where r.created_at >= p_since group by r.status order by 2 desc $$;

revoke execute on function public.ai_usage(timestamptz, uuid)       from public, anon, authenticated;
revoke execute on function public.ai_usage_spikes(bigint, numeric)  from public, anon, authenticated;
revoke execute on function public.ai_run_summary(timestamptz)       from public, anon, authenticated;
grant  execute on function public.ai_usage(timestamptz, uuid)       to service_role;
grant  execute on function public.ai_usage_spikes(bigint, numeric)  to service_role;
grant  execute on function public.ai_run_summary(timestamptz)       to service_role;
