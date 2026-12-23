-- Times the queries the app and the workers run most, on the data of seed.sql. Best of 5 runs, in milliseconds.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
set role authenticated;
select set_config('request.jwt.claim.sub', md5('u0')::uuid::text, false) \g /dev/null
create temp table r (name text, ms numeric, rows bigint);
create function pg_temp.bench(p_name text, p_sql text) returns void language plpgsql as $$
declare t0 timestamptz; best numeric := 1e12; n bigint; i int;
begin
  for i in 1..5 loop
    t0 := clock_timestamp();
    execute 'select count(*) from (' || p_sql || ') x' into n;
    best := least(best, extract(epoch from clock_timestamp()-t0)*1000);
  end loop;
  insert into r values (p_name, round(best,1), n);
end $$;
select pg_temp.bench('orders list (newest 300)', format($q$select * from public.orders where shop_id=%L order by created_at desc limit 300$q$, md5('s0')::uuid));
select pg_temp.bench('order status counts', format($q$select * from public.order_status_counts(%L)$q$, md5('s0')::uuid));
select pg_temp.bench('home chart, 7 days', format($q$select * from public.analytics_daily(%L, current_date-6, current_date)$q$, md5('s0')::uuid));
select pg_temp.bench('analytics, 90 days', format($q$select * from public.analytics_daily(%L, current_date-89, current_date)$q$, md5('s0')::uuid));
select pg_temp.bench('customers list (first 1000)', format($q$select * from public.customer_overview where shop_id=%L order by last_order_at desc nulls last limit 1000$q$, md5('s0')::uuid));
select pg_temp.bench('inventory list (500)', format($q$select id,name,price,stock,updated_at from public.items where shop_id=%L order by updated_at desc limit 500$q$, md5('s0')::uuid));
select pg_temp.bench('inbox questions (all)', format($q$select * from public.owner_questions where shop_id=%L order by created_at desc limit 1000$q$, md5('s0')::uuid));
select pg_temp.bench('one chat (40 msgs)', format($q$select * from public.messages where conversation_id=%L order by created_at$q$, md5('v1')::uuid));

-- Server side (no row level security): the budget email and the admin AI health panel.
reset role;
create temp table r2 (name text, ms numeric);
create function pg_temp.time_it(p_name text, p_sql text) returns void language plpgsql as $$
declare t0 timestamptz; best numeric := 1e12; i int;
begin
  for i in 1..5 loop t0 := clock_timestamp(); execute p_sql; best := least(best, extract(epoch from clock_timestamp()-t0)*1000); end loop;
  insert into r2 values (p_name, round(best,1));
end $$;
select pg_temp.time_it('budget check: tokens this month', $q$select public.ai_tokens_since(date_trunc('month', now()))$q$);
select pg_temp.time_it('admin AI health: runs in 24h', $q$select count(*) from public.ai_runs where created_at >= now() - interval '1 day'$q$);

select name || ' | ' || ms || ' ms | ' || rows || ' rows' from r
union all
select name || ' | ' || ms || ' ms' from r2;
