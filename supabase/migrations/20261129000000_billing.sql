-- Phase 11: Billing and Launch.
--
--  1. Plans are sold for a period (default 30 days) and paid by bKash: the owner sends money to the
--     operator's bKash number, then types the TrxID and the number they sent from on the billing page.
--  2. A payment is checked in one of two ways: the operator approves it in the Admin screen, or the
--     operator's phone forwards the bKash "You have received Tk ..." SMS to the payment-webhook function
--     and the match (TrxID + amount + sender) approves it at once. Either way the plan or the extra
--     messages are applied by ONE database function, once.
--  3. A plan has an end date (shops.plan_expires_at). After the end date plus a grace period the shop has
--     no plan and the AI stops. A null end date means "no end" (shops given a plan by hand before this).
--  4. Extra message packs go into the existing credits ledger (kind extra_pack).
--  5. admins: who may use the Admin screens.
--
-- Everything money-related is server only: row level security with no policy and no grant. The functions
-- are for the service role only (the Edge Functions), like the metering functions of Phase 2.

-- ---------------------------------------------------------------------------
-- shops: when the current plan ends
-- ---------------------------------------------------------------------------

alter table public.shops add column plan_expires_at timestamptz;
-- plan_id, ai_state and plan_expires_at are changed by the server only (the app has no grant for them).

-- ---------------------------------------------------------------------------
-- admins: the people who may use the Admin screens. A row is added by hand (supabase/optional/billing_admin.sql).
-- ---------------------------------------------------------------------------

create table public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);

alter table public.admins enable row level security;

create policy "admins: read own row"
  on public.admins for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.admins from anon, authenticated;
grant select on public.admins to authenticated;

-- ---------------------------------------------------------------------------
-- billing_settings: one row, edited in the Admin screen
-- ---------------------------------------------------------------------------

create table public.billing_settings (
  id                   integer primary key default 1 check (id = 1),
  -- Off until the operator has typed a bKash number and switched it on.
  enabled              boolean not null default false,
  bkash_number         text not null default '' check (bkash_number = '' or bkash_number ~ '^01[3-9][0-9]{8}$'),
  -- send_money: personal or agent number. payment: a bKash merchant number.
  bkash_kind           text not null default 'send_money' check (bkash_kind in ('send_money', 'payment')),
  -- Shown to the owner under the steps. Plain text, for example how long a check takes.
  instructions         text not null default '' check (char_length(instructions) <= 1500),
  period_days          integer not null default 30 check (period_days between 1 and 366),
  -- The AI keeps working this many days after the end date, so a late payment does not cut off sales.
  grace_days           integer not null default 2 check (grace_days between 0 and 30),
  -- An email is sent this many days before the end date.
  remind_days          integer not null default 3 check (remind_days between 0 and 30),
  submits_per_day      integer not null default 10 check (submits_per_day between 1 and 100),
  max_pending          integer not null default 3 check (max_pending between 1 and 20),
  -- A forwarded SMS older than this (days) is not used for an automatic match.
  receipt_max_age_days integer not null default 14 check (receipt_max_age_days between 1 and 90),
  -- On: a payment whose TrxID, amount and number match a forwarded bKash message is approved at once.
  -- Off (default): the match is only noted on the payment and you approve it with one tap. A text message
  -- sent from a fake sender could imitate a bKash message, so switch this on only when you accept that.
  auto_approve         boolean not null default false,
  updated_at           timestamptz not null default now()
);

insert into public.billing_settings (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- message_packs: extra AI replies for sale (draft prices from the plan, M13)
-- ---------------------------------------------------------------------------

create table public.message_packs (
  id         text primary key check (id ~ '^[a-z0-9][a-z0-9_-]{1,40}$'),
  name       text not null check (char_length(btrim(name)) between 1 and 80),
  replies    integer not null check (replies between 1 and 1000000),
  price_bdt  integer not null check (price_bdt between 1 and 10000000),
  sort_order integer not null default 0,
  is_active  boolean not null default true
);

insert into public.message_packs (id, name, replies, price_bdt, sort_order) values
  ('pack-300',  '300 extra messages',   300,  299, 1),
  ('pack-1000', '1,000 extra messages', 1000, 999, 2),
  ('pack-3000', '3,000 extra messages', 3000, 2799, 3)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- payments: what an owner says they paid. The record stays when the shop is deleted (accounting); only
-- shop_id is cleared, the shop's name at the time is kept.
-- ---------------------------------------------------------------------------

create table public.payments (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid references public.shops (id) on delete set null,
  shop_name    text not null,
  kind         text not null check (kind in ('plan', 'message_pack')),
  product_id   text not null,
  product_name text not null,
  -- The price when it was submitted. The owner never sends an amount: the server reads the price.
  amount_bdt   integer not null check (amount_bdt > 0),
  -- plan: days the plan runs. message_pack: replies in the pack.
  period_days  integer,
  quantity     integer,
  trx_id       text not null check (trx_id ~ '^[A-Z0-9]{8,12}$'),
  sender_phone text not null check (sender_phone ~ '^\+8801[3-9][0-9]{8}$'),
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  verified_by  text check (verified_by in ('admin', 'sms')),
  -- A hint for the operator (why an automatic match did not happen) or the reason of a rejection.
  note         text check (note is null or char_length(note) <= 500),
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  decided_by   uuid,
  constraint payments_decided check ((status = 'pending') = (decided_at is null))
);

-- A TrxID counts once: a rejected payment frees it (the owner may have picked the wrong product).
create unique index payments_trx_live_uidx on public.payments (trx_id) where status <> 'rejected';
create index payments_status_idx on public.payments (status, created_at);
create index payments_shop_idx on public.payments (shop_id, created_at desc);

-- ---------------------------------------------------------------------------
-- bkash_received: money that arrived, as read from the operator's SMS. Used for the automatic match.
-- ---------------------------------------------------------------------------

create table public.bkash_received (
  trx_id             text primary key check (trx_id ~ '^[A-Z0-9]{8,12}$'),
  amount_bdt         numeric(12, 2) not null check (amount_bdt > 0),
  sender_phone       text check (sender_phone is null or sender_phone ~ '^\+8801[3-9][0-9]{8}$'),
  received_at        timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  claimed_payment_id uuid references public.payments (id) on delete set null
);

-- ---------------------------------------------------------------------------
-- plan_grants: every time a plan started, was given by the operator, ended or ran out
-- ---------------------------------------------------------------------------

create table public.plan_grants (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops (id) on delete cascade,
  plan_id    text,
  kind       text not null check (kind in ('purchase', 'admin', 'expired', 'ended')),
  starts_at  timestamptz,
  ends_at    timestamptz,
  payment_id uuid references public.payments (id) on delete set null,
  note       text,
  created_by uuid,
  created_at timestamptz not null default now()
);

create index plan_grants_shop_idx on public.plan_grants (shop_id, created_at desc);
create index plan_grants_expired_idx on public.plan_grants (kind, created_at) where kind = 'expired';

-- ---------------------------------------------------------------------------
-- billing_notices: which reminder emails were already sent (once per end date)
-- ---------------------------------------------------------------------------

create table public.billing_notices (
  shop_id    uuid not null references public.shops (id) on delete cascade,
  kind       text not null check (kind in ('expiring', 'expired')),
  period_end timestamptz not null,
  sent_at    timestamptz not null default now(),
  primary key (shop_id, kind, period_end)
);

-- ---------------------------------------------------------------------------
-- admin_log: what the operator did in the Admin screen. The shop id has no foreign key on purpose.
-- ---------------------------------------------------------------------------

create table public.admin_log (
  id         uuid primary key default gen_random_uuid(),
  admin_id   uuid,
  action     text not null,
  shop_id    uuid,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index admin_log_created_idx on public.admin_log (created_at desc);

-- ---------------------------------------------------------------------------
-- credits: an extra pack can be applied once per payment
-- ---------------------------------------------------------------------------

alter table public.credits add column payment_id uuid references public.payments (id) on delete set null;
create unique index credits_payment_uidx on public.credits (payment_id) where payment_id is not null;

-- ---------------------------------------------------------------------------
-- Server only: row level security, no policy, no grant.
-- ---------------------------------------------------------------------------

alter table public.billing_settings enable row level security;
alter table public.message_packs    enable row level security;
alter table public.payments         enable row level security;
alter table public.bkash_received   enable row level security;
alter table public.plan_grants      enable row level security;
alter table public.billing_notices  enable row level security;
alter table public.admin_log        enable row level security;

revoke all on public.billing_settings from anon, authenticated;
revoke all on public.message_packs    from anon, authenticated;
revoke all on public.payments         from anon, authenticated;
revoke all on public.bkash_received   from anon, authenticated;
revoke all on public.plan_grants      from anon, authenticated;
revoke all on public.billing_notices  from anon, authenticated;
revoke all on public.admin_log        from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Functions (service role only)
-- ---------------------------------------------------------------------------

-- Gives a shop a plan for p_days days. The same plan while it is still running adds the days to its end
-- date; anything else (no plan, an ended plan, another plan) starts now. A plan that is given also wakes
-- the AI up (ai_state off or limit_reached becomes active). kind: purchase or admin.
create function public.billing_grant_plan(
  p_shop    uuid,
  p_plan    text,
  p_days    integer,
  p_kind    text,
  p_payment uuid default null,
  p_note    text default null,
  p_by      uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_shop  public.shops;
  v_start timestamptz;
  v_end   timestamptz;
begin
  if p_days is null or p_days < 1 or p_days > 366 then
    return jsonb_build_object('ok', false, 'error', 'bad_days');
  end if;
  if p_kind not in ('purchase', 'admin') then
    return jsonb_build_object('ok', false, 'error', 'bad_kind');
  end if;
  perform 1 from public.plans where id = p_plan;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'unknown_plan');
  end if;

  select * into v_shop from public.shops where id = p_shop for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_shop');
  end if;

  if v_shop.plan_id = p_plan and v_shop.plan_expires_at is not null and v_shop.plan_expires_at > now() then
    v_start := v_shop.plan_expires_at;
  else
    v_start := now();
  end if;
  v_end := v_start + make_interval(days => p_days);

  update public.shops
     set plan_id = p_plan,
         plan_expires_at = v_end,
         ai_state = case when ai_state in ('off', 'limit_reached') then 'active' else ai_state end
   where id = p_shop;

  insert into public.plan_grants (shop_id, plan_id, kind, starts_at, ends_at, payment_id, note, created_by)
  values (p_shop, p_plan, p_kind, v_start, v_end, p_payment, p_note, p_by);

  return jsonb_build_object('ok', true, 'plan_id', p_plan, 'starts_at', v_start, 'ends_at', v_end);
end;
$$;

-- Ends a shop's plan now (the operator's decision). The AI stops.
create function public.billing_end_plan(p_shop uuid, p_by uuid default null, p_note text default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_shop public.shops;
begin
  select * into v_shop from public.shops where id = p_shop for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_shop');
  end if;
  if v_shop.plan_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_plan');
  end if;
  update public.shops set plan_id = null, plan_expires_at = null, ai_state = 'off' where id = p_shop;
  insert into public.plan_grants (shop_id, plan_id, kind, ends_at, note, created_by)
  values (p_shop, v_shop.plan_id, 'ended', now(), p_note, p_by);
  return jsonb_build_object('ok', true);
end;
$$;

-- Adds (or, for the operator, takes back) extra message credits. The balance never goes below zero.
-- kind: extra_pack (a payment) or adjustment (the operator).
create function public.billing_add_credits(
  p_shop    uuid,
  p_delta   integer,
  p_kind    text,
  p_payment uuid default null,
  p_note    text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_shop    public.shops;
  v_balance integer;
begin
  if p_delta is null or p_delta = 0 or abs(p_delta) > 1000000 then
    return jsonb_build_object('ok', false, 'error', 'bad_amount');
  end if;
  if p_kind not in ('extra_pack', 'adjustment') then
    return jsonb_build_object('ok', false, 'error', 'bad_kind');
  end if;

  select * into v_shop from public.shops where id = p_shop for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_shop');
  end if;

  select coalesce((select sum(c.delta) from public.credits c where c.shop_id = p_shop), 0)
         - coalesce((select sum(u.credit_replies) from public.usage u where u.shop_id = p_shop), 0)
    into v_balance;

  if v_balance + p_delta < 0 then
    return jsonb_build_object('ok', false, 'error', 'below_zero', 'balance', v_balance);
  end if;

  insert into public.credits (shop_id, kind, delta, note, payment_id)
  values (p_shop, p_kind, p_delta, p_note, p_payment);

  if p_delta > 0 and v_shop.plan_id is not null and v_shop.ai_state = 'limit_reached' then
    update public.shops set ai_state = 'active' where id = p_shop;
  end if;

  return jsonb_build_object('ok', true, 'balance', v_balance + p_delta);
end;
$$;

-- Approves a pending payment and applies it, in one step. Safe to call twice: the second call changes nothing.
-- p_via: admin (the operator) or sms (the forwarded bKash message matched).
create function public.billing_approve_payment(p_payment uuid, p_by uuid default null, p_via text default 'admin')
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_pay    public.payments;
  v_result jsonb;
begin
  if p_via not in ('admin', 'sms') then
    return jsonb_build_object('ok', false, 'error', 'bad_via');
  end if;
  select * into v_pay from public.payments where id = p_payment for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_payment');
  end if;
  if v_pay.status = 'approved' then
    return jsonb_build_object('ok', true, 'already', true, 'kind', v_pay.kind);
  end if;
  if v_pay.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'not_pending');
  end if;
  if v_pay.shop_id is null then
    return jsonb_build_object('ok', false, 'error', 'shop_gone');
  end if;

  if v_pay.kind = 'plan' then
    v_result := public.billing_grant_plan(
      v_pay.shop_id, v_pay.product_id, coalesce(v_pay.period_days, 30), 'purchase', v_pay.id,
      'bKash ' || v_pay.trx_id, p_by);
  else
    v_result := public.billing_add_credits(
      v_pay.shop_id, coalesce(v_pay.quantity, 0), 'extra_pack', v_pay.id, 'bKash ' || v_pay.trx_id);
  end if;

  if not coalesce((v_result ->> 'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', coalesce(v_result ->> 'error', 'apply_failed'));
  end if;

  update public.payments
     set status = 'approved', verified_by = p_via, decided_at = now(), decided_by = p_by,
         note = case when p_via = 'sms' then null else note end
   where id = v_pay.id;

  return jsonb_build_object('ok', true, 'already', false, 'kind', v_pay.kind, 'result', v_result);
end;
$$;

-- Rejects a pending payment, with a reason the owner will see in the email.
create function public.billing_reject_payment(p_payment uuid, p_by uuid default null, p_note text default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_pay public.payments;
begin
  select * into v_pay from public.payments where id = p_payment for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_payment');
  end if;
  if v_pay.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'not_pending');
  end if;
  update public.payments
     set status = 'rejected', decided_at = now(), decided_by = p_by, note = left(p_note, 500)
   where id = p_payment;
  return jsonb_build_object('ok', true);
end;
$$;

-- Tries the automatic match of one pending payment against the money that arrived.
-- Returns approved, or why not: not_pending, no_receipt, receipt_used, too_old, amount_low, sender_differs,
-- matched_waiting (everything matches but auto_approve is off), apply_failed.
-- A payment that did not match, or matched and waits, keeps a hint in its note, for the operator.
create function public.billing_try_match(p_payment uuid)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_pay    public.payments;
  v_rec    public.bkash_received;
  v_set    public.billing_settings;
  v_result jsonb;
begin
  select * into v_pay from public.payments where id = p_payment and status = 'pending' for update;
  if not found then
    return 'not_pending';
  end if;
  select * into v_rec from public.bkash_received where trx_id = v_pay.trx_id for update;
  if not found then
    return 'no_receipt';
  end if;
  if v_rec.claimed_payment_id is not null and v_rec.claimed_payment_id <> v_pay.id then
    return 'receipt_used';
  end if;
  select * into v_set from public.billing_settings where id = 1;

  if v_rec.received_at < now() - make_interval(days => v_set.receipt_max_age_days) then
    update public.payments set note = 'The bKash message for this TrxID is older than ' || v_set.receipt_max_age_days || ' days.' where id = v_pay.id;
    return 'too_old';
  end if;
  if v_rec.amount_bdt < v_pay.amount_bdt then
    update public.payments set note = 'The bKash message says Tk ' || v_rec.amount_bdt || ', the price is Tk ' || v_pay.amount_bdt || '.' where id = v_pay.id;
    return 'amount_low';
  end if;
  if v_rec.sender_phone is not null and v_rec.sender_phone <> v_pay.sender_phone then
    update public.payments set note = 'The bKash message is from another number than the one typed.' where id = v_pay.id;
    return 'sender_differs';
  end if;

  if not v_set.auto_approve then
    update public.payments
       set note = 'The bKash message matches (Tk ' || v_rec.amount_bdt || ', TrxID ' || v_rec.trx_id || '). Safe to approve.'
     where id = v_pay.id;
    return 'matched_waiting';
  end if;

  update public.bkash_received set claimed_payment_id = v_pay.id where trx_id = v_rec.trx_id;
  v_result := public.billing_approve_payment(v_pay.id, null, 'sms');
  if not coalesce((v_result ->> 'ok')::boolean, false) then
    update public.bkash_received set claimed_payment_id = null where trx_id = v_rec.trx_id;
    update public.payments set note = 'Matched, but it could not be applied: ' || coalesce(v_result ->> 'error', 'unknown') where id = v_pay.id;
    return 'apply_failed';
  end if;
  return 'approved';
end;
$$;

-- An owner submits a payment. The price comes from the plans or message_packs table, never from the caller.
-- Returns {ok: true, payment_id, status, note} or {ok: false, error: code}.
create function public.billing_submit_payment(
  p_shop    uuid,
  p_kind    text,
  p_product text,
  p_trx     text,
  p_sender  text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_set     public.billing_settings;
  v_shop    public.shops;
  v_trx     text := upper(btrim(coalesce(p_trx, '')));
  v_name    text;
  v_amount  integer;
  v_qty     integer;
  v_days    integer;
  v_today   integer;
  v_pending integer;
  v_id      uuid;
  v_status  text;
  v_note    text;
begin
  select * into v_set from public.billing_settings where id = 1;
  if not found or not v_set.enabled then
    return jsonb_build_object('ok', false, 'error', 'disabled');
  end if;
  if v_trx !~ '^[A-Z0-9]{8,12}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_trx');
  end if;
  if coalesce(p_sender, '') !~ '^\+8801[3-9][0-9]{8}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_sender');
  end if;

  select * into v_shop from public.shops where id = p_shop for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'no_shop');
  end if;

  select count(*) filter (where (created_at at time zone 'Asia/Dhaka')::date = (now() at time zone 'Asia/Dhaka')::date),
         count(*) filter (where status = 'pending')
    into v_today, v_pending
    from public.payments where shop_id = p_shop;
  if v_today >= v_set.submits_per_day then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  if v_pending >= v_set.max_pending then
    return jsonb_build_object('ok', false, 'error', 'too_many_pending');
  end if;

  if p_kind = 'plan' then
    select name, price_bdt into v_name, v_amount from public.plans where id = p_product and is_active;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'unknown_product');
    end if;
    v_days := v_set.period_days;
  elsif p_kind = 'message_pack' then
    select name, price_bdt, replies into v_name, v_amount, v_qty from public.message_packs where id = p_product and is_active;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'unknown_product');
    end if;
    -- Extra messages top up a plan: without a plan the AI does not run, so the pack would sit unused.
    if v_shop.plan_id is null then
      return jsonb_build_object('ok', false, 'error', 'plan_needed');
    end if;
  else
    return jsonb_build_object('ok', false, 'error', 'unknown_product');
  end if;

  if exists (select 1 from public.payments where trx_id = v_trx and status <> 'rejected') then
    return jsonb_build_object('ok', false, 'error', 'trx_used');
  end if;

  begin
    insert into public.payments (shop_id, shop_name, kind, product_id, product_name, amount_bdt, period_days, quantity, trx_id, sender_phone)
    values (p_shop, v_shop.name, p_kind, p_product, v_name, v_amount, v_days, v_qty, v_trx, p_sender)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'trx_used');
  end;

  perform public.billing_try_match(v_id);
  select status, note into v_status, v_note from public.payments where id = v_id;
  return jsonb_build_object('ok', true, 'payment_id', v_id, 'status', v_status, 'note', v_note);
end;
$$;

-- A forwarded bKash SMS arrives (parsed by the payment-webhook function). Stores it once; if a pending
-- payment waits for this TrxID, tries the match.
create function public.billing_receive_sms(p_trx text, p_amount numeric, p_sender text, p_at timestamptz default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_trx      text := upper(btrim(coalesce(p_trx, '')));
  v_inserted integer;
  v_pay      uuid;
  v_match    text;
begin
  if v_trx !~ '^[A-Z0-9]{8,12}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_trx');
  end if;
  if p_amount is null or p_amount <= 0 then
    return jsonb_build_object('ok', false, 'error', 'bad_amount');
  end if;
  if p_sender is not null and p_sender !~ '^\+8801[3-9][0-9]{8}$' then
    p_sender := null;
  end if;

  insert into public.bkash_received (trx_id, amount_bdt, sender_phone, received_at)
  values (v_trx, p_amount, p_sender, least(coalesce(p_at, now()), now()))
  on conflict (trx_id) do nothing;
  get diagnostics v_inserted = row_count;

  select id into v_pay from public.payments where trx_id = v_trx and status = 'pending';
  if found then
    v_match := public.billing_try_match(v_pay);
  end if;

  return jsonb_build_object('ok', true, 'duplicate', v_inserted = 0, 'matched', coalesce(v_match = 'approved', false),
                            'payment_id', v_pay, 'result', v_match);
end;
$$;

-- Ends the plan of every shop whose end date plus grace period has passed. Run every few minutes by pg_cron.
create function public.billing_expire_plans()
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_grace integer;
  r       record;
  n       integer := 0;
begin
  select grace_days into v_grace from public.billing_settings where id = 1;
  v_grace := coalesce(v_grace, 0);
  for r in
    select id, plan_id, plan_expires_at from public.shops
     where plan_id is not null and plan_expires_at is not null
       and plan_expires_at + make_interval(days => v_grace) < now()
       for update skip locked
  loop
    update public.shops set plan_id = null, plan_expires_at = null, ai_state = 'off' where id = r.id;
    insert into public.plan_grants (shop_id, plan_id, kind, ends_at, note)
    values (r.id, r.plan_id, 'expired', r.plan_expires_at, 'The plan ran out');
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Reminder emails that are due and were not sent yet: a plan ending soon, a plan that just ended.
create function public.billing_due_notices()
returns table (shop_id uuid, owner_id uuid, shop_name text, kind text, period_end timestamptz, stops_at timestamptz, plan_name text)
language sql
stable
security invoker
set search_path = public
as $$
  select s.id, s.owner_id, s.name, 'expiring'::text, s.plan_expires_at,
         s.plan_expires_at + make_interval(days => b.grace_days), p.name
    from public.shops s
    join public.plans p on p.id = s.plan_id
    cross join public.billing_settings b
   where b.id = 1 and b.remind_days > 0
     and s.plan_expires_at is not null
     and s.plan_expires_at <= now() + make_interval(days => b.remind_days)
     and not exists (select 1 from public.billing_notices n
                      where n.shop_id = s.id and n.kind = 'expiring' and n.period_end = s.plan_expires_at)
  union all
  select s.id, s.owner_id, s.name, 'expired'::text, g.ends_at, g.ends_at, coalesce(p.name, g.plan_id)
    from public.plan_grants g
    join public.shops s on s.id = g.shop_id
    left join public.plans p on p.id = g.plan_id
   where g.kind = 'expired' and g.ends_at is not null
     and g.created_at > now() - interval '3 days'
     and not exists (select 1 from public.billing_notices n
                      where n.shop_id = s.id and n.kind = 'expired' and n.period_end = g.ends_at)
$$;

-- Marks a reminder as sent. Returns true only for the first caller, so an email goes out once.
create function public.billing_claim_notice(p_shop uuid, p_kind text, p_period_end timestamptz)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_rows integer;
begin
  insert into public.billing_notices (shop_id, kind, period_end) values (p_shop, p_kind, p_period_end)
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

-- The Admin screen's shop search. Reads the owner's email from auth.users, which is why it runs as the
-- function owner (security definer) and why only the service role may call it.
create function public.admin_find_shops(p_query text default null, p_limit integer default 30)
returns table (shop_id uuid, shop_name text, owner_email text, plan_id text, plan_expires_at timestamptz, ai_state text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.name, u.email::text, s.plan_id, s.plan_expires_at, s.ai_state, s.created_at
    from public.shops s
    join auth.users u on u.id = s.owner_id
   where coalesce(btrim(p_query), '') = ''
      or position(lower(btrim(p_query)) in lower(s.name)) > 0
      or position(lower(btrim(p_query)) in lower(coalesce(u.email, ''))) > 0
   order by s.created_at desc
   limit least(greatest(coalesce(p_limit, 30), 1), 100)
$$;

-- The Admin screen's fraud report list and count. Everything about the fraud network goes through functions,
-- never through a direct read of a fraud_* table. The phone hash is not returned.
create function public.admin_list_appeals(p_status text default 'open', p_limit integer default 50)
returns table (id uuid, created_at timestamptz, source text, verified boolean, status text, message text, contact text)
language sql
stable
security invoker
set search_path = public
as $$
  select a.id, a.created_at, a.source, a.verified, a.status, a.message, a.contact
    from public.fraud_appeals a
   where p_status = 'all' or a.status = p_status
   order by a.created_at asc
   limit least(greatest(coalesce(p_limit, 50), 1), 100)
$$;

create function public.admin_open_appeal_count()
returns integer
language sql
stable
security invoker
set search_path = public
as $$
  select count(*)::integer from public.fraud_appeals where status = 'open'
$$;

-- Publishes a new version of the Ads Manager knowledge pack: copies the active version's sections, replaces the
-- sections that are given, makes the new version the only active one. Returns the new version number.
create function public.admin_publish_knowledge_pack(p_sections jsonb, p_source_note text default '')
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_old     public.ad_knowledge_pack;
  v_version integer;
begin
  if p_sections is null or jsonb_typeof(p_sections) <> 'object' then
    raise exception 'sections must be an object';
  end if;
  select * into v_old from public.ad_knowledge_pack where active;
  select coalesce(max(version), 0) + 1 into v_version from public.ad_knowledge_pack;
  update public.ad_knowledge_pack set active = false where active;
  insert into public.ad_knowledge_pack (version, as_of, active, sections, source_note)
  values (v_version, (now() at time zone 'Asia/Dhaka')::date, true,
          coalesce(v_old.sections, '{}'::jsonb) || p_sections, left(coalesce(p_source_note, ''), 1000));
  return v_version;
end;
$$;

revoke execute on function public.billing_grant_plan(uuid, text, integer, text, uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public.billing_end_plan(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.billing_add_credits(uuid, integer, text, uuid, text) from public, anon, authenticated;
revoke execute on function public.billing_approve_payment(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.billing_reject_payment(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.billing_try_match(uuid) from public, anon, authenticated;
revoke execute on function public.billing_submit_payment(uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.billing_receive_sms(text, numeric, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.billing_expire_plans() from public, anon, authenticated;
revoke execute on function public.billing_due_notices() from public, anon, authenticated;
revoke execute on function public.billing_claim_notice(uuid, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.admin_find_shops(text, integer) from public, anon, authenticated;
revoke execute on function public.admin_publish_knowledge_pack(jsonb, text) from public, anon, authenticated;
revoke execute on function public.admin_list_appeals(text, integer) from public, anon, authenticated;
revoke execute on function public.admin_open_appeal_count() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Plans end on time: a pure SQL job every 10 minutes, no URL or key needed. It is only registered when
-- pg_cron is already switched on (Database, Extensions); otherwise run supabase/optional/billing_cron.sql
-- after enabling it. Without this job a plan never runs out.
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('billing-expire-plans', '*/10 * * * *', 'select public.billing_expire_plans();');
  else
    raise notice 'pg_cron is not enabled: run supabase/optional/billing_cron.sql after enabling it, or plans will never run out.';
  end if;
exception when others then
  raise notice 'Could not schedule billing-expire-plans (%): run supabase/optional/billing_cron.sql by hand.', sqlerrm;
end;
$$;
