-- S2 (strengthening plan, Release 2): order, stock and billing integrity.
--
--  1. R-18  A parcel that is with the courier is not cancelled on the spot. The cancel is kept as a request
--           (orders.cancel_requested_at); the order stays "in transit" and its stock stays taken until the order
--           is marked "returned", by hand or by the courier. Then the stock goes back, once. A parcel that is
--           delivered anyway clears the request. The status flow itself does not change.
--  2. R-15  Every reply paid from an extra pack gets its own ledger row (credit_events). A check
--           (credit_ledger_mismatches) compares the ledger with the usage counters and with the balance, and
--           ops_health reports a mismatch. Balance = credits.delta (packs, adjustments) + credit_events.delta.
--  3.       ops_health also reports a cancel request whose parcel never came back.
-- The old function bodies are copied from the migrations that created them; only the marked parts are new.

alter table public.orders add column cancel_requested_at timestamptz;
comment on column public.orders.cancel_requested_at is
  'R-18: the owner (or the courier) asked to cancel while the parcel was in transit. Cleared when it is delivered.';

create table public.credit_events (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops (id) on delete cascade,
  kind       text not null check (kind in ('consume', 'opening')),
  delta      integer not null check (delta < 0),
  day        date,                                   -- Asia/Dhaka day of the reply; empty for 'opening'
  created_at timestamptz not null default now()
);
create index credit_events_shop_idx on public.credit_events (shop_id, created_at desc);

alter table public.credit_events enable row level security;
create policy "credit_events: owner read"
  on public.credit_events for select to authenticated
  using (public.owns_shop(shop_id));
revoke all on public.credit_events from anon, authenticated;
grant select on public.credit_events to authenticated;

-- Replies paid from a pack before this migration have no rows: one 'opening' row per shop carries their total.
insert into public.credit_events (shop_id, kind, delta, day)
select u.shop_id, 'opening', -sum(u.credit_replies)::integer, null
  from public.usage u
 group by u.shop_id
having sum(u.credit_replies) > 0;

-- The balance, from the ledger alone.
create function public.credit_balance(p_shop uuid)
returns integer
language sql
stable
security invoker
set search_path = public
as $$
  select (coalesce((select sum(c.delta) from public.credits c where c.shop_id = p_shop), 0)
        + coalesce((select sum(e.delta) from public.credit_events e where e.shop_id = p_shop), 0))::integer
$$;

-- Shops whose books do not add up: the ledger says one thing, the usage counters another, or the balance is
-- below zero. Empty means all is well. Server only.
create function public.credit_ledger_mismatches()
returns table (shop_id uuid, ledger_used bigint, counter_used bigint, balance integer)
language sql
stable
security invoker
set search_path = public
as $$
  with e as (select shop_id, -sum(delta) as used from public.credit_events group by shop_id),
       u as (select shop_id, sum(credit_replies) as used from public.usage group by shop_id),
       s as (select shop_id from e union select shop_id from u)
  select s.shop_id,
         coalesce(e.used, 0)::bigint,
         coalesce(u.used, 0)::bigint,
         public.credit_balance(s.shop_id)
    from s
    left join e on e.shop_id = s.shop_id
    left join u on u.shop_id = s.shop_id
   where coalesce(e.used, 0) <> coalesce(u.used, 0)
      or public.credit_balance(s.shop_id) < 0
$$;

revoke execute on function public.credit_balance(uuid) from public, anon, authenticated;
revoke execute on function public.credit_ledger_mismatches() from public, anon, authenticated;
grant execute on function public.credit_balance(uuid) to service_role;
grant execute on function public.credit_ledger_mismatches() to service_role;

-- set_order_status: R-18 (cancel while in transit is a request) and the request cleared on delivery.

create or replace function public.set_order_status(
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

  -- R-18: a parcel that is with the courier is not cancelled on the spot. The owner has to get it back,
  -- so the cancel is only recorded as a request: the order stays "in transit" and its stock stays taken.
  -- When the parcel is back and the order is marked "returned" (by hand or by the courier), the stock goes
  -- back, once.
  if p_status = 'cancelled' and v_from = 'in_transit' then
    if v_order.cancel_requested_at is not null then
      raise exception 'A cancel request is already waiting for this parcel to come back. Mark the order as returned when it arrives.'
        using hint = 'bad_transition';
    end if;
    update public.orders set cancel_requested_at = now() where id = v_order.id returning * into v_order;
    insert into public.order_events (order_id, shop_id, kind, from_status, to_status, note)
    values (v_order.id, v_order.shop_id, 'status', v_from, v_from,
            left('Cancel requested while the parcel is with the courier. The order stays in transit and the stock stays taken until the parcel is back and the order is marked returned.'
                 || coalesce(' ' || nullif(btrim(coalesce(p_note, '')), ''), ''), 1000));
    return v_order;
  end if;

  -- Stock is taken when the order is confirmed, and given back when a confirmed order is
  -- cancelled or returned.
  if p_status = 'confirmed' and v_order.stock_moves is null then
    perform public.order_take_stock(v_order.id, p_allow_short);
  elsif p_status in ('cancelled', 'returned') and v_order.stock_moves is not null then
    perform public.order_return_stock(v_order.id);
  end if;

  -- A parcel that arrives settles an earlier cancel request: the customer has it.
  update public.orders
     set status = p_status,
         cancel_requested_at = case when p_status = 'delivered' then null else cancel_requested_at end
   where id = v_order.id returning * into v_order;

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

-- courier_apply_status: the same rule for a courier that says "cancelled" for a parcel that is out.

create or replace function public.courier_apply_status(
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

  -- R-18: the courier says "cancelled" for a parcel that is already out. It is not back yet, so the order
  -- stays in transit with a cancel request and the stock stays taken until the courier says "returned".
  if p_status = 'cancelled' and v_from = 'in_transit' then
    if v_order.cancel_requested_at is not null then
      return 'skipped';
    end if;
    update public.orders set cancel_requested_at = now() where id = v_order.id;
    insert into public.order_events (order_id, shop_id, kind, from_status, to_status, note)
    values (v_order.id, v_order.shop_id, 'status', v_from, v_from,
            left('Cancel requested while the parcel is with the courier. The order stays in transit and the stock stays taken until the parcel is back.'
                 || coalesce(' ' || nullif(btrim(coalesce(p_note, '')), ''), ''), 1000));
    return 'held';      -- not 'moved': the order is still in transit, so the owner's email must not say "cancelled"
  end if;

  if p_status in ('cancelled', 'returned') and v_order.stock_moves is not null then
    perform public.order_return_stock(v_order.id);
  end if;

  update public.orders
     set status = p_status,
         cancel_requested_at = case when p_status = 'delivered' then null else cancel_requested_at end
   where id = v_order.id;

  insert into public.order_events (order_id, shop_id, kind, from_status, to_status, note)
  values (v_order.id, v_order.shop_id, 'status', v_from, p_status,
          nullif(left(btrim(coalesce(p_note, '')), 1000), ''));

  return 'moved';
end;
$$;

-- ai_consume_reply: R-15, one ledger row per reply paid from a pack.

create or replace function public.ai_consume_reply(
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
    -- R-15: one ledger row for every reply paid from a pack, written in the same transaction as the counter.
    insert into public.credit_events (shop_id, kind, delta, day) values (p_shop_id, 'consume', -1, p_day);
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

-- ops_health: two new checks (cancel waiting for a parcel, credit ledger mismatch).

create or replace function public.ops_health()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_problems jsonb := '[]'::jsonb;
  v_n        bigint;
  v_age      numeric;
  v_job      record;
  v_has_cron boolean := to_regclass('cron.job') is not null;
  v_last     timestamptz;
begin
  -- Customer messages waiting too long: the sweep is not running or a worker is stuck.
  select count(*), coalesce(round(extract(epoch from now() - min(created_at)) / 60), 0)
    into v_n, v_age
    from public.channel_events
   where kind <> 'echo' and status in ('pending', 'processing') and created_at < now() - interval '10 minutes';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'queue_backlog', 'severity', 'critical', 'count', v_n,
      'detail', format('%s customer message(s) have waited more than 10 minutes; the oldest %s minutes. Check the channel-worker cron job and the function logs.', v_n, v_age));
  end if;

  -- Messages that could not be handled after every try.
  select count(*) into v_n from public.channel_events
   where kind <> 'echo' and status = 'failed' and processed_at > now() - interval '24 hours';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'failed_events', 'severity', case when v_n >= 5 then 'critical' else 'warning' end, 'count', v_n,
      'detail', format('%s customer message(s) failed in the last 24 hours (table channel_events, status failed, kept 30 days). Read the last_error column.', v_n));
  end if;

  -- Replies that were written but did not reach the customer.
  select count(*) into v_n from public.messages
   where role = 'assistant' and meta ->> 'delivery' = 'failed' and created_at > now() - interval '24 hours';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'undelivered_replies', 'severity', case when v_n >= 5 then 'critical' else 'warning' end, 'count', v_n,
      'detail', format('%s AI reply(ies) were not delivered in the last 24 hours (messages.meta.delivery = failed). Look at meta.delivery_error: an expired token or a closed window needs the owner.', v_n));
  end if;
  select count(*) into v_n from public.messages
   where role = 'assistant' and meta ->> 'delivery' = 'pending' and created_at < now() - interval '30 minutes';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'replies_stuck', 'severity', 'critical', 'count', v_n,
      'detail', format('%s reply(ies) are still waiting for another send attempt after 30 minutes. The sweep is not retrying them.', v_n));
  end if;

  -- AI errors in the last hour.
  select count(*) into v_n from public.ai_runs where status = 'error' and created_at > now() - interval '1 hour';
  if v_n >= 10 then
    v_problems := v_problems || jsonb_build_object('code', 'ai_errors', 'severity', 'critical', 'count', v_n,
      'detail', format('%s AI turns ended in an error in the last hour. Check the model key, quota and the Gemini status.', v_n));
  end if;

  -- Courier bookings stuck mid-way: a duplicate booking is possible if someone books again.
  select count(*) into v_n from public.orders where courier_status = 'booking' and courier_synced_at < now() - interval '10 minutes';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'courier_booking_stuck', 'severity', 'critical', 'count', v_n,
      'detail', format('%s courier booking(s) have been "booking" for over 10 minutes. Check with the courier before booking again.', v_n));
  end if;

  -- Stock below zero.
  select count(*) into v_n from public.items where stock < 0;
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'negative_stock', 'severity', 'warning', 'count', v_n,
      'detail', format('%s item(s) have negative stock.', v_n));
  end if;

  -- Money: an approved payment with no plan or credits is a customer who paid and got nothing.
  select count(*) into v_n from public.payments p
   where p.status = 'approved' and p.kind = 'plan' and p.shop_id is not null
     and not exists (select 1 from public.plan_grants g where g.payment_id = p.id);
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'payment_without_plan', 'severity', 'critical', 'count', v_n,
      'detail', format('%s approved plan payment(s) have no plan grant.', v_n));
  end if;
  select count(*) into v_n from public.payments p
   where p.status = 'approved' and p.kind = 'message_pack' and p.shop_id is not null
     and not exists (select 1 from public.credits c where c.payment_id = p.id);
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'payment_without_credits', 'severity', 'critical', 'count', v_n,
      'detail', format('%s approved message pack payment(s) have no credits.', v_n));
  end if;
  select count(*), coalesce(round(extract(epoch from now() - min(created_at)) / 3600), 0) into v_n, v_age
    from public.payments where status = 'pending' and created_at < now() - interval '48 hours';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'payments_waiting', 'severity', 'warning', 'count', v_n,
      'detail', format('%s payment(s) have waited for approval more than 48 hours; the oldest %s hours.', v_n, v_age));
  end if;

  -- R-18: an owner asked to cancel a parcel that was already out, and it has not come back.
  select count(*) into v_n from public.orders
   where status = 'in_transit' and cancel_requested_at is not null and cancel_requested_at < now() - interval '14 days';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'cancel_waiting_parcel', 'severity', 'warning', 'count', v_n,
      'detail', format('%s order(s) have waited more than 14 days for a parcel to come back after a cancel request. Their stock is still taken: check with the courier, then mark them returned.', v_n));
  end if;

  -- R-15: the credit ledger must add up. Every reply paid from a pack has a ledger row, and no balance is below zero.
  select count(*) into v_n from public.credit_ledger_mismatches();
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'credit_ledger_mismatch', 'severity', 'critical', 'count', v_n,
      'detail', format('%s shop(s) have a credit ledger that does not match their usage counters or a negative balance. Run select * from public.credit_ledger_mismatches().', v_n));
  end if;

  -- Jobs that never ran: messages past their expiry date, plans that ended but are still set.
  select count(*) into v_n from public.messages where expires_at < now() - interval '3 hours';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'messages_not_deleted', 'severity', 'warning', 'count', v_n,
      'detail', 'Messages past their expiry date are not being deleted: the ai-delete-expired-messages cron job is not running.');
  end if;
  select count(*) into v_n from public.shops where plan_id is not null and plan_expires_at < now() - interval '1 day';
  if v_n > 0 then
    v_problems := v_problems || jsonb_build_object('code', 'plans_not_ended', 'severity', 'critical', 'count', v_n,
      'detail', format('%s shop(s) kept a plan that ended more than a day ago: the billing-expire-plans cron job is not running.', v_n));
  end if;

  -- The scheduled jobs themselves. (name, longest quiet time in minutes, severity if it is missing or silent)
  if not v_has_cron then
    v_problems := v_problems || jsonb_build_object('code', 'cron_not_installed', 'severity', 'critical', 'count', 1,
      'detail', 'The pg_cron extension is not installed, so no scheduled job runs. Run supabase/optional/all_cron.sql.');
  else
    for v_job in
      select * from (values
        ('channel-worker-every-minute', 10, 'critical'),
        ('billing-expire-plans', 30, 'critical'),
        ('ai-delete-expired-messages', 180, 'warning'),
        ('billing-worker-hourly', 180, 'warning'),
        ('courier-worker-every-15-minutes', 60, 'warning'),
        ('embed-items-every-2-min', 30, 'warning')
      ) as j(name, quiet_minutes, severity)
    loop
      execute 'select max(d.end_time) from cron.job j join cron.job_run_details d on d.jobid = j.jobid
                where j.jobname = $1 and j.active and d.status = ''succeeded'''
        into v_last using v_job.name;
      if v_last is null or v_last < now() - make_interval(mins => v_job.quiet_minutes) then
        v_problems := v_problems || jsonb_build_object('code', 'cron_job_silent', 'severity', v_job.severity, 'count', 1,
          'detail', format('The cron job %s has not succeeded in the last %s minutes (or is not scheduled). Run supabase/optional/all_cron.sql.', v_job.name, v_job.quiet_minutes));
      end if;
    end loop;
  end if;

  return jsonb_build_object('ok', jsonb_array_length(v_problems) = 0, 'checked_at', now(), 'problems', v_problems);
end;
$$;
