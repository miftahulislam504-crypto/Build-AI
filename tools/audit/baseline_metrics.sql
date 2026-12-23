-- EZ Sales AI: Phase 0 baseline. READ ONLY, no customer names, phones or message text.
-- Paste the whole file into the Supabase SQL editor, press Run, and save the result table
-- (Export, CSV). It is one statement on purpose: the editor shows only one result.
--
-- Note: finished channel events are deleted after 48 hours, so the "queue" rows cover two days only.
-- Token counts are not money: multiply them by the current price of your Gemini model.
with
runs as (
  select * from public.ai_runs where created_at > now() - interval '7 days'
),
good as (
  select * from runs where status in ('replied', 'fallback_owner')
),
ev as (
  select * from public.channel_events where kind <> 'echo'
)
select section, metric, value from (
  -- AI turns, last 7 days
  select 1 as ord, 'ai_7d' as section, 'turns: ' || status as metric, count(*)::text as value from runs group by status
  union all
  select 2, 'ai_7d', 'latency ms p50 / p95 / max',
    coalesce(percentile_cont(0.5) within group (order by latency_ms)::int::text, '-') || ' / ' ||
    coalesce(percentile_cont(0.95) within group (order by latency_ms)::int::text, '-') || ' / ' ||
    coalesce(max(latency_ms)::text, '-') from good
  union all
  select 3, 'ai_7d', 'avg tokens per reply in / out',
    coalesce(round(avg(input_tokens))::text, '-') || ' / ' || coalesce(round(avg(output_tokens))::text, '-') from good
  union all
  select 4, 'ai_7d', 'avg model calls per reply', coalesce(round(avg(llm_calls), 2)::text, '-') from good
  union all
  select 5, 'ai_7d', 'replies the output guard rejected at least once (%)',
    coalesce(round(100.0 * count(*) filter (where cardinality(guard_failures) > 0) / nullif(count(*), 0), 1)::text, '-') from good
  union all
  select 6, 'ai_7d', 'guard failure: ' || g, count(*)::text from runs, unnest(guard_failures) g group by g

  -- Queue (last 48 hours of customer messages)
  union all
  select 10, 'queue_48h', 'events: ' || status, count(*)::text from ev group by status
  union all
  select 11, 'queue_48h', 'seconds from received to finished p50 / p95',
    coalesce(round(percentile_cont(0.5) within group (order by extract(epoch from processed_at - created_at))::numeric, 1)::text, '-') || ' / ' ||
    coalesce(round(percentile_cont(0.95) within group (order by extract(epoch from processed_at - created_at))::numeric, 1)::text, '-')
    from ev where processed_at is not null
  union all
  select 12, 'queue_48h', 'oldest waiting event (minutes)',
    coalesce(round(extract(epoch from now() - min(created_at)) / 60)::text, '0') from ev where status in ('pending', 'processing')
  union all
  select 13, 'queue_48h', 'events needing more than one attempt', count(*)::text from ev where attempts > 1

  -- Orders, last 30 days
  union all
  select 20, 'orders_30d', source || ' / ' || status, count(*)::text
    from public.orders where created_at > now() - interval '30 days' group by source, status
  union all
  select 21, 'orders_30d', 'same phone, same total, within 10 minutes (possible duplicates)', count(*)::text
    from public.orders a join public.orders b
      on a.shop_id = b.shop_id and a.customer_phone = b.customer_phone and a.total = b.total
     and a.id < b.id and abs(extract(epoch from a.created_at - b.created_at)) < 600
    where a.created_at > now() - interval '30 days'

  -- Stock and courier health
  union all
  select 30, 'health', 'items with negative stock', count(*)::text from public.items where stock < 0
  union all
  select 31, 'health', 'courier bookings stuck for over 10 minutes', count(*)::text
    from public.orders where courier_status = 'booking' and courier_synced_at < now() - interval '10 minutes'
  union all
  select 32, 'health', 'channels: ' || type || ' / ' || status, count(*)::text from public.channels group by type, status
  union all
  select 33, 'health', 'embeddings: ' || embedding_status, count(*)::text from public.items group by embedding_status
  union all
  select 34, 'health', 'messages past their expiry date (cleanup job not running if > 0)', count(*)::text
    from public.messages where expires_at < now() - interval '2 hours'
  union all
  select 35, 'health', 'shops whose plan ended over 3 days ago but is still set (expiry job not running if > 0)', count(*)::text
    from public.shops where plan_id is not null and plan_expires_at < now() - interval '3 days'

  -- Money
  union all
  select 40, 'billing', 'payments: ' || status, count(*)::text from public.payments group by status
  union all
  select 41, 'billing', 'oldest pending payment (hours)',
    coalesce(round(extract(epoch from now() - min(created_at)) / 3600)::text, '0') from public.payments where status = 'pending'
  union all
  select 42, 'billing', 'RECONCILE approved plan payments without a plan grant', count(*)::text
    from public.payments p where p.status = 'approved' and p.kind = 'plan' and p.shop_id is not null
     and not exists (select 1 from public.plan_grants g where g.payment_id = p.id)
  union all
  select 43, 'billing', 'RECONCILE approved pack payments without credits', count(*)::text
    from public.payments p where p.status = 'approved' and p.kind = 'message_pack' and p.shop_id is not null
     and not exists (select 1 from public.credits c where c.payment_id = p.id)

  -- Security drift: both must be 0
  union all
  select 50, 'security', 'public tables without row level security', count(*)::text
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
  union all
  select 51, 'security', 'public tables readable or writable without sign-in', count(*)::text
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'v')
      and has_table_privilege('anon', c.oid, 'select,insert,update,delete')

  -- Size
  union all
  select 60, 'size', 'shops / items / orders / messages',
    (select count(*) from public.shops) || ' / ' || (select count(*) from public.items) || ' / ' ||
    (select count(*) from public.orders) || ' / ' || (select count(*) from public.messages)
  union all
  select 61, 'size', 'database size', pg_size_pretty(pg_database_size(current_database()))
) as m
order by ord, metric;

-- Run separately (works only when pg_cron is enabled). You should see the jobs for: channel-worker,
-- courier tracking, content chips, embeddings, message cleanup, limit reset and billing.
--
--   select j.jobname, j.schedule, j.active,
--          (select max(d.end_time) from cron.job_run_details d where d.jobid = j.jobid and d.status = 'succeeded') as last_success
--     from cron.job j order by 1;
