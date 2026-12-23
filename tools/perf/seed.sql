\set ON_ERROR_STOP on
-- One busy shop (A) and 100 small ones, so indexes and RLS have something to work against.
insert into auth.users (id, email) select md5('u'||g)::uuid, 'u'||g||'@example.test' from generate_series(0,100) g;
insert into public.shops (id, owner_id, name, plan_id, ai_state)
  select md5('s'||g)::uuid, md5('u'||g)::uuid, 'Shop '||g, 'starter', 'active' from generate_series(0,100) g;
insert into public.items (shop_id, name, price, stock)
  select md5('s'||(case when g<=3000 then 0 else 1+g%100 end))::uuid, 'Item '||g, 100+g%900, g%20 from generate_series(1,8000) g;
insert into public.customers (id, shop_id, name, phone, phone_key)
  select md5('c'||g)::uuid, md5('s'||(case when g<=8000 then 0 else 1+g%100 end))::uuid, 'Buyer '||g,
         '+88017'||lpad(g::text,8,'0'), '+88017'||lpad(g::text,8,'0') from generate_series(1,12000) g;
insert into public.orders (shop_id, customer_id, source, status, customer_name, customer_phone, lines, subtotal, total, created_at)
  select md5('s'||(case when g<=20000 then 0 else 1+g%100 end))::uuid,
         md5('c'||(case when g<=20000 then 1+g%8000 else 8001+g%4000 end))::uuid,
         'manual', (array['pending','confirmed','delivered','delivered','delivered','cancelled','returned','needs_review'])[1+g%8],
         'Buyer', '+8801700000000', '[{"name":"x","quantity":1,"unit_price":500}]', 500, 500,
         now() - ((g % 700) || ' days')::interval - ((g%1440)||' minutes')::interval
    from generate_series(1,40000) g;
insert into public.channels (id, shop_id, type, external_id, name)
  select md5('h'||g)::uuid, md5('s'||g)::uuid, 'messenger', 'page'||g, 'Page' from generate_series(0,100) g;
insert into public.conversations (id, shop_id, channel, customer_ref, channel_id)
  select md5('v'||g)::uuid, md5('s'||x.s)::uuid, 'messenger', 'p'||g, md5('h'||x.s)::uuid
    from generate_series(1,4000) g, lateral (select case when g<=2000 then 0 else 1+g%100 end as s) x;
insert into public.messages (conversation_id, shop_id, role, text, created_at)
  select c.id, c.shop_id, 'customer', 'hello', now() - (n||' minutes')::interval
    from public.conversations c, generate_series(1,40) n;
insert into public.owner_questions (shop_id, conversation_id, question, status, created_at)
  select c.shop_id, c.id, 'q', case when n=1 and random()<0.01 then 'open' else 'answered' end, now() - (random()*200||' days')::interval
    from public.conversations c, generate_series(1,3) n;
analyze;
-- Model-run history: 600k rows over 180 days (a year of a mid-size operation), a few shops far busier than the rest.
insert into public.ai_runs (shop_id, conversation_id, channel, model, status, llm_calls, input_tokens, output_tokens, tools, latency_ms, created_at)
  select md5('s'||(g%101))::uuid, null, 'messenger', 'gemini-3.5-flash', (array['replied','replied','replied','fallback_owner','error'])[1+g%5],
         2, 4000 + g%3000, 150 + g%200, '{}', 3000, now() - ((g % 180) || ' days')::interval - ((g%1440)||' minutes')::interval
    from generate_series(1,600000) g;
analyze;
