-- Ad Plan Generator: the things the operator (you) maintains by hand until the Admin screen exists (Phase 11).
-- Run these in the Supabase SQL editor. None of it is needed for the feature to work: the migration seeds
-- everything once. All of it is server-only data: shops never see these tables.

-- ---------------------------------------------------------------------------------------------------
-- 1. Benchmarks (the plan's config/ad_benchmarks)
-- ---------------------------------------------------------------------------------------------------
-- The seeded ranges are PLACEHOLDERS: rough ranges written without data. Replace them with numbers from your
-- own Ads Manager (a few weeks of your own or your customers' campaigns) and mark them 'measured'. A plan
-- always shows them as estimates; 'measured' only changes the label from "a rough range" to "from measured data".

select metric, category, low, high, unit, basis, updated_at from public.ad_benchmarks order by metric, category;

-- Replace one range:
update public.ad_benchmarks
   set low = 12, high = 45, basis = 'measured',
       note = 'Median of 14 Click-to-WhatsApp campaigns, Oct-Nov 2026', updated_at = now()
 where metric = 'cost_per_message' and category = 'all';

-- A category of its own (fashion, electronics, food, beauty, home, grocery, kids, health, gifts). A plan for that
-- category uses this row; every other category keeps the 'all' row. Units: cpm, cpc, cost_per_message in taka;
-- ctr in percent.
insert into public.ad_benchmarks (metric, category, low, high, unit, basis, note)
values ('cost_per_message', 'fashion', 15, 60, 'bdt', 'measured', 'Fashion, Click-to-WhatsApp')
on conflict (metric, category) do update
  set low = excluded.low, high = excluded.high, unit = excluded.unit, basis = excluded.basis,
      note = excluded.note, updated_at = now();

-- ---------------------------------------------------------------------------------------------------
-- 2. Knowledge pack (the plan's config/ads_knowledge_pack): what Ads Manager looks like now
-- ---------------------------------------------------------------------------------------------------
-- Once a month: open Ads Manager, compare, then publish a new version. The writer follows the active version
-- and every plan records which version it was written with. Write plain sentences; every number in the text
-- (for example "50 results", "20 percent") becomes a number the plan may use.

select version, as_of, active, source_note from public.ad_knowledge_pack order by version desc;

-- Publish version 2 (copies version 1's sections, then change what moved):
begin;
  update public.ad_knowledge_pack set active = false where active;
  insert into public.ad_knowledge_pack (version, as_of, active, sections, source_note)
  select 2, current_date, true,
         sections || jsonb_build_object(
           'advantage_plus', 'Write the new text for this section here.'
         ),
         'Checked against Ads Manager on ' || current_date::text
    from public.ad_knowledge_pack where version = 1;
commit;
-- (Sections the writer reads: advantage_plus, messages, pixel, reels, learning_and_scaling.)

-- Go back to an older version:
-- update public.ad_knowledge_pack set active = (version = 1);

-- ---------------------------------------------------------------------------------------------------
-- 3. Limits
-- ---------------------------------------------------------------------------------------------------
select * from public.ad_plan_settings;

-- update public.ad_plan_settings set min_daily_budget_bdt = 150, max_days = 45, updated_at = now() where id = 1;

-- Ad plans a month for each plan (the plan table):
select id, ad_plans_per_month from public.plans order by ad_plans_per_month;
-- update public.plans set ad_plans_per_month = 3 where id = 'growth';

-- ---------------------------------------------------------------------------------------------------
-- 4. What it costs and how it goes (measure before you fix the price of a plan)
-- ---------------------------------------------------------------------------------------------------
-- Tokens per finished plan, by model. Multiply by your model's price per token to get the real cost of one plan.
select model, count(*) as plans,
       round(avg(input_tokens)) as avg_input_tokens, round(avg(output_tokens)) as avg_output_tokens,
       round(avg(extract(epoch from (finished_at - created_at)))) as avg_seconds
  from public.ad_plans where status = 'done' group by model;

-- How many plans fail, and why (timeout, ai_failed, unsafe, no_knowledge...). Many "unsafe" means the guard is
-- too strict or the model needs a better prompt: send me a few of the inputs.
select error, count(*) from public.ad_plans where status = 'failed' group by error order by count(*) desc;

-- Plans still running (a plan older than stale_minutes is failed and its credit given back the next time its
-- owner opens the screen):
select id, shop_id, title, created_at from public.ad_plans where status = 'running' order by created_at;

-- One shop's credits this month:
-- select * from public.ad_plan_usage where shop_id = '...' order by month desc;
