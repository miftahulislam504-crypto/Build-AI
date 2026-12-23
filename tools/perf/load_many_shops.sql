\set n random(0, 100)
select public.ai_consume_reply(md5('s' || :n)::uuid, current_date, 1000000000, false, 4000, 150);
