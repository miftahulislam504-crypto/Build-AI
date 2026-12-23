-- Fixes from the Phase 0 risk register: R-13 (rate limit), R-19 (order actor), R-16 (hash version),
-- R-10 / R-11 / R-15 (ops_health). Runs after replay.sql, as the superuser unless a role is set.
\set ON_ERROR_STOP on
reset role;

-- R-13: the counter allows `limit` calls in a window and refuses the next one.
set role service_role;
select public.api_rate_hit('test:key-1', 2, 60);
select public.api_rate_hit('test:key-1', 2, 60);
select t.ok('R-13 the third call in the window is refused',
  (public.api_rate_hit('test:key-1', 2, 60) ->> 'allowed')::boolean = false);
select t.ok('R-13 the refusal says when to try again',
  (public.api_rate_hit('test:key-1', 2, 60) ->> 'retry_after')::int between 1 and 60);
select t.ok('R-13 another key has its own count',
  (public.api_rate_hit('test:key-2', 2, 60) ->> 'allowed')::boolean = true);
reset role;
set role authenticated;
select t.raises('R-13 a signed-in user cannot reset or read the counters', $q$select public.api_rate_hit('x', 1, 60)$q$);
select t.nothing('R-13 the counters are not readable by users', $q$select * from public.api_rate_limits$q$);
reset role;

-- R-19: an order event records who made it.
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
select public.create_manual_order('aaaaaaaa-0000-0000-0000-00000000000a', '{"name":"Actor Test"}',
  '[{"name":"Custom","quantity":1,"unit_price":10}]', 'actor-key');
reset role;
reset request.jwt.claim.sub;
select t.ok('R-19 an owner action is recorded with the owner',
  (select count(*) = 1 from public.order_events ev join public.orders o on o.id = ev.order_id
    where o.customer_name = 'Actor Test' and ev.kind = 'created' and ev.actor = 'owner' and ev.actor_id = 'aaaaaaaa-0000-0000-0000-000000000001'));
insert into public.order_events (order_id, shop_id, kind) values
  ('aaaaaaaa-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'courier');
select t.ok('R-19 a courier event is recorded as the courier',
  (select count(*) = 1 from public.order_events where order_id = 'aaaaaaaa-0000-0000-0000-0000000000e1' and kind = 'courier' and actor = 'courier'));
insert into public.order_events (order_id, shop_id, kind, note) values
  ('aaaaaaaa-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'message', 'by a job');
select t.ok('R-19 a job without a signed-in user is recorded as the system',
  (select count(*) = 1 from public.order_events where note = 'by a job' and actor = 'system' and actor_id is null));
select t.raises('R-19 an unknown actor is refused',
  $q$insert into public.order_events (order_id, shop_id, kind, actor) values ('aaaaaaaa-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'edited', 'robot')$q$);

-- R-16: version 1 is the key that exists today and gives the same hash as the unversioned call.
select t.ok('R-16 the current hash version is 1', public.fraud_hash_version() = 1);
select t.ok('R-16 hashing with version 1 equals the unversioned hash',
  public.fraud_hash('phone:+8801712345678', 1::smallint) = public.fraud_hash('phone:+8801712345678')
  and public.fraud_hash('phone:+8801712345678') is not null);
select t.ok('R-16 a version without a key gives no hash', public.fraud_hash('phone:+8801712345678', 2::smallint) is null);
select t.ok('R-16 new fraud rows start at version 1',
  (select count(*) = 0 from public.fraud_events where hash_version <> 1));

-- R-10 / R-11 / R-15: ops_health lists what is wrong.
set role service_role;
select t.ok('R-10 without pg_cron the health check says so',
  exists (select 1 from jsonb_array_elements(public.ops_health() -> 'problems') p where p ->> 'code' = 'cron_not_installed'));
reset role;
set role authenticated;
select t.raises('R-11 users cannot call ops_health', $q$select public.ops_health()$q$);
reset role;

insert into public.channel_events (channel_id, shop_id, conversation_id, external_id, kind, status, created_at)
  values ('aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000d1',
          'old-waiting', 'text', 'pending', now() - interval '30 minutes');
insert into public.channel_events (channel_id, shop_id, conversation_id, external_id, kind, status, created_at, processed_at, last_error)
  values ('aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000d1',
          'just-failed', 'text', 'failed', now() - interval '5 minutes', now(), 'boom');
insert into public.messages (conversation_id, shop_id, role, text, meta) values
  ('aaaaaaaa-0000-0000-0000-0000000000d1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'assistant', 'x', '{"delivery":"failed"}'),
  ('aaaaaaaa-0000-0000-0000-0000000000d1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'assistant', 'y', '{"delivery":"pending"}');
update public.messages set created_at = now() - interval '2 hours' where text = 'y';
set role service_role;
create temp table health as select public.ops_health() as h;
grant select on health to public;
reset role;
select t.ok('R-11 a message waiting too long is reported', exists (select 1 from health, jsonb_array_elements(h -> 'problems') p where p ->> 'code' = 'queue_backlog'));
select t.ok('R-11 a failed message is reported', exists (select 1 from health, jsonb_array_elements(h -> 'problems') p where p ->> 'code' = 'failed_events'));
select t.ok('R-11 an undelivered reply is reported', exists (select 1 from health, jsonb_array_elements(h -> 'problems') p where p ->> 'code' = 'undelivered_replies'));
select t.ok('R-11 a reply stuck waiting for a retry is reported', exists (select 1 from health, jsonb_array_elements(h -> 'problems') p where p ->> 'code' = 'replies_stuck'));
select t.ok('R-11 the answer holds no message text, phone or name',
  (select h::text !~ '(private|Rahim|01712345678|psid1)' from health));
select t.ok('R-11 the answer says it is not ok', (select (h ->> 'ok')::boolean = false from health));

-- R-15: an approved payment with no grant is reported.
delete from public.plan_grants where shop_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
select t.ok('R-15 an approved plan payment without a plan grant is reported',
  exists (select 1 from jsonb_array_elements(public.ops_health() -> 'problems') p where p ->> 'code' = 'payment_without_plan'));
