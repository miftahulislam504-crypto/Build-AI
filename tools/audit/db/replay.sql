-- The same action or event arriving more than once. Runs after isolation.sql.
\set ON_ERROR_STOP on
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';

select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000000e1', 'confirmed');
select t.raises('confirm twice is refused', $q$select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000000e1', 'confirmed')$q$);
select t.ok('stock taken once', (select stock = 3 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a1'));
select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000000e1', 'cancelled');
select t.raises('cancel twice is refused', $q$select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000000e1', 'cancelled')$q$);
select t.ok('stock returned once', (select stock = 5 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a1'));

-- R-06: the same manual order sent twice (a lost response, then a second press, or a second device) makes one
-- order and moves stock once. Another key is another order.
select public.create_manual_order('aaaaaaaa-0000-0000-0000-00000000000a', '{"name":"Karim","phone":"01811111111"}',
  '[{"item_id":"aaaaaaaa-0000-0000-0000-0000000000a1","quantity":1,"unit_price":1450}]', 'key-karim-1');
select public.create_manual_order('aaaaaaaa-0000-0000-0000-00000000000a', '{"name":"Karim","phone":"01811111111"}',
  '[{"item_id":"aaaaaaaa-0000-0000-0000-0000000000a1","quantity":1,"unit_price":1450}]', 'key-karim-1');
select t.ok('R-06 repeated manual order creates one order',
  (select count(*) = 1 from public.orders where customer_name = 'Karim'));
select t.ok('R-06 the repeated manual order moved stock once',
  (select stock = 4 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a1'));
select public.create_manual_order('aaaaaaaa-0000-0000-0000-00000000000a', '{"name":"Karim","phone":"01811111111"}',
  '[{"item_id":"aaaaaaaa-0000-0000-0000-0000000000a1","quantity":1,"unit_price":1450}]', 'key-karim-2');
select t.ok('R-06 another key makes another order', (select count(*) = 2 from public.orders where customer_name = 'Karim'));
select t.raises('R-06 a missing key is refused',
  $q$select public.create_manual_order('aaaaaaaa-0000-0000-0000-00000000000a', '{"name":"Karim"}', '[{"item_id":"aaaaaaaa-0000-0000-0000-0000000000a1","quantity":1,"unit_price":1450}]', '')$q$);
select t.raises('R-06 the old function without a key is not callable from the app',
  $q$select public.create_manual_order('aaaaaaaa-0000-0000-0000-00000000000a', '{"name":"Zed"}', '[{"item_id":"aaaaaaaa-0000-0000-0000-0000000000a1","quantity":1,"unit_price":1450}]')$q$);
reset role;

-- bKash: one payment, the SMS forwarded five times, approval pressed again.
update public.billing_settings set enabled = true, auto_approve = true where id = 1;
set role service_role;
select public.billing_submit_payment('bbbbbbbb-0000-0000-0000-00000000000b', 'plan', 'growth', 'ABCD123456', '+8801712345678');
select public.billing_receive_sms('ABCD123456', 1199, '+8801712345678') from generate_series(1, 5);
select public.billing_approve_payment(id) from public.payments where trx_id = 'ABCD123456';
select public.billing_submit_payment('bbbbbbbb-0000-0000-0000-00000000000b', 'plan', 'growth', 'ABCD123456', '+8801712345678');
reset role;
select t.ok('one plan grant for one payment', (select count(*) = 1 from public.plan_grants where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b'));
select t.ok('one payment row per TrxID', (select count(*) = 1 from public.payments where trx_id = 'ABCD123456'));
select t.ok('plan is 30 days, not 60', (select plan_expires_at < now() + interval '31 days' from public.shops where id = 'bbbbbbbb-0000-0000-0000-00000000000b'));

-- A message pack applied twice.
set role service_role;
select public.billing_submit_payment('bbbbbbbb-0000-0000-0000-00000000000b', 'message_pack', (select id from public.message_packs order by replies limit 1), 'PACK123456', '+8801712345678');
select public.billing_receive_sms('PACK123456', 100000, '+8801712345678') from generate_series(1, 3);
select public.billing_approve_payment(id) from public.payments where trx_id = 'PACK123456';
reset role;
select t.ok('pack credits added once', (select count(*) = 1 from public.credits where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b'));

-- Courier booking claimed twice.
update public.orders set status = 'confirmed' where id = 'aaaaaaaa-0000-0000-0000-0000000000e1';
set role service_role;
select public.courier_claim('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000e1', 'redx');
select t.raises('second booking while the first runs is refused', $q$select public.courier_claim('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000e1', 'redx')$q$);
select public.courier_attach('aaaaaaaa-0000-0000-0000-0000000000e1', 'redx', 'C-1', 'TRK1', 2900, 500, 'pending', 'Booked');
select t.raises('booking attached twice is refused', $q$select public.courier_attach('aaaaaaaa-0000-0000-0000-0000000000e1', 'redx', 'C-2', 'TRK2', 2900, 500, 'pending', 'Booked')$q$);
reset role;
