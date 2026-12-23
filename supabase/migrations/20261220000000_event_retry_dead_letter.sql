-- S3 (strengthening plan, Release 3, workstream C3): a waiting customer message is tried again with growing waits,
-- and a message that cannot be answered is moved to the dead letters (status failed) instead of hanging.
--
--  1. channel_events.next_attempt_at   When the sweep may try a message again after a passing failure (a model
--                                      outage, a timeout). Empty means: now.
--  2. channel_stuck_conversations      Respects next_attempt_at; the number of tries is a parameter (the code reads
--                                      it from CHANNEL_MAX_ATTEMPTS) instead of the fixed 3.
--  3. channel_claim_events             Same body as before; a claim also clears next_attempt_at (marked below).
--  4. channel_dead_letter              Moves events that used all their tries, or waited too long, to status failed
--                                      and returns them once, so the worker can tell the owner. Before this, such an
--                                      event stayed "processing" for ever: the sweep skipped it (3 tries used), and
--                                      nothing ever closed it.
-- Server only: nothing here is granted to the app.

alter table public.channel_events add column next_attempt_at timestamptz;

comment on column public.channel_events.next_attempt_at is
  'The sweep does not try this message again before this time (growing wait after a passing failure). Empty: now.';

-- 2. Waiting conversations: the same query as before, with the wait and the number of tries as conditions.
drop function public.channel_stuck_conversations(integer, integer);

create function public.channel_stuck_conversations(
  p_older_than_seconds integer default 20,
  p_limit integer default 50,
  p_max_attempts integer default 6
)
returns table (conversation_id uuid)
language sql
stable
security invoker
set search_path = public
as $$
  select e.conversation_id
    from public.channel_events e
   where (
           e.status = 'pending'
           or (e.status = 'processing' and e.claimed_at < now() - interval '2 minutes')
         )
     and e.created_at < now() - make_interval(secs => greatest(p_older_than_seconds, 5))
     -- new in S3: wait out the growing delay, and use the configured number of tries
     and (e.next_attempt_at is null or e.next_attempt_at <= now())
     and e.attempts < greatest(p_max_attempts, 1)
   group by e.conversation_id
   order by min(e.created_at)
   limit least(greatest(p_limit, 1), 200);
$$;

-- 3. Claim: unchanged except for next_attempt_at = null.
create or replace function public.channel_claim_events(p_conversation_id uuid, p_stale_seconds integer default 120)
returns setof public.channel_events
language sql
security invoker
set search_path = public
as $$
  with token as (select gen_random_uuid() as value)
  update public.channel_events e
     set status = 'processing',
         claim_token = (select value from token),
         claimed_at = now(),
         next_attempt_at = null,
         attempts = e.attempts + 1
   where e.conversation_id = p_conversation_id
     and (
       e.status = 'pending'
       or (e.status = 'processing' and e.claimed_at < now() - make_interval(secs => greatest(p_stale_seconds, 10)))
     )
  returning e.*;
$$;

-- 4. Dead letters. A waiting or abandoned customer message goes to status failed when it used all its tries or is
-- older than p_expire_minutes (an answer an hour late answers a situation that has moved on). The old text is
-- returned once, for the owner's notice, and cleared in the table like any other finished event.
create function public.channel_dead_letter(p_max_attempts integer default 6, p_expire_minutes integer default 60)
returns table (
  id uuid,
  shop_id uuid,
  channel_id uuid,
  conversation_id uuid,
  attempts integer,
  old_text text,
  reason text
)
language sql
security invoker
set search_path = public
as $$
  with dead as (
    select e.id,
           e.text as old_text,
           case
             when e.attempts >= greatest(p_max_attempts, 1)
               then 'gave_up: ' || e.attempts || ' tries without an answer'
             else 'gave_up: waited more than ' || greatest(p_expire_minutes, 5) || ' minutes'
           end as why
      from public.channel_events e
     where e.kind <> 'echo'
       and (
         e.status = 'pending'
         or (e.status = 'processing' and e.claimed_at < now() - interval '2 minutes')
       )
       and (
         e.attempts >= greatest(p_max_attempts, 1)
         or e.created_at < now() - make_interval(mins => greatest(p_expire_minutes, 5))
       )
     for update skip locked
  ),
  closed as (
    update public.channel_events e
       set status = 'failed',
           text = null,
           attachments = '[]'::jsonb,
           claim_token = null,
           next_attempt_at = null,
           last_error = dead.why,
           processed_at = now()
      from dead
     where e.id = dead.id
    returning e.id, e.shop_id, e.channel_id, e.conversation_id, e.attempts
  )
  select closed.id, closed.shop_id, closed.channel_id, closed.conversation_id, closed.attempts, dead.old_text, dead.why
    from closed
    join dead on dead.id = closed.id;
$$;

revoke execute on function public.channel_stuck_conversations(integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.channel_dead_letter(integer, integer) from public, anon, authenticated;
grant execute on function public.channel_stuck_conversations(integer, integer, integer) to service_role;
grant execute on function public.channel_dead_letter(integer, integer) to service_role;
