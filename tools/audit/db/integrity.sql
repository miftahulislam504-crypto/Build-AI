-- S2 (strengthening plan, Release 2): order status flow, stock that returns once, a parcel that is out
-- (R-18), and the credit ledger (R-15). Runs after fixes.sql. Uses its own item and orders.
\set ON_ERROR_STOP on
reset role;

-- ---------------------------------------------------------------------------
-- The status flow is exactly the documented one: 15 moves, everything else refused.
-- ---------------------------------------------------------------------------
create temp table expected_moves (f text, g text);
insert into expected_moves values
  ('needs_review','pending'), ('needs_review','cancelled'),
  ('pending','confirmed'), ('pending','cancelled'),
  ('confirmed','booked'), ('confirmed','in_transit'), ('confirmed','delivered'), ('confirmed','cancelled'),
  ('booked','in_transit'), ('booked','delivered'), ('booked','cancelled'), ('booked','returned'),
  ('in_transit','delivered'), ('in_transit','cancelled'), ('in_transit','returned'),
  ('delivered','returned');
create temp table all_moves as
  select f, g, public.order_transition_allowed(f, g) as allowed
    from unnest(array['needs_review','pending','confirmed','booked','in_transit','delivered','cancelled','returned']) f,
         unnest(array['needs_review','pending','confirmed','booked','in_transit','delivered','cancelled','returned']) g;
select t.ok('S2 flow: 64 pairs were checked', (select count(*) = 64 from all_moves));
select t.ok('S2 flow: every documented move is allowed',
  (select count(*) = 0 from expected_moves e where not (select allowed from all_moves a where a.f = e.f and a.g = e.g)));
select t.ok('S2 flow: no other move is allowed (cancelled and returned are final, nothing goes backwards)',
  (select count(*) = 0 from all_moves a where a.allowed and not exists (select 1 from expected_moves e where e.f = a.f and e.g = a.g)));
select t.ok('S2 flow: an unknown status is refused', not public.order_transition_allowed('pending', 'shipped')
  and not public.order_transition_allowed('shipped', 'delivered'));

-- ---------------------------------------------------------------------------
-- Stock and a parcel that is out. Item with 10 in stock; orders of 2, 3, 1 and 1.
-- ---------------------------------------------------------------------------
insert into public.items (id, shop_id, name, price, stock) values
  ('aaaaaaaa-0000-0000-0000-0000000000a5', 'aaaaaaaa-0000-0000-0000-00000000000a', 'Stock test', 500, 10);
insert into public.orders (id, shop_id, source, status, lines, subtotal, total) values
  ('aaaaaaaa-0000-0000-0000-0000000005e1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual', 'pending',
   '[{"item_id":"aaaaaaaa-0000-0000-0000-0000000000a5","quantity":2,"unit_price":500}]', 1000, 1000),
  ('aaaaaaaa-0000-0000-0000-0000000005e2', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual', 'pending',
   '[{"item_id":"aaaaaaaa-0000-0000-0000-0000000000a5","quantity":3,"unit_price":500}]', 1500, 1500),
  ('aaaaaaaa-0000-0000-0000-0000000005e3', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual', 'pending',
   '[{"item_id":"aaaaaaaa-0000-0000-0000-0000000000a5","quantity":1,"unit_price":500}]', 500, 500),
  ('aaaaaaaa-0000-0000-0000-0000000005e4', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual', 'pending',
   '[{"item_id":"aaaaaaaa-0000-0000-0000-0000000000a5","quantity":1,"unit_price":500}]', 500, 500);

set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';

-- A confirmed order that is cancelled before it ships: the stock goes back at once, and only once.
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e3', 'confirmed');
select t.ok('S2 stock: confirm takes 1', (select stock = 9 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5'));
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e3', 'cancelled');
select t.ok('S2 stock: cancel before shipping gives it back at once', (select stock = 10 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5'));
select t.raises('S2 stock: a cancelled order cannot be returned', $q$select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e3', 'returned')$q$);
select t.ok('S2 stock: and nothing moved a second time', (select stock = 10 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5'));

-- R-18: order 1 (2 pieces) is in transit and the owner presses cancel.
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e1', 'confirmed');
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e1', 'in_transit');
select t.ok('S2 R-18: the parcel is out and 2 pieces are taken', (select stock = 8 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5'));
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e1', 'cancelled', 'customer called');
select t.ok('S2 R-18: cancel while in transit leaves the order in transit',
  (select status = 'in_transit' and cancel_requested_at is not null from public.orders where id = 'aaaaaaaa-0000-0000-0000-0000000005e1'));
select t.ok('S2 R-18: and the stock is not given back yet', (select stock = 8 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5'));
select t.ok('S2 R-18: the request is in the order history, with the owner as actor',
  (select count(*) = 1 from public.order_events where order_id = 'aaaaaaaa-0000-0000-0000-0000000005e1' and note like 'Cancel requested%customer called' and actor = 'owner'));
select t.raises('S2 R-18: pressing cancel again is refused', $q$select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e1', 'cancelled')$q$);
select t.ok('S2 R-18: still 8 after the second press', (select stock = 8 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5'));
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e1', 'returned', 'parcel is back');
select t.ok('S2 R-18: the parcel came back: order returned, stock back once',
  (select stock = 10 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5')
  and (select status = 'returned' and stock_moves is null from public.orders where id = 'aaaaaaaa-0000-0000-0000-0000000005e1'));
select t.raises('S2 R-18: marking it returned twice is refused', $q$select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e1', 'returned')$q$);
select t.ok('S2 R-18: and the stock is still 10', (select stock = 10 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5'));

-- Order 2 (3 pieces): a cancel request, and then the parcel is delivered anyway. The request is cleared, the stock stays out.
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e2', 'confirmed');
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e2', 'in_transit');
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e2', 'cancelled');
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e2', 'delivered');
select t.ok('S2 R-18: delivered after a cancel request: request cleared, stock stays out',
  (select status = 'delivered' and cancel_requested_at is null from public.orders where id = 'aaaaaaaa-0000-0000-0000-0000000005e2')
  and (select stock = 7 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5'));
reset role;

-- The courier path: the courier says "cancelled" three times, then "returned" three times (they repeat themselves).
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e4', 'confirmed');
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000005e4', 'in_transit');
reset role;
create temp table courier_answers (step text, answer text);
grant all on courier_answers to service_role;
set role service_role;
insert into courier_answers select 'cancel-' || n, public.courier_apply_status('aaaaaaaa-0000-0000-0000-0000000005e4', 'cancelled', 'Courier: Cancelled') from generate_series(1, 3) n;
select t.ok('S2 R-18 courier: the first "cancelled" is held (not moved), the repeats are skipped',
  (select answer = 'held' from courier_answers where step = 'cancel-1')
  and (select count(*) = 2 from courier_answers where step like 'cancel-%' and answer = 'skipped'));
reset role;
select t.ok('S2 R-18 courier: the order is still in transit and its stock (1 piece) is still out',
  (select status = 'in_transit' and cancel_requested_at is not null from public.orders where id = 'aaaaaaaa-0000-0000-0000-0000000005e4')
  and (select stock = 6 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5'));
select t.ok('S2 R-18 courier: one history line for three messages',
  (select count(*) = 1 from public.order_events where order_id = 'aaaaaaaa-0000-0000-0000-0000000005e4' and note like 'Cancel requested%'));

-- ops_health: a request that waited too long is reported, without any customer data.
update public.orders set cancel_requested_at = now() - interval '15 days' where id = 'aaaaaaaa-0000-0000-0000-0000000005e4';
set role service_role;
select t.ok('S2 R-18 ops_health reports a cancel request that waited 14 days',
  exists (select 1 from jsonb_array_elements(public.ops_health() -> 'problems') p where p ->> 'code' = 'cancel_waiting_parcel'));
insert into courier_answers select 'return-' || n, public.courier_apply_status('aaaaaaaa-0000-0000-0000-0000000005e4', 'returned', 'Courier: Returned to you') from generate_series(1, 3) n;
select t.ok('S2 R-18 courier: "returned" moves the order once and the repeats are skipped',
  (select answer = 'moved' from courier_answers where step = 'return-1')
  and (select count(*) = 2 from courier_answers where step like 'return-%' and answer = 'skipped'));
reset role;
select t.ok('S2 R-18 courier: the stock is back once (6 + 1 = 7; the 3 delivered pieces stay out)',
  (select stock = 7 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a5'));
set role service_role;
select t.ok('S2 R-18 ops_health no longer reports it',
  not exists (select 1 from jsonb_array_elements(public.ops_health() -> 'problems') p where p ->> 'code' = 'cancel_waiting_parcel'));
reset role;

-- ---------------------------------------------------------------------------
-- R-15: the credit ledger. Shop B gets 3 pack credits and a daily limit of 1.
-- ---------------------------------------------------------------------------
-- Shop B already has credits and usage from the payment tests: start this part from a clean slate.
delete from public.credit_events where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
delete from public.usage where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
delete from public.credits where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
create temp table reply_sources (n int, source text);
grant all on reply_sources to service_role;
set role service_role;
select public.billing_add_credits('bbbbbbbb-0000-0000-0000-00000000000b', 3, 'adjustment', null, 'S2 test');
insert into reply_sources select n, public.ai_consume_reply('bbbbbbbb-0000-0000-0000-00000000000b', current_date, 1) ->> 'source' from generate_series(1, 5) n;
select t.ok('S2 R-15: first reply from the plan, three from the pack, the fifth is denied',
  (select string_agg(source, ',' order by n) = 'plan,credit,credit,credit,denied' from reply_sources));
select t.ok('S2 R-15: three ledger rows, one for every pack reply, and none for the denied one',
  (select count(*) = 3 and sum(delta) = -3 from public.credit_events where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b' and kind = 'consume'));
select t.ok('S2 R-15: the balance from the ledger is 0 and the books add up',
  public.credit_balance('bbbbbbbb-0000-0000-0000-00000000000b') = 0
  and not exists (select 1 from public.credit_ledger_mismatches() m where m.shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b'));
select t.ok('S2 R-15: the ledger agrees with what ai_remaining says (nothing left)',
  public.ai_remaining('bbbbbbbb-0000-0000-0000-00000000000b', current_date, 1) = 0);
reset role;

-- A counter that was changed without a ledger row is found.
update public.usage set credit_replies = credit_replies + 1 where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b' and day = current_date;
set role service_role;
select t.ok('S2 R-15: a counter that moved without a ledger row is reported as a mismatch',
  exists (select 1 from public.credit_ledger_mismatches() m where m.shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b' and m.ledger_used = 3 and m.counter_used = 4));
select t.ok('S2 R-15: ops_health says so, as critical',
  exists (select 1 from jsonb_array_elements(public.ops_health() -> 'problems') p where p ->> 'code' = 'credit_ledger_mismatch' and p ->> 'severity' = 'critical'));
reset role;
update public.usage set credit_replies = credit_replies - 1 where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b' and day = current_date;

-- Who can see or write the ledger.
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000001';
select t.ok('S2 R-15: the owner reads their own ledger', (select count(*) = 3 from public.credit_events));
select t.raises('S2 R-15: the owner cannot write the ledger', $q$insert into public.credit_events (shop_id, kind, delta) values ('bbbbbbbb-0000-0000-0000-00000000000b', 'consume', -1)$q$);
select t.raises('S2 R-15: the owner cannot ask for the balance function', $q$select public.credit_balance('bbbbbbbb-0000-0000-0000-00000000000b')$q$);
select t.raises('S2 R-15: the owner cannot run the mismatch check', $q$select * from public.credit_ledger_mismatches()$q$);
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select t.nothing('S2 R-15: another shop sees none of it', $q$select * from public.credit_events where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b'$q$);
reset role;

-- Leave shop B as it was for the tests that follow.
delete from public.credit_events where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
delete from public.usage where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
delete from public.credits where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
