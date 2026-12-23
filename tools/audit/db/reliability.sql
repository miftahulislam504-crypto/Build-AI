-- S3 (strengthening plan, Release 3, workstream C3): the waiting-message queue. A message is tried again after a
-- growing wait, a message that used all its tries or waited too long becomes a dead letter once, the app cannot call
-- any of it. Runs after integrity.sql. Uses its own events on the conversation set up in setup.sql.
\set ON_ERROR_STOP on
reset role;

-- Earlier test files may have left events behind; this file looks at the queue as a whole, so it starts clean.
delete from public.channel_events;
-- 1: fresh and waiting. 2: waiting, tried twice, retry time in the future. 3: used all 6 tries, claimed long ago.
-- 4: waiting since two hours. 5: an owner's echo (never a dead letter). 6: being worked on right now, tries used.
insert into public.channel_events (id, channel_id, shop_id, conversation_id, external_id, kind, text, status, attempts, claimed_at, next_attempt_at, created_at) values
  ('aaaaaaaa-0000-0000-0000-0000000e0001', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000d1', 's3-1', 'text', 'fresh', 'pending', 0, null, null, now() - interval '1 minute'),
  ('aaaaaaaa-0000-0000-0000-0000000e0002', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000d1', 's3-2', 'text', 'waiting', 'pending', 2, null, now() + interval '5 minutes', now() - interval '2 minutes'),
  ('aaaaaaaa-0000-0000-0000-0000000e0003', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000d1', 's3-3', 'text', 'poison', 'processing', 6, now() - interval '10 minutes', null, now() - interval '12 minutes'),
  ('aaaaaaaa-0000-0000-0000-0000000e0004', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000d1', 's3-4', 'text', 'old', 'pending', 1, null, null, now() - interval '2 hours'),
  ('aaaaaaaa-0000-0000-0000-0000000e0005', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000d1', 's3-5', 'echo', null, 'pending', 9, null, null, now() - interval '3 hours'),
  ('aaaaaaaa-0000-0000-0000-0000000e0006', 'aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000d1', 's3-6', 'text', 'busy now', 'processing', 6, now() - interval '20 seconds', null, now() - interval '5 minutes');

-- The sweep: only conversations with a message that is due and has tries left.
select t.ok('S3 queue: a due message is found by the sweep',
  (select count(*) = 1 from public.channel_stuck_conversations(20, 50, 6) where conversation_id = 'aaaaaaaa-0000-0000-0000-0000000000d1'));
-- Take away the due messages (1 and 4): what is left waits for its time or has no tries.
update public.channel_events set status = 'done' where external_id in ('s3-1', 's3-4');
select t.ok('S3 queue: a message in its waiting time is not picked up yet',
  (select count(*) = 0 from public.channel_stuck_conversations(20, 50, 6)));
update public.channel_events set next_attempt_at = now() - interval '1 second' where external_id = 's3-2';
select t.ok('S3 queue: once its time has come, it is picked up',
  (select count(*) = 1 from public.channel_stuck_conversations(20, 50, 6)));
select t.ok('S3 queue: the number of tries is a setting (2 tries used up, limit 2: not picked up)',
  (select count(*) = 0 from public.channel_stuck_conversations(20, 50, 2)));
update public.channel_events set status = 'pending' where external_id in ('s3-1', 's3-4');

-- Dead letters.
create temp table dead as select * from public.channel_dead_letter(6, 60);
select t.ok('S3 dead letter: exactly the abandoned and the too-old messages are closed (2 of 6)',
  (select count(*) = 2 from dead));
select t.ok('S3 dead letter: the abandoned message used all its tries and says so',
  (select count(*) = 1 from dead where old_text = 'poison' and reason like 'gave_up: 6 tries%'));
select t.ok('S3 dead letter: the too-old message says it waited too long',
  (select count(*) = 1 from dead where old_text = 'old' and reason like 'gave_up: waited more than 60 minutes'));
select t.ok('S3 dead letter: they are failed, the text is cleared, the reason is kept',
  (select count(*) = 2 from public.channel_events where status = 'failed' and text is null and last_error like 'gave_up:%' and processed_at is not null
     and external_id in ('s3-3', 's3-4')));
select t.ok('S3 dead letter: a fresh message, a message in its waiting time, an echo and a message being worked on stay as they were',
  (select count(*) = 4 from public.channel_events where external_id in ('s3-1', 's3-2', 's3-5', 's3-6') and status in ('pending', 'processing') and text is distinct from null or external_id = 's3-5'));
select t.ok('S3 dead letter: a second run finds nothing new (each is reported once)',
  (select count(*) = 0 from public.channel_dead_letter(6, 60)));
select t.ok('S3 dead letter: the failed events are counted by ops_health as failed customer messages',
  (select (public.ops_health()::jsonb -> 'problems') @> '[{"code": "failed_events"}]'::jsonb));

-- A claim clears the waiting time and counts the try.
create temp table claimed as select * from public.channel_claim_events('aaaaaaaa-0000-0000-0000-0000000000d1', 120);
select t.ok('S3 claim: a claimed message has no waiting time left',
  (select count(*) = 0 from public.channel_events where external_id = 's3-2' and next_attempt_at is not null));

-- Nobody but the server may call or read any of it.
select t.raises('S3 access: the app cannot run the dead-letter step', 'set role authenticated; select * from public.channel_dead_letter(6, 60)');
select t.raises('S3 access: nobody signed out can run the dead-letter step', 'set role anon; select * from public.channel_dead_letter(6, 60)');
reset role;
select t.raises('S3 access: the app cannot run the sweep query', 'set role authenticated; select * from public.channel_stuck_conversations(20, 50, 6)');
reset role;
select t.raises('S3 access: the app cannot read the events table', 'set role authenticated; select next_attempt_at from public.channel_events');
reset role;

-- ---------------------------------------------------------------------------
-- S3, B1: the AI item search says when an item was last changed. It still never returns cost price or the embedding,
-- and the app cannot call it.
-- ---------------------------------------------------------------------------
select t.ok('S3 freshness: the AI item search returns the time of the last change',
  (select count(*) >= 1 and bool_and(updated_at is not null) from public.ai_search_items('aaaaaaaa-0000-0000-0000-00000000000a', 'Panjabi', null, 5)));
select t.ok('S3 freshness: the time is the item''s own updated_at',
  (select s.updated_at = i.updated_at from public.ai_search_items('aaaaaaaa-0000-0000-0000-00000000000a', 'Panjabi', null, 5) s
     join public.items i on i.id = s.id limit 1));
select t.ok('S3 freshness: the search result still has no cost or embedding column',
  (select count(*) = 0 from information_schema.routines r join information_schema.parameters p on p.specific_name = r.specific_name
    where r.routine_schema = 'public' and r.routine_name = 'ai_search_items' and p.parameter_mode = 'OUT'
      and (p.parameter_name ilike '%cost%' or p.parameter_name ilike '%embedding%')));
select t.raises('S3 freshness: the app cannot call the AI item search', 'set role authenticated; select * from public.ai_search_items(''aaaaaaaa-0000-0000-0000-00000000000a'', ''Panjabi'', null, 5)');
reset role;
select t.raises('S3 freshness: nobody signed out can call the AI item search', 'set role anon; select * from public.ai_search_items(''aaaaaaaa-0000-0000-0000-00000000000a'', ''Panjabi'', null, 5)');
reset role;
