-- Every client counts a reply for the same busy shop: the worst case for the one-reply-at-a-time lock.
select public.ai_consume_reply(md5('s0')::uuid, current_date, 1000000000, false, 4000, 150);
