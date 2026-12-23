begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', md5('u0')::uuid::text, true);
select count(*) from public.order_status_counts(md5('s0')::uuid);
select count(*) from public.analytics_daily(md5('s0')::uuid, current_date - 6, current_date);
select count(*) from (select * from public.orders where shop_id = md5('s0')::uuid order by created_at desc limit 300) x;
select count(*) from (select * from public.owner_questions where shop_id = md5('s0')::uuid order by created_at desc limit 500) x;
commit;
