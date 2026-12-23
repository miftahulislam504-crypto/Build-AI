-- S4 (strengthening plan, Release 4, workstream E): the courier booking attempts, the check backoff and the Pathao
-- login lease. Runs after reliability.sql. Uses its own orders and account, and shops A and B from setup.sql.
\set ON_ERROR_STOP on
reset role;

insert into public.orders (id, shop_id, source, status, lines, subtotal, total, customer_name, customer_phone, customer_address) values
  ('aaaaaaaa-0000-0000-0000-0000000c0401', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual', 'confirmed', '[]', 2000, 2100, 'Karim', '+8801811223344', 'House 5, Banani'),
  ('aaaaaaaa-0000-0000-0000-0000000c0402', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual', 'confirmed', '[]', 2000, 2100, 'Karim', '+8801811223344', 'House 5, Banani');

-- ---------------------------------------------------------------------------
-- E2: attempts
-- ---------------------------------------------------------------------------

select t.raises('S4 attempt: starting without a claim is refused',
  $q$select public.courier_attempt_start('aaaaaaaa-0000-0000-0000-0000000c0401', 'steadfast', 'BAI-1')$q$);

select public.courier_claim('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0401', 'steadfast');
select public.courier_attempt_start('aaaaaaaa-0000-0000-0000-0000000c0401', 'steadfast', 'BAI-1', 2100, 500) as id \gset a1_

select t.ok('S4 attempt: a started attempt is open and remembers what was sent',
  (select status = 'started' and reference = 'BAI-1' and cod_amount = 2100 and weight_grams = 500
     from public.courier_booking_attempts where id = :'a1_id'));
select t.ok('S4 attempt: right after the claim a booking is "running"',
  (public.courier_attempt_check('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0401')->>'state') = 'running');

-- The function died: five minutes pass without an outcome.
update public.orders set courier_synced_at = now() - interval '6 minutes' where id = 'aaaaaaaa-0000-0000-0000-0000000c0401';
select public.courier_attempt_check('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0401') as r \gset b1_
select t.ok('S4 attempt: after 5 minutes without an outcome the attempt is "unknown" and says what to look for',
  (:'b1_r'::jsonb->>'state') = 'unknown' and (:'b1_r'::jsonb->>'reference') = 'BAI-1' and (:'b1_r'::jsonb->>'provider') = 'steadfast'
  and (:'b1_r'::jsonb->>'cod_amount')::numeric = 2100);
select t.ok('S4 attempt: the stored attempt is now unknown',
  (select status = 'unknown' and finished_at is not null from public.courier_booking_attempts where id = :'a1_id'));
select t.ok('S4 attempt: another shop sees nothing of it',
  (public.courier_attempt_check('bbbbbbbb-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-0000000c0401')->>'state') = 'clear');
select t.ok('S4 attempt: another shop cannot acknowledge it',
  public.courier_attempt_ack('bbbbbbbb-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-0000000c0401') is null);

select public.courier_attempt_ack('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0401') as ack \gset c1_
select t.ok('S4 attempt: the first press is remembered', :'c1_ack' is not null);
select t.ok('S4 attempt: a second press does not move the time of the first (it must age 10 seconds)',
  public.courier_attempt_ack('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0401') = :'c1_ack'::timestamptz);
update public.courier_booking_attempts set ack_at = now() - interval '16 minutes' where id = :'a1_id';
select t.ok('S4 attempt: an acknowledgement older than 15 minutes is replaced by a new one',
  public.courier_attempt_ack('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0401') > now() - interval '1 minute');

select t.ok('S4 attempt: an open attempt can be settled once',
  public.courier_attempt_finish(:'a1_id', 'failed', 'rejected', 400, 'the owner checked: no parcel'));
select t.ok('S4 attempt: a settled attempt cannot be changed again',
  not public.courier_attempt_finish(:'a1_id', 'succeeded'));
select t.ok('S4 attempt: only the kind and the HTTP code are kept',
  (select error_kind = 'rejected' and http_status = 400 and status = 'failed' from public.courier_booking_attempts where id = :'a1_id'));
select t.raises('S4 attempt: "started" is not a final outcome', $q$select public.courier_attempt_finish(gen_random_uuid(), 'started')$q$);
select t.ok('S4 attempt: with nothing open the order is clear',
  (public.courier_attempt_check('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0401')->>'state') = 'clear');

-- A parcel that was saved closes any open attempt as succeeded.
update public.orders set courier_status = null, courier_provider = null, courier_synced_at = null where id = 'aaaaaaaa-0000-0000-0000-0000000c0402';
select public.courier_claim('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0402', 'redx');
select public.courier_attempt_start('aaaaaaaa-0000-0000-0000-0000000c0402', 'redx', 'BAI-2') as id \gset a2_
select public.courier_attach('aaaaaaaa-0000-0000-0000-0000000c0402', 'redx', 'C-42', 'TRK42', 2100, 500, 'pickup-pending', 'Waiting for pickup');
select t.ok('S4 attempt: an order that has its parcel is clear',
  (public.courier_attempt_check('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0402')->>'state') = 'clear');
select t.ok('S4 attempt: and its open attempt is closed as succeeded',
  (select status = 'succeeded' from public.courier_booking_attempts where id = :'a2_id'));

-- The app and anonymous callers cannot reach any of it.
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select t.raises('S4 attempt: the app cannot read attempts', $q$select count(*) from public.courier_booking_attempts having count(*) > 0$q$);
select t.raises('S4 attempt: the app cannot call courier_attempt_check', $q$select public.courier_attempt_check('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0401')$q$);
select t.raises('S4 attempt: the app cannot call courier_attempt_ack', $q$select public.courier_attempt_ack('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000c0401')$q$);
select t.raises('S4 attempt: the app cannot call courier_attempt_start', $q$select public.courier_attempt_start('aaaaaaaa-0000-0000-0000-0000000c0401', 'redx', 'x')$q$);
select t.raises('S4 attempt: the app cannot call courier_due_parcels', $q$select * from public.courier_due_parcels(10, 30, now() - interval '30 days')$q$);
select t.raises('S4 lease: the app cannot take a lease', $q$select public.courier_lease_try('aaaaaaaa-0000-0000-0000-0000000000f1', 'me', 30)$q$);
select t.raises('S4 lease: the app cannot overwrite a login', $q$select public.courier_secret_save_if('aaaaaaaa-0000-0000-0000-0000000000f1', 'x', 'y')$q$);
reset role;
set role anon;
select t.raises('S4 attempt: a signed-out caller cannot read attempts', $q$select count(*) from public.courier_booking_attempts having count(*) > 0$q$);
reset role;

-- ---------------------------------------------------------------------------
-- E3: the wait between two checks of a parcel grows while checks keep failing
-- ---------------------------------------------------------------------------

-- The parcel of order c0402 is booked now. Check it at different ages and failure counts.
create function t.due(p_minutes_ago integer, p_failures integer) returns boolean language plpgsql as $$
begin
  update public.orders
     set courier_synced_at = now() - make_interval(mins => p_minutes_ago), courier_sync_failures = p_failures
   where id = 'aaaaaaaa-0000-0000-0000-0000000c0402';
  return exists (select 1 from public.courier_due_parcels(50, 30, now() - interval '30 days') where id = 'aaaaaaaa-0000-0000-0000-0000000c0402');
end $$;

select t.ok('S4 backoff: no failures, checked 31 minutes ago: due', t.due(31, 0));
select t.ok('S4 backoff: no failures, checked 10 minutes ago: not due', not t.due(10, 0));
select t.ok('S4 backoff: one failure doubles the wait (31 minutes: not due)', not t.due(31, 1));
select t.ok('S4 backoff: one failure, 61 minutes: due', t.due(61, 1));
select t.ok('S4 backoff: three failures, 200 minutes: not due (needs 240)', not t.due(200, 3));
select t.ok('S4 backoff: three failures, 250 minutes: due', t.due(250, 3));
select t.ok('S4 backoff: many failures wait at most 6 hours (300 minutes: not due)', not t.due(300, 10));
select t.ok('S4 backoff: many failures, 361 minutes: due', t.due(361, 10));
update public.orders set courier_synced_at = null where id = 'aaaaaaaa-0000-0000-0000-0000000c0402';
select t.ok('S4 backoff: a parcel never checked is due',
  exists (select 1 from public.courier_due_parcels(50, 30, now() - interval '30 days') where id = 'aaaaaaaa-0000-0000-0000-0000000c0402'));
select t.ok('S4 backoff: a parcel booked longer ago than the limit is not followed',
  not exists (select 1 from public.courier_due_parcels(50, 30, now() + interval '1 day') where id = 'aaaaaaaa-0000-0000-0000-0000000c0402'));

update public.orders set courier_sync_failures = 0 where id = 'aaaaaaaa-0000-0000-0000-0000000c0402';
select t.ok('S4 backoff: a failed check counts (1)', public.courier_sync_failed('aaaaaaaa-0000-0000-0000-0000000c0402') = 1);
select t.ok('S4 backoff: and again (2)', public.courier_sync_failed('aaaaaaaa-0000-0000-0000-0000000c0402') = 2);
select t.ok('S4 backoff: a failed check is noted as a check',
  (select courier_synced_at > now() - interval '1 minute' from public.orders where id = 'aaaaaaaa-0000-0000-0000-0000000c0402'));
select t.ok('S4 backoff: the count stops at 10',
  (select max(public.courier_sync_failed('aaaaaaaa-0000-0000-0000-0000000c0402')) from generate_series(1, 15)) = 10);
select public.courier_record_status('aaaaaaaa-0000-0000-0000-0000000c0402', 'ready-for-delivery', 'At a hub');
select t.ok('S4 backoff: one good answer resets the count',
  (select courier_sync_failures = 0 from public.orders where id = 'aaaaaaaa-0000-0000-0000-0000000c0402'));
select public.courier_sync_failed('aaaaaaaa-0000-0000-0000-0000000c0402');
select public.courier_record_status('aaaaaaaa-0000-0000-0000-0000000c0402', null, null);
select t.ok('S4 backoff: a check with no word at all does not reset the count',
  (select courier_sync_failures = 1 from public.orders where id = 'aaaaaaaa-0000-0000-0000-0000000c0402'));
select t.ok('S4 backoff: an order without a parcel is not counted',
  public.courier_sync_failed('aaaaaaaa-0000-0000-0000-0000000c0401') is null);

-- ---------------------------------------------------------------------------
-- E4: the login lease and the guarded save
-- ---------------------------------------------------------------------------

insert into public.courier_accounts (id, shop_id, provider) values ('aaaaaaaa-0000-0000-0000-0000000000f2', 'aaaaaaaa-0000-0000-0000-00000000000a', 'pathao');
insert into public.courier_secrets (account_id, ciphertext) values ('aaaaaaaa-0000-0000-0000-0000000000f2', 'v1.one');

select t.ok('S4 lease: the first worker gets it', public.courier_lease_try('aaaaaaaa-0000-0000-0000-0000000000f2', 'worker-1', 30));
select t.ok('S4 lease: a second worker does not', not public.courier_lease_try('aaaaaaaa-0000-0000-0000-0000000000f2', 'worker-2', 30));
select t.ok('S4 lease: the first worker can ask again', public.courier_lease_try('aaaaaaaa-0000-0000-0000-0000000000f2', 'worker-1', 30));
select public.courier_lease_release('aaaaaaaa-0000-0000-0000-0000000000f2', 'worker-2');
select t.ok('S4 lease: a worker that does not hold it cannot release it',
  not public.courier_lease_try('aaaaaaaa-0000-0000-0000-0000000000f2', 'worker-2', 30));
select public.courier_lease_release('aaaaaaaa-0000-0000-0000-0000000000f2', 'worker-1');
select t.ok('S4 lease: once released, another worker gets it', public.courier_lease_try('aaaaaaaa-0000-0000-0000-0000000000f2', 'worker-2', 30));
update public.courier_secrets set refresh_until = now() - interval '1 second' where account_id = 'aaaaaaaa-0000-0000-0000-0000000000f2';
select t.ok('S4 lease: a lease whose time ran out (a worker that died) can be taken over',
  public.courier_lease_try('aaaaaaaa-0000-0000-0000-0000000000f2', 'worker-3', 30));
select t.ok('S4 lease: a lease is never longer than two minutes',
  (public.courier_lease_try('aaaaaaaa-0000-0000-0000-0000000000f2', 'worker-3', 100000)
   and (select refresh_until <= now() + interval '121 seconds' from public.courier_secrets where account_id = 'aaaaaaaa-0000-0000-0000-0000000000f2')));
select t.ok('S4 lease: an account that does not exist gives no lease', not public.courier_lease_try('aaaaaaaa-0000-0000-0000-0000000000ff', 'worker-1', 30));

select t.ok('S4 secret: a save with an outdated copy is refused',
  not public.courier_secret_save_if('aaaaaaaa-0000-0000-0000-0000000000f2', 'v1.stale', 'v1.two'));
select t.ok('S4 secret: and changes nothing',
  (select ciphertext = 'v1.one' from public.courier_secrets where account_id = 'aaaaaaaa-0000-0000-0000-0000000000f2'));
select t.ok('S4 secret: a save with the current copy is accepted',
  public.courier_secret_save_if('aaaaaaaa-0000-0000-0000-0000000000f2', 'v1.one', 'v1.two'));
select t.ok('S4 secret: and it is what is stored now',
  (select ciphertext = 'v1.two' from public.courier_secrets where account_id = 'aaaaaaaa-0000-0000-0000-0000000000f2'));
select t.ok('S4 secret: the same save a second time is refused (nothing is overwritten by a late worker)',
  not public.courier_secret_save_if('aaaaaaaa-0000-0000-0000-0000000000f2', 'v1.one', 'v1.three'));

-- Disconnect: the login, its tokens and its lease go with the account.
delete from public.courier_accounts where id = 'aaaaaaaa-0000-0000-0000-0000000000f2';
select t.ok('S4 disconnect: the stored login and the lease are gone with the account',
  not exists (select 1 from public.courier_secrets where account_id = 'aaaaaaaa-0000-0000-0000-0000000000f2'));
select t.ok('S4 disconnect: nobody can take a lease for it any more',
  not public.courier_lease_try('aaaaaaaa-0000-0000-0000-0000000000f2', 'worker-1', 30));

drop function t.due(integer, integer);
