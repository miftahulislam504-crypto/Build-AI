-- Reliability fixes from the Phase 0 audit (docs/system-audit/RISK_REGISTER.md).
--   R-05  a retried AI turn must not save the customer's message twice, nor the same order twice
--   R-06  a manual order sent twice (a lost answer, a second press) must make one order
--   R-04  replies that Meta did not take are found again by the sweep
-- Nothing here changes existing rows. New columns are empty for old rows.

-- ---------------------------------------------------------------------------
-- Messages: one customer message per batch of waiting events, and a list of replies waiting to be sent
-- ---------------------------------------------------------------------------

alter table public.messages add column if not exists external_key text;

-- The same key in the same chat is the same message. Rows without a key (older rows, owner and AI replies)
-- are never equal, because NULLs are distinct in a unique index.
create unique index if not exists messages_external_key_idx
  on public.messages (conversation_id, external_key);

-- Assistant replies carry meta.delivery: absent = sent, 'pending' = waiting for another send attempt,
-- 'failed' = not delivered. Only the few pending rows are in this index.
create index if not exists messages_pending_delivery_idx
  on public.messages (created_at)
  where (meta ->> 'delivery') = 'pending';

-- ---------------------------------------------------------------------------
-- Orders: an idempotency key per request
-- ---------------------------------------------------------------------------

alter table public.orders add column if not exists idempotency_key text;

create unique index if not exists orders_idempotency_key_idx
  on public.orders (shop_id, idempotency_key);

-- The app sends one key for one press of "Create order" and sends the same key again when it has to retry.
-- A second call with the same key returns the first order and changes nothing (no second order, no second
-- stock movement). The work itself is still done by the original create_manual_order.
create function public.create_manual_order(
  p_shop_id         uuid,
  p_customer        jsonb,
  p_lines           jsonb,
  p_idempotency_key text,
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
  v_key   text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_order public.orders;
begin
  if not public.owns_shop(p_shop_id) then
    raise exception 'Shop not found.';
  end if;
  if v_key is null or char_length(v_key) > 100 then
    raise exception 'The request key is missing or too long.' using hint = 'invalid';
  end if;

  -- Two requests with the same key at the same moment wait for each other, so the second one sees the first order.
  perform pg_advisory_xact_lock(hashtextextended(p_shop_id::text || ':' || v_key, 0));

  select * into v_order from public.orders where shop_id = p_shop_id and idempotency_key = v_key;
  if found then
    return v_order;
  end if;

  v_order := public.create_manual_order(
    p_shop_id, p_customer, p_lines, p_delivery_charge, p_discount, p_note, p_extra, p_status, p_allow_short
  );
  update public.orders set idempotency_key = v_key where id = v_order.id returning * into v_order;
  return v_order;
end;
$$;

-- The app uses the new function. The old one stays for the new one to call, but no signed-in user calls it directly.
revoke execute on function public.create_manual_order(uuid, jsonb, jsonb, numeric, numeric, text, jsonb, text, boolean)
  from public, anon, authenticated;
revoke execute on function public.create_manual_order(uuid, jsonb, jsonb, text, numeric, numeric, text, jsonb, text, boolean)
  from public, anon;
grant execute on function public.create_manual_order(uuid, jsonb, jsonb, text, numeric, numeric, text, jsonb, text, boolean)
  to authenticated;
