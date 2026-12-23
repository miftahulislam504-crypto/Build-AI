-- S5 (strengthening plan, Release 5, workstream H): the faster read policies still show each owner exactly their own
-- rows, the Dhaka day boundaries of the analytics did not move, and every model call is counted. Runs after courier.sql.
-- Uses shops A and B from setup.sql, and its own users C and E (one shop each) and D (no shop). A user has one shop.
\set ON_ERROR_STOP on
reset role;

insert into auth.users (id, email) values
  ('cccccccc-0000-0000-0000-000000000001', 'c@example.test'),
  ('dddddddd-0000-0000-0000-000000000001', 'd@example.test'),
  ('eeeeeeee-0000-0000-0000-000000000001', 'e@example.test');
insert into public.shops (id, owner_id, name, plan_id, ai_state) values
  ('cccccccc-0000-0000-0000-0000000000c1', 'cccccccc-0000-0000-0000-000000000001', 'Shop C1', 'starter', 'active'),
  ('cccccccc-0000-0000-0000-0000000000c2', 'eeeeeeee-0000-0000-0000-000000000001', 'Shop C2', 'starter', 'active');
insert into public.orders (id, shop_id, source, status, lines, subtotal, total) values
  ('cccccccc-0000-0000-0000-0000000000e1', 'cccccccc-0000-0000-0000-0000000000c1', 'manual', 'pending', '[]', 100, 100),
  ('cccccccc-0000-0000-0000-0000000000e2', 'cccccccc-0000-0000-0000-0000000000c2', 'manual', 'pending', '[]', 200, 200);
insert into public.owner_questions (id, shop_id, conversation_id, question, status) values
  ('aaaaaaaa-0000-0000-0000-0000000000f1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000d1', 'Is it washable?', 'open');

-- ---------------------------------------------------------------------------
-- Read policies: the owner sees their rows, and only theirs
-- ---------------------------------------------------------------------------

set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';

select t.ok('S5 policy: A reads own ' || tbl, ok) from (values
  ('items',           exists (select 1 from public.items           where id = 'aaaaaaaa-0000-0000-0000-0000000000a1')),
  ('customers',       exists (select 1 from public.customers       where name = 'Rahim')),
  ('conversations',   exists (select 1 from public.conversations   where id = 'aaaaaaaa-0000-0000-0000-0000000000d1')),
  ('messages',        exists (select 1 from public.messages        where text = 'private')),
  ('orders',          exists (select 1 from public.orders          where id = 'aaaaaaaa-0000-0000-0000-0000000000e1')),
  ('order_events',    exists (select 1 from public.order_events    where order_id = 'aaaaaaaa-0000-0000-0000-0000000000e1')),
  ('owner_questions', exists (select 1 from public.owner_questions where id = 'aaaaaaaa-0000-0000-0000-0000000000f1'))
) as r(tbl, ok);
select t.ok('S5 policy: A sees none of the rows of B or C in the orders table',
  (select count(*) = 0 from public.orders where shop_id not in ('aaaaaaaa-0000-0000-0000-00000000000a')));
select t.ok('S5 policy: the customer view still shows A its customer',
  exists (select 1 from public.customer_overview where name = 'Rahim'));
select t.ok('S5 policy: A can call my_shop_ids and gets exactly its one shop',
  public.my_shop_ids() = array['aaaaaaaa-0000-0000-0000-00000000000a'::uuid]);

set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000001';
select t.ok('S5 policy: C sees its own order and nothing else (not A, B or C2)',
  (select count(*) = 1 and bool_and(id = 'cccccccc-0000-0000-0000-0000000000e1') from public.orders));
select t.ok('S5 policy: the status counts of C come out of the same rows',
  (select count(*) = 1 from public.order_status_counts('cccccccc-0000-0000-0000-0000000000c1') where status = 'pending' and total = 1));
select t.nothing('S5 policy: C cannot count the orders of shop C2 either',
  $q$select 1 from public.order_status_counts('cccccccc-0000-0000-0000-0000000000c2')$q$);
select t.nothing('S5 policy: C cannot read shop A',
  $q$select 1 from public.orders where shop_id = 'aaaaaaaa-0000-0000-0000-00000000000a'$q$);

set request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000001';
select t.ok('S5 policy: a user without a shop gets an empty list, not an error', (select count(*) = 0 from public.orders));
select t.ok('S5 policy: and my_shop_ids is empty', cardinality(public.my_shop_ids()) = 0);

reset role;
set role anon;
select t.raises('S5 policy: a visitor without a login cannot call my_shop_ids', $q$select public.my_shop_ids()$q$);
select t.raises('S5 policy: nor read orders', $q$select count(*) from public.orders$q$);
reset role;

-- ---------------------------------------------------------------------------
-- analytics_daily: same Dhaka days as before, down to the second
-- ---------------------------------------------------------------------------

insert into public.orders (id, shop_id, source, status, lines, subtotal, total, created_at) values
  ('aaaaaaaa-0000-0000-0000-0000000d0001', 'aaaaaaaa-0000-0000-0000-00000000000a', 'messenger', 'confirmed', '[]', 100, 100, '2026-03-09 18:00:00+00'),     -- Dhaka 10 Mar 00:00:00 (first instant)
  ('aaaaaaaa-0000-0000-0000-0000000d0002', 'aaaaaaaa-0000-0000-0000-00000000000a', 'whatsapp',  'delivered', '[]', 200, 200, '2026-03-10 17:59:59+00'),     -- Dhaka 10 Mar 23:59:59
  ('aaaaaaaa-0000-0000-0000-0000000d0003', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual',    'cancelled', '[]', 300, 300, '2026-03-10 18:00:00+00'),     -- Dhaka 11 Mar 00:00:00
  ('aaaaaaaa-0000-0000-0000-0000000d0004', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual',    'confirmed', '[]', 400, 400, '2026-03-11 17:59:59.999+00'), -- Dhaka 11 Mar 23:59:59.999 (last instant)
  ('aaaaaaaa-0000-0000-0000-0000000d0005', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual',    'confirmed', '[]', 500, 500, '2026-03-11 18:00:00+00'),     -- Dhaka 12 Mar 00:00:00: outside
  ('aaaaaaaa-0000-0000-0000-0000000d0006', 'aaaaaaaa-0000-0000-0000-00000000000a', 'playground', 'confirmed', '[]', 600, 600, '2026-03-10 06:00:00+00'),    -- a test order: never counted
  ('aaaaaaaa-0000-0000-0000-0000000d0007', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual',    'confirmed', '[]', 700, 700, '2026-03-09 17:59:59+00');     -- Dhaka 9 Mar 23:59:59: outside

select t.ok('S5 analytics: orders count on their Dhaka day at midnight and just before it',
  (select array_agg(orders order by day) = array[2, 2] and array_agg(day order by day) = array['2026-03-10'::date, '2026-03-11']
     from public.analytics_daily('aaaaaaaa-0000-0000-0000-00000000000a', '2026-03-10', '2026-03-11')));
select t.ok('S5 analytics: sales, sources and cancellations land on the right day',
  (select sales = 300 and messenger = 1 and whatsapp = 1 and manual = 0 and cancelled = 0
     from public.analytics_daily('aaaaaaaa-0000-0000-0000-00000000000a', '2026-03-10', '2026-03-11') where day = '2026-03-10')
  and (select sales = 400 and manual = 2 and cancelled = 1
     from public.analytics_daily('aaaaaaaa-0000-0000-0000-00000000000a', '2026-03-10', '2026-03-11') where day = '2026-03-11'));
-- The old way of asking, written out: every order, its Dhaka date, compared with the day. Ranges that start or end
-- exactly on the edges of the orders above, and one that holds them all.
select t.ok('S5 analytics: every day gives the same orders and sales as comparing the Dhaka date of every order',
  not exists (
    select 1
      from (values ('2026-03-10'::date, '2026-03-11'::date), ('2026-03-11', '2026-03-11'), ('2026-03-09', '2026-03-10'), ('2026-03-08', '2026-03-13')) r(f, u),
           lateral public.analytics_daily('aaaaaaaa-0000-0000-0000-00000000000a', r.f, r.u) a
     where a.orders <> (select count(*) from public.orders o
                         where o.shop_id = 'aaaaaaaa-0000-0000-0000-00000000000a' and o.source <> 'playground'
                           and (o.created_at at time zone 'Asia/Dhaka')::date = a.day)
        or a.sales <> (select coalesce(sum(o.total), 0) from public.orders o
                        where o.shop_id = 'aaaaaaaa-0000-0000-0000-00000000000a' and o.source <> 'playground'
                          and o.status in ('confirmed', 'booked', 'in_transit', 'delivered')
                          and (o.created_at at time zone 'Asia/Dhaka')::date = a.day)));
select t.ok('S5 analytics: a one-day range works',
  (select orders = 2 from public.analytics_daily('aaaaaaaa-0000-0000-0000-00000000000a', '2026-03-10', '2026-03-10')));
select t.raises('S5 analytics: a range over 366 days is still refused', $q$select * from public.analytics_daily('aaaaaaaa-0000-0000-0000-00000000000a', '2024-01-01', '2026-03-10')$q$);

delete from public.orders where id::text like 'aaaaaaaa-0000-0000-0000-0000000d%';

-- ---------------------------------------------------------------------------
-- Token accounting
-- ---------------------------------------------------------------------------

select public.ai_tokens_since('2000-01-01') as base \gset tok_
insert into public.ai_runs (shop_id, channel, model, status, llm_calls, input_tokens, output_tokens, cached_tokens) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'messenger', 'm', 'replied', 2, 100, 50, 40);
insert into public.ai_token_log (shop_id, feature, model, input_tokens, output_tokens, cached_tokens) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'summary', 'm', 200, 20, 0),
  (null, 'chips', 'm', 1000, 100, 0);

select t.ok('S5 tokens: the budget count adds the replies and the other model calls',
  public.ai_tokens_since('2000-01-01') = :'tok_base'::bigint + 150 + 220 + 1100);
select t.ok('S5 tokens: ai_usage shows one shop by feature and channel, and leaves out the chips without a shop',
  (select count(*) = 2
      and bool_or(feature = 'chat' and channel = 'messenger' and input_tokens = 100 and output_tokens = 50 and cached_tokens = 40 and calls = 2)
      and bool_or(feature = 'summary' and channel is null and input_tokens = 200 and calls = 1)
     from public.ai_usage('2000-01-01', 'aaaaaaaa-0000-0000-0000-00000000000a')));
select t.ok('S5 tokens: ai_usage without a shop also shows the chips',
  exists (select 1 from public.ai_usage('2000-01-01') where feature = 'chips' and shop_id is null and input_tokens = 1000));
select t.ok('S5 tokens: the daily view shows how much input came from the cache',
  exists (select 1 from public.ai_runs_daily where cached_input_percent = 40.0));
select t.raises('S5 tokens: an unknown feature is refused',
  $q$insert into public.ai_token_log (shop_id, feature, input_tokens, output_tokens) values (null, 'bogus', 1, 1)$q$);
select t.raises('S5 tokens: a negative count is refused',
  $q$insert into public.ai_token_log (shop_id, feature, input_tokens, output_tokens) values (null, 'chips', -1, 1)$q$);

-- A spike: shop B used 900k tokens today and about 50k a day before. Shop C1 uses 600k every day. Shop A is small.
insert into public.ai_runs (shop_id, channel, model, status, input_tokens, output_tokens, created_at)
  select 'bbbbbbbb-0000-0000-0000-00000000000b', 'messenger', 'm', 'replied', 50000, 0, now() - (n || ' days')::interval - interval '3 hours' from generate_series(1, 7) n;
insert into public.ai_runs (shop_id, channel, model, status, input_tokens, output_tokens, created_at) values
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'messenger', 'm', 'replied', 800000, 100000, now() - interval '1 hour');
insert into public.ai_runs (shop_id, channel, model, status, input_tokens, output_tokens, created_at)
  select 'cccccccc-0000-0000-0000-0000000000c1', 'messenger', 'm', 'replied', 600000, 0, now() - ((n * 24 - 2) || ' hours')::interval from generate_series(0, 7) n;

select t.ok('S5 spikes: a shop far above its own normal is reported with both numbers',
  (select count(*) = 1 and bool_or(shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b' and tokens_24h = 900000 and daily_average_7d = 50000) from public.ai_usage_spikes()));
select t.ok('S5 spikes: a shop that is always that busy is not reported', not exists (select 1 from public.ai_usage_spikes() where shop_id = 'cccccccc-0000-0000-0000-0000000000c1'));
select t.ok('S5 spikes: a small shop is not reported even when it grew a lot', not exists (select 1 from public.ai_usage_spikes() where shop_id = 'aaaaaaaa-0000-0000-0000-00000000000a'));
select t.ok('S5 spikes: a higher floor reports nothing', not exists (select 1 from public.ai_usage_spikes(2000000)));

-- The admin panel counts every run, not the first 1000.
insert into public.ai_runs (shop_id, channel, model, status, input_tokens, output_tokens)
  select 'aaaaaaaa-0000-0000-0000-00000000000a', 'messenger', 'm', 'skipped', 1, 1 from generate_series(1, 1500);
select t.ok('S5 summary: all 1500 runs are counted', (select runs >= 1500 from public.ai_run_summary(now() - interval '1 hour') where status = 'skipped'));

-- Nobody but the server can read or call any of it.
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select t.raises('S5 tokens: an owner cannot read the token log', $q$select count(*) from public.ai_token_log$q$);
select t.raises('S5 tokens: nor write to it', $q$insert into public.ai_token_log (shop_id, feature, input_tokens, output_tokens) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'chips', 1, 1)$q$);
select t.raises('S5 tokens: nor read the daily model view (it was replaced, its closed doors stay closed)', $q$select * from public.ai_runs_daily$q$);
select t.raises('S5 tokens: nor call ai_usage', $q$select * from public.ai_usage('2000-01-01')$q$);
select t.raises('S5 tokens: nor ai_usage_spikes', $q$select * from public.ai_usage_spikes()$q$);
select t.raises('S5 tokens: nor ai_run_summary', $q$select * from public.ai_run_summary('2000-01-01')$q$);
select t.raises('S5 tokens: nor the budget count', $q$select public.ai_tokens_since('2000-01-01')$q$);
reset role;

-- Deleting a shop takes its token log with it.
insert into public.ai_token_log (shop_id, feature, input_tokens, output_tokens) values ('cccccccc-0000-0000-0000-0000000000c2', 'content', 10, 10);
delete from public.shops where id = 'cccccccc-0000-0000-0000-0000000000c2';
select t.ok('S5 delete: deleting a shop deletes its token log', not exists (select 1 from public.ai_token_log where shop_id = 'cccccccc-0000-0000-0000-0000000000c2'));

-- Leave the tables as they were for the race tests that follow.
delete from public.ai_runs;
delete from public.ai_token_log;
