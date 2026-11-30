-- Content Generator: things the operator does in the SQL editor until the Admin screen exists
-- (Phase 11). Run the statements one at a time.

-- 1. The season calendar. date_adjust_days moves an occasion by a day (-1, 0 or +1): use it when the moon
--    sighting makes Bangladesh's Eid a day after (or before) the table's date.
select key, name_en, kind, month, day, duration_days, lead_days, date_adjust_days, active
  from public.content_seasons order by sort_order;

-- Example: Eid-ul-Adha in Bangladesh is one day later than the table says.
-- update public.content_seasons set date_adjust_days = 1 where key = 'eid_ul_adha';

-- Example: stop mentioning a season, or change how many days ahead it starts to show.
-- update public.content_seasons set active = false where key = 'pohela_falgun';
-- update public.content_seasons set lead_days = 10 where key = 'ramadan';

-- 2. Add a season. kind is fixed (a Gregorian date every year), hijri (an Islamic month and day) or range
--    (from one Gregorian date to another; end_month and end_day are required).
-- insert into public.content_seasons (key, name_en, name_bn, kind, month, day, duration_days, lead_days, hint_en, hint_bn, sort_order)
-- values ('new_year', 'New Year', 'নতুন বছর', 'fixed', 1, 1, 1, 7, 'Fresh starts, planners, gifts.', 'নতুন শুরু, গিফট।', 20);

-- 3. Content credits per plan per month (the plan's M13 numbers). Starter 20, Growth 60, Pro 150, Scale 400.
select id, name, content_credits_per_month from public.plans order by price_bdt;
-- update public.plans set content_credits_per_month = 80 where id = 'growth';

-- 4. How many credits each shop used this month.
select s.name, u.used, p.content_credits_per_month as allowed
  from public.content_usage u
  join public.shops s on s.id = u.shop_id
  left join public.plans p on p.id = s.plan_id
 where u.month = public.content_month_start()
 order by u.used desc;

-- 5. Give a shop extra credits this month (a gift or a correction): lower its used count.
-- update public.content_usage set used = greatest(used - 10, 0)
--  where shop_id = '00000000-0000-0000-0000-000000000000' and month = public.content_month_start();

-- 6. Which chips are cached today, and what the model costs per draft (tokens by day).
select category, day, jsonb_array_length(chips) as chips from public.content_chips order by day desc, category limit 18;
select created_at::date as day, count(*) as drafts, sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens
  from public.content_history where status = 'done' group by 1 order by 1 desc limit 14;
