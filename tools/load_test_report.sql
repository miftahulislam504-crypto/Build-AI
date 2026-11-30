-- Reads the result of tools/load_test.ts from the database of the STAGING project.
-- Replace RUN_ID (three places) with the run id the load test printed. The made-up customers of a run have
-- ids that start with 'load' followed by the run id.
--
-- 1. Queue delay: seconds from a customer message to the first AI reply in the same conversation.
--    The AI turns run in the background after the webhook answered, so this is the number that shows whether
--    the queue keeps up. Look at p95: a customer should not wait much longer than a few seconds.
with run as (
  select m.id, m.conversation_id, m.created_at as customer_ts
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
   where m.role = 'customer' and c.customer_ref like 'loadRUN_ID%'
), answered as (
  select r.id, r.customer_ts,
         (select min(a.created_at) from public.messages a
           where a.conversation_id = r.conversation_id and a.role = 'assistant' and a.created_at > r.customer_ts) as reply_ts
    from run r
)
select count(*) as messages,
       count(reply_ts) as answered,
       round(percentile_cont(0.50) within group (order by extract(epoch from (reply_ts - customer_ts)))::numeric, 1) as p50_seconds,
       round(percentile_cont(0.95) within group (order by extract(epoch from (reply_ts - customer_ts)))::numeric, 1) as p95_seconds,
       round(max(extract(epoch from (reply_ts - customer_ts)))::numeric, 1) as slowest_seconds
  from answered;

-- 2. Errors and failed checks in the AI turns of the last 30 minutes (the replies fail at Meta because the
--    customers are made up; that is expected and is not an AI error).
select status, count(*), round(avg(latency_ms)) as avg_ms, round(avg(input_tokens + output_tokens)) as avg_tokens
  from public.ai_runs
 where created_at > now() - interval '30 minutes'
 group by status order by count(*) desc;

-- 3. Clean up: delete the test conversations (their messages go with them).
-- delete from public.conversations where customer_ref like 'loadRUN_ID%';
