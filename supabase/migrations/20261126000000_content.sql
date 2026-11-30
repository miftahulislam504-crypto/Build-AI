-- Build AI - Phase 9: Content Generator (plan module M10).
--
--  content_seasons  the season calendar (the plan's config/season_calendar): Eid, Ramadan, Pohela
--                   Boishakh, winter and so on. Server only; the app gets today's seasons from the
--                   content function. date_adjust_days (-1, 0, +1) is the moon-sighting adjustment.
--  content_chips    the daily cache of sample product chips per category. Server only; written by the
--                   content-worker, read by the content function.
--  content_usage    credits used per shop per Bangladesh month. One credit = one generated draft. The
--                   monthly allowance is plans.content_credits_per_month. Deleting history never gives a
--                   credit back.
--  content_history  every generated draft, so it can be opened again for free.
--
-- The content code never reads an item's private data: it only reads name, category, description,
-- price and variant names of an item.

-- ---------------------------------------------------------------------------
-- Season calendar
-- ---------------------------------------------------------------------------

create table public.content_seasons (
  key              text primary key check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_en          text not null,
  name_bn          text not null,
  -- fixed: a Gregorian date every year. hijri: an Islamic date. range: from one Gregorian date to another.
  kind             text not null check (kind in ('fixed', 'hijri', 'range')),
  month            smallint not null check (month between 1 and 12),
  day              smallint not null check (day between 1 and 31),
  end_month        smallint check (end_month is null or end_month between 1 and 12),
  end_day          smallint check (end_day is null or end_day between 1 and 31),
  duration_days    smallint not null default 1 check (duration_days between 1 and 120),
  lead_days        smallint not null default 7 check (lead_days between 0 and 60),
  date_adjust_days smallint not null default 0 check (date_adjust_days between -1 and 1),
  hint_en          text not null default '',
  hint_bn          text not null default '',
  active           boolean not null default true,
  sort_order       integer not null default 0,
  constraint content_seasons_range_end check (kind <> 'range' or (end_month is not null and end_day is not null))
);

alter table public.content_seasons enable row level security;
revoke all on public.content_seasons from anon, authenticated;

insert into public.content_seasons
  (key, name_en, name_bn, kind, month, day, end_month, end_day, duration_days, lead_days, hint_en, hint_bn, sort_order)
values
  ('ramadan', 'Ramadan', 'রমজান', 'hijri', 9, 1, null, null, 30, 14,
   'A month of fasting: iftar and sehri shopping, modest and comfortable clothes, home and kitchen items, gifts and giving. Calm, warm, respectful tone.',
   'রোজার মাস: ইফতার ও সেহরির বাজার, আরামদায়ক ও শালীন পোশাক, ঘর ও রান্নাঘরের জিনিস, উপহার ও দান। শান্ত, উষ্ণ ও শ্রদ্ধাশীল সুর।', 1),
  ('eid_ul_fitr', 'Eid-ul-Fitr', 'ঈদুল ফিতর', 'hijri', 10, 1, null, null, 4, 21,
   'The biggest shopping season: new clothes, panjabi, saree, shoes, jewellery, gifts, home decor, family gatherings. Festive and joyful.',
   'সবচেয়ে বড় কেনাকাটার মৌসুম: নতুন পোশাক, পাঞ্জাবি, শাড়ি, জুতা, গহনা, উপহার, ঘর সাজানো, পরিবারের সবাই একসাথে। উৎসবের আনন্দের সুর।', 2),
  ('eid_ul_adha', 'Eid-ul-Adha', 'ঈদুল আযহা', 'hijri', 12, 10, null, null, 4, 14,
   'New clothes, gifts, kitchen and serving items, family gatherings. Warm and festive.',
   'নতুন পোশাক, উপহার, রান্নাঘর ও পরিবেশনের জিনিস, পরিবারের সবাই একসাথে। উষ্ণ ও উৎসবের সুর।', 3),
  ('pohela_boishakh', 'Pohela Boishakh', 'পহেলা বৈশাখ', 'fixed', 4, 14, null, null, 1, 14,
   'Bengali New Year: red and white, traditional wear, fairs, new beginnings, sweets. Cheerful and cultural.',
   'বাংলা নববর্ষ: লাল-সাদা, ঐতিহ্যবাহী পোশাক, মেলা, নতুন শুরু, মিষ্টি। আনন্দময় ও সাংস্কৃতিক সুর।', 4),
  ('pohela_falgun', 'Pohela Falgun', 'পহেলা ফাল্গুন', 'fixed', 2, 14, null, null, 1, 7,
   'Spring festival: yellow and floral colours, flowers, light cotton wear, gifts. Fresh and colourful.',
   'বসন্ত উৎসব: হলুদ ও ফুলের রং, ফুল, হালকা সুতির পোশাক, উপহার। সতেজ ও রঙিন সুর।', 5),
  ('winter', 'Winter', 'শীত', 'range', 12, 1, 2, 15, 1, 7,
   'Cold mornings and nights: jackets, sweaters, shawls, blankets, warm food and drinks, skin and hair care for dry weather, wedding season.',
   'ঠান্ডা সকাল ও রাত: জ্যাকেট, সোয়েটার, শাল, কম্বল, গরম খাবার ও পানীয়, শুষ্ক আবহাওয়ার ত্বক ও চুলের যত্ন, বিয়ের মৌসুম।', 6),
  ('summer', 'Summer', 'গ্রীষ্ম', 'range', 3, 15, 6, 14, 1, 7,
   'Heat: light cotton clothes, fans and coolers, cold drinks, sun care, mango season.',
   'গরম: হালকা সুতির পোশাক, ফ্যান ও কুলার, ঠান্ডা পানীয়, রোদ থেকে সুরক্ষা, আমের মৌসুম।', 7),
  ('monsoon', 'Monsoon', 'বর্ষা', 'range', 6, 15, 9, 30, 1, 7,
   'Rain: umbrellas, raincoats, waterproof bags and shoes, quick-dry clothes, hot snacks, damp-proof home items.',
   'বৃষ্টি: ছাতা, রেইনকোট, পানিরোধী ব্যাগ ও জুতা, দ্রুত শুকানো পোশাক, গরম নাস্তা, স্যাঁতসেঁতে আবহাওয়ার ঘরের জিনিস।', 8);

-- ---------------------------------------------------------------------------
-- Daily chips cache
-- ---------------------------------------------------------------------------

create table public.content_chips (
  category   text not null check (category ~ '^[a-z]{3,20}$'),
  day        date not null,                -- Bangladesh calendar day
  chips      jsonb not null check (jsonb_typeof(chips) = 'array'),
  created_at timestamptz not null default now(),
  primary key (category, day)
);

alter table public.content_chips enable row level security;
revoke all on public.content_chips from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Credits and history
-- ---------------------------------------------------------------------------

create table public.content_usage (
  shop_id uuid not null references public.shops (id) on delete cascade,
  month   date not null,                   -- first day of the Bangladesh month
  used    integer not null default 0 check (used >= 0),
  primary key (shop_id, month)
);

alter table public.content_usage enable row level security;

create policy "content_usage: owner read"
  on public.content_usage for select to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.content_usage from anon, authenticated;
grant select on public.content_usage to authenticated;

create table public.content_history (
  id            uuid primary key default gen_random_uuid(),
  shop_id       uuid not null references public.shops (id) on delete cascade,
  kind          text not null check (kind in ('short_post', 'full_post')),
  language      text not null check (language in ('bn', 'en', 'both')),
  source        text not null check (source in ('item', 'manual', 'photo')),
  item_id       uuid references public.items (id) on delete set null,
  title         text not null default '',
  -- pending: a credit is taken and the draft is being written. done: finished.
  status        text not null default 'pending' check (status in ('pending', 'done')),
  result        jsonb check (result is null or jsonb_typeof(result) = 'object'),
  season_keys   text[] not null default '{}',
  model         text,
  input_tokens  integer not null default 0,
  output_tokens integer not null default 0,
  created_at    timestamptz not null default now(),
  finished_at   timestamptz
);

create index content_history_shop_idx on public.content_history (shop_id, created_at desc);

alter table public.content_history enable row level security;

create policy "content_history: owner read finished"
  on public.content_history for select to authenticated
  using (public.owns_shop(shop_id) and status = 'done');

-- Deleting a draft does not give its credit back (the credit is counted in content_usage).
create policy "content_history: owner delete"
  on public.content_history for delete to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.content_history from anon, authenticated;
grant select, delete on public.content_history to authenticated;

-- The first day of the current month in Bangladesh.
create function public.content_month_start()
returns date
language sql
stable
set search_path = ''
as $$
  select date_trunc('month', now() at time zone 'Asia/Dhaka')::date
$$;

-- Takes one credit and opens a pending history row, in one step that two requests cannot both win.
-- {ok: true, id, used, limit} or {ok: false, reason: limit | no_shop, used, limit}.
create function public.content_reserve(
  p_shop_id  uuid,
  p_kind     text,
  p_language text,
  p_source   text,
  p_title    text,
  p_item_id  uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer;
  v_month date := public.content_month_start();
  v_used  integer;
  v_id    uuid;
begin
  select coalesce(p.content_credits_per_month, 0) into v_limit
    from public.shops s
    left join public.plans p on p.id = s.plan_id
   where s.id = p_shop_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_shop', 'used', 0, 'limit', 0);
  end if;

  -- A draft that never finished (the function stopped half way) keeps its credit but not its row.
  delete from public.content_history
   where shop_id = p_shop_id and status = 'pending' and created_at < now() - interval '1 hour';

  insert into public.content_usage (shop_id, month, used) values (p_shop_id, v_month, 0)
  on conflict (shop_id, month) do nothing;

  update public.content_usage u
     set used = u.used + 1
   where u.shop_id = p_shop_id and u.month = v_month and u.used < v_limit
  returning u.used into v_used;

  if v_used is null then
    select u.used into v_used from public.content_usage u where u.shop_id = p_shop_id and u.month = v_month;
    return jsonb_build_object('ok', false, 'reason', 'limit', 'used', coalesce(v_used, 0), 'limit', v_limit);
  end if;

  insert into public.content_history (shop_id, kind, language, source, item_id, title)
  values (p_shop_id, p_kind, p_language, p_source, p_item_id, left(coalesce(p_title, ''), 200))
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'used', v_used, 'limit', v_limit);
end;
$$;

-- Saves the finished draft on its pending row.
create function public.content_finish(
  p_id            uuid,
  p_title         text,
  p_result        jsonb,
  p_model         text,
  p_input_tokens  integer,
  p_output_tokens integer,
  p_season_keys   text[]
)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.content_history
     set status = 'done',
         title = left(coalesce(p_title, ''), 200),
         result = p_result,
         model = p_model,
         input_tokens = greatest(coalesce(p_input_tokens, 0), 0),
         output_tokens = greatest(coalesce(p_output_tokens, 0), 0),
         season_keys = coalesce(p_season_keys, '{}'),
         finished_at = now()
   where id = p_id and status = 'pending'
$$;

-- Gives the credit back and removes the pending row (the draft could not be made).
create function public.content_release(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop  uuid;
  v_month date;
begin
  delete from public.content_history where id = p_id and status = 'pending'
  returning shop_id, (created_at at time zone 'Asia/Dhaka')::date into v_shop, v_month;
  if v_shop is null then
    return;
  end if;
  update public.content_usage
     set used = greatest(used - 1, 0)
   where shop_id = v_shop and month = date_trunc('month', v_month::timestamp)::date;
end;
$$;

-- What the shop has used this month and what its plan allows.
create function public.content_credit_status(p_shop_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'used', coalesce((select u.used from public.content_usage u
                       where u.shop_id = p_shop_id and u.month = public.content_month_start()), 0),
    'limit', coalesce((select p.content_credits_per_month from public.shops s
                         join public.plans p on p.id = s.plan_id where s.id = p_shop_id), 0))
$$;

-- Server only.
revoke execute on function public.content_month_start() from public, anon, authenticated;
revoke execute on function public.content_reserve(uuid, text, text, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.content_finish(uuid, text, jsonb, text, integer, integer, text[]) from public, anon, authenticated;
revoke execute on function public.content_release(uuid) from public, anon, authenticated;
revoke execute on function public.content_credit_status(uuid) from public, anon, authenticated;
grant execute on function public.content_month_start() to service_role;
grant execute on function public.content_reserve(uuid, text, text, text, text, uuid) to service_role;
grant execute on function public.content_finish(uuid, text, jsonb, text, integer, integer, text[]) to service_role;
grant execute on function public.content_release(uuid) to service_role;
grant execute on function public.content_credit_status(uuid) to service_role;
