-- Two shops, A (the victim) and B (the attacker), plus a small result recorder.
\set ON_ERROR_STOP on
create schema t;
grant usage on schema t to anon, authenticated, service_role;
create table t.results (id serial, name text, ok boolean);
create function t.ok(p_name text, p_ok boolean) returns void language sql security definer as
  $$ insert into t.results (name, ok) values (p_name, coalesce(p_ok, false)) $$;
-- The statement must fail (permission, RLS or a raised error).
create function t.raises(p_name text, p_sql text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform t.ok(p_name, false);
exception when others then
  perform t.ok(p_name, true);
end $$;
-- The statement must either fail or touch / return no rows.
create function t.nothing(p_name text, p_sql text) returns void language plpgsql as $$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  perform t.ok(p_name, n = 0);
exception when others then
  perform t.ok(p_name, true);
end $$;
grant execute on all functions in schema t to authenticated, service_role, anon;

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a@example.test'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'b@example.test');
insert into public.shops (id, owner_id, name, plan_id, ai_state) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001', 'Shop A', 'starter', 'active'),
  ('bbbbbbbb-0000-0000-0000-00000000000b', 'bbbbbbbb-0000-0000-0000-000000000001', 'Shop B', 'starter', 'active');
insert into public.items (id, shop_id, name, price, stock, external_id) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'Panjabi', 1450, 5, 'P1'),
  ('bbbbbbbb-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-00000000000b', 'Saree', 2000, 3, 'S1');
insert into public.items_private (item_id, shop_id, cost_price) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-00000000000a', 900);
insert into public.knowledge (shop_id, question, answer) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'q', 'a');
insert into public.customers (shop_id, name, phone, phone_key) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'Rahim', '+8801712345678', '+8801712345678');
insert into public.channels (id, shop_id, type, external_id, name) values
  ('aaaaaaaa-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'messenger', '111', 'A page');
insert into public.channel_secrets (channel_id, ciphertext) values ('aaaaaaaa-0000-0000-0000-0000000000c1', 'x');
insert into public.conversations (id, shop_id, channel, customer_ref, channel_id) values
  ('aaaaaaaa-0000-0000-0000-0000000000d1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'messenger', 'psid1', 'aaaaaaaa-0000-0000-0000-0000000000c1');
insert into public.messages (conversation_id, shop_id, role, text) values
  ('aaaaaaaa-0000-0000-0000-0000000000d1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'customer', 'private');
insert into public.orders (id, shop_id, source, status, customer_name, customer_phone, lines, subtotal, total) values
  ('aaaaaaaa-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual', 'pending', 'Rahim', '+8801712345678',
   '[{"item_id":"aaaaaaaa-0000-0000-0000-0000000000a1","name":"Panjabi","quantity":2,"unit_price":1450}]', 2900, 2900);
insert into storage.objects (bucket_id, name) values
  ('item-images', 'aaaaaaaa-0000-0000-0000-00000000000a/photo.jpg'),
  ('invoices', 'aaaaaaaa-0000-0000-0000-00000000000a/1.pdf');

-- One row of every other shop-owned table, so that "B reads nothing" means something.
insert into public.order_events (order_id, shop_id, kind) values ('aaaaaaaa-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'created');
insert into public.owner_questions (shop_id, conversation_id, question) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-0000000000d1', 'q');
insert into public.credits (shop_id, kind, delta) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'adjustment', 5);
insert into public.usage (shop_id, day) values ('aaaaaaaa-0000-0000-0000-00000000000a', current_date);
insert into public.courier_accounts (id, shop_id, provider) values ('aaaaaaaa-0000-0000-0000-0000000000f1', 'aaaaaaaa-0000-0000-0000-00000000000a', 'redx');
insert into public.courier_secrets (account_id, ciphertext) values ('aaaaaaaa-0000-0000-0000-0000000000f1', 'x');
insert into public.content_history (shop_id, kind, language, source) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'short_post', 'bn', 'manual');
insert into public.content_usage (shop_id, month) values ('aaaaaaaa-0000-0000-0000-00000000000a', date_trunc('month', now())::date);
insert into public.ad_plans (shop_id, goal, language, input) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'sales', 'bn', '{}');
insert into public.ad_plan_usage (shop_id, month) values ('aaaaaaaa-0000-0000-0000-00000000000a', date_trunc('month', now())::date);
insert into public.shop_api_keys (shop_id, name, key_prefix, key_hash) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'k', 'bai_live_x', 'hash');
insert into public.ai_runs (shop_id, channel, status) values ('aaaaaaaa-0000-0000-0000-00000000000a', 'messenger', 'replied');
