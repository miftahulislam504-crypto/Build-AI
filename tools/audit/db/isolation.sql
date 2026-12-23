-- Everything below runs as the owner of Shop B and tries to reach Shop A.
\set ON_ERROR_STOP on
set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000001';

select t.ok('B sees own item (the session works)', (select count(*) = 1 from public.items));

select t.nothing('read ' || tbl, format('select 1 from public.%I where shop_id = %L', tbl, 'aaaaaaaa-0000-0000-0000-00000000000a'))
from unnest(array['items','items_private','knowledge','customers','conversations','messages','orders','order_events',
  'owner_questions','channels','credits','usage','courier_accounts','content_history','content_usage','ad_plans',
  'ad_plan_usage','shop_api_keys','customer_overview','ai_runs','payments','plan_grants','channel_events',
  'channel_secrets','courier_secrets','fraud_signals','fraud_events']) tbl
where exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = tbl and c.column_name = 'shop_id')
   or tbl in ('channel_secrets','courier_secrets','fraud_signals','fraud_events');
select t.nothing('read shop A row', $q$select 1 from public.shops where id = 'aaaaaaaa-0000-0000-0000-00000000000a'$q$);

select t.raises('insert item into A', $q$insert into public.items (shop_id, name, price) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'x', 1)$q$);
select t.raises('insert cost price on A item', $q$insert into public.items_private (item_id, shop_id, cost_price) values ('aaaaaaaa-0000-0000-0000-0000000000a1', 'bbbbbbbb-0000-0000-0000-00000000000b', 1)$q$);
select t.nothing('update A item', $q$update public.items set price = 1 where id = 'aaaaaaaa-0000-0000-0000-0000000000a1'$q$);
select t.nothing('delete A item', $q$delete from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a1'$q$);
select t.raises('confirm A order', $q$select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000000e1', 'confirmed')$q$);
select t.raises('edit A order', $q$select public.update_order('aaaaaaaa-0000-0000-0000-0000000000e1', '{"note":"x"}')$q$);
select t.raises('manual order in A', $q$select public.create_manual_order('aaaaaaaa-0000-0000-0000-00000000000a', '{"name":"x"}', '[{"name":"y","quantity":1,"unit_price":1}]', 'iso-key')$q$);
select t.nothing('A network flags', $q$select * from public.customer_network_flags('aaaaaaaa-0000-0000-0000-00000000000a')$q$);
select t.nothing('search A items', $q$select * from public.search_items('aaaaaaaa-0000-0000-0000-00000000000a', 'Panjabi')$q$);
select t.ok('update_stock on A changes nothing', (public.update_stock('aaaaaaaa-0000-0000-0000-00000000000a', '[{"external_id":"P1","stock":0}]') ->> 'updated')::int = 0);
-- import_items reports row errors instead of raising; "A data unchanged" below proves nothing landed.
do $$ begin
  perform public.import_items('aaaaaaaa-0000-0000-0000-00000000000a', '[{"name":"evil","price":1,"external_id":"E1"}]', 'csv');
exception when others then null;
end $$;
select t.raises('raise own plan', $q$update public.shops set plan_id = 'scale' where id = 'bbbbbbbb-0000-0000-0000-00000000000b'$q$);
select t.raises('give self credits', $q$insert into public.credits (shop_id, kind, delta) values ('bbbbbbbb-0000-0000-0000-00000000000b', 'extra_pack', 999)$q$);
select t.raises('call billing_grant_plan', $q$select public.billing_grant_plan('bbbbbbbb-0000-0000-0000-00000000000b', 'scale', 30, 'admin')$q$);
select t.raises('call courier_claim', $q$select public.courier_claim('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000e1', 'redx')$q$);
select t.nothing('read A storage files', $q$select 1 from storage.objects where name like 'aaaaaaaa%'$q$);
select t.raises('upload into A folder', $q$insert into storage.objects (bucket_id, name) values ('item-images', 'aaaaaaaa-0000-0000-0000-00000000000a/evil.jpg')$q$);
select t.nothing('delete A files', $q$delete from storage.objects where name like 'aaaaaaaa%'$q$);

reset role;
set role anon;
set request.jwt.claim.sub = '';
select t.nothing('anon reads shops', 'select 1 from public.shops');
select t.nothing('anon reads items', 'select 1 from public.items');
select t.raises('anon confirms order', $q$select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000000e1', 'confirmed')$q$);
reset role;
select t.ok('A data unchanged', (select price = 1450 and stock = 5 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a1')
  and (select count(*) = 1 from public.items where shop_id = 'aaaaaaaa-0000-0000-0000-00000000000a'));
