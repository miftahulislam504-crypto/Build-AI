-- Build AI - Phase 10: Ad Plan Generator (plan module M11).
--
--  ad_benchmarks      the plan's config/ad_benchmarks: ranges for CPM, CPC, CTR and cost per message.
--                     The AI never invents these numbers; the code attaches them to a plan. Server only;
--                     edited in the SQL editor until the Admin exists in Phase 11. The seed is a set of
--                     PLACEHOLDER ranges (basis = 'placeholder'), not measured data: replace them.
--  ad_knowledge_pack  the plan's config/ads_knowledge_pack: what Ads Manager looks like now (Advantage+,
--                     Click-to-message ads, Pixel, Reels), versioned and dated, updated by hand each month.
--                     Server only. Exactly one version is active.
--  ad_plan_settings   one row of limits (budget floor, days, how long a job may run).
--  ad_plan_usage      ad plan credits used per shop per Bangladesh month (plans.ad_plans_per_month).
--  ad_plans           every plan: running, done or failed. The owner reads and deletes their own.
--
-- A plan is made by a background job: the app starts it, the server takes one credit first, writes the
-- plan with the strongest model, checks it, and saves it. A plan that fails gives its credit back.
-- Deleting a finished plan never gives its credit back. Reopening a plan is free.
--
-- The ad plan code never reads an item's private data: only name, category, description, price and
-- variant names (the same item reader as the Content Generator).

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------

create table public.ad_plan_settings (
  id                    integer primary key default 1 check (id = 1),
  -- Our own floor, not a Meta rule: below this a split into amounts is not meaningful.
  min_daily_budget_bdt  integer not null default 100 check (min_daily_budget_bdt >= 1),
  max_total_budget_bdt  integer not null default 1000000 check (max_total_budget_bdt >= 1),
  min_days              integer not null default 7 check (min_days between 3 and 60),
  max_days              integer not null default 30 check (max_days between 7 and 120),
  -- A running job older than this is treated as lost (the function was stopped): failed, credit back.
  stale_minutes         integer not null default 15 check (stale_minutes between 3 and 120),
  -- A chat takes about this many AI replies (the plan: 5 to 7).
  replies_per_chat_low  integer not null default 5 check (replies_per_chat_low between 1 and 50),
  replies_per_chat_high integer not null default 7 check (replies_per_chat_high between 1 and 50),
  updated_at            timestamptz not null default now(),
  constraint ad_plan_settings_days check (min_days <= max_days),
  constraint ad_plan_settings_replies check (replies_per_chat_low <= replies_per_chat_high)
);

insert into public.ad_plan_settings (id) values (1);

alter table public.ad_plan_settings enable row level security;
revoke all on public.ad_plan_settings from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Benchmarks
-- ---------------------------------------------------------------------------

create table public.ad_benchmarks (
  metric     text not null check (metric in ('cpm', 'cpc', 'ctr', 'cost_per_message')),
  -- 'all' or one of the content categories (fashion, electronics, food, beauty, home, grocery, kids, health, gifts)
  category   text not null default 'all' check (category ~ '^[a-z]{3,20}$'),
  low        numeric not null check (low >= 0),
  high       numeric not null check (high >= 0),
  unit       text not null check (unit in ('bdt', 'percent')),
  -- placeholder: a rough range written without data. measured: from real Ads Manager numbers.
  basis      text not null default 'placeholder' check (basis in ('placeholder', 'measured')),
  note       text not null default '' check (char_length(note) <= 300),
  updated_at timestamptz not null default now(),
  primary key (metric, category),
  constraint ad_benchmarks_range check (high >= low),
  constraint ad_benchmarks_unit check ((metric = 'ctr' and unit = 'percent') or (metric <> 'ctr' and unit = 'bdt'))
);

alter table public.ad_benchmarks enable row level security;
revoke all on public.ad_benchmarks from anon, authenticated;

insert into public.ad_benchmarks (metric, category, low, high, unit, basis, note)
values
  ('cpm',              'all',  60, 250, 'bdt',     'placeholder', 'Cost of 1,000 views. A rough range, not measured. Replace it with your own Ads Manager numbers.'),
  ('cpc',              'all',   3,  12, 'bdt',     'placeholder', 'Cost of one link click. A rough range, not measured. Replace it with your own Ads Manager numbers.'),
  ('ctr',              'all', 0.8, 2.5, 'percent', 'placeholder', 'Share of views that click. A rough range, not measured. Replace it with your own Ads Manager numbers.'),
  ('cost_per_message', 'all',  10,  50, 'bdt',     'placeholder', 'Cost of one chat started from a Click-to-Messenger or Click-to-WhatsApp ad. A rough range, not measured. Replace it with your own Ads Manager numbers.');

-- ---------------------------------------------------------------------------
-- Knowledge pack (what Ads Manager looks like now)
-- ---------------------------------------------------------------------------

create table public.ad_knowledge_pack (
  version     integer primary key check (version >= 1),
  as_of       date not null,
  active      boolean not null default false,
  -- section key -> text. The keys the writer reads: advantage_plus, messages, pixel, reels, learning_and_scaling.
  sections    jsonb not null check (jsonb_typeof(sections) = 'object'),
  source_note text not null default '' check (char_length(source_note) <= 1000),
  created_at  timestamptz not null default now()
);

create unique index ad_knowledge_pack_one_active on public.ad_knowledge_pack (active) where active;

alter table public.ad_knowledge_pack enable row level security;
revoke all on public.ad_knowledge_pack from anon, authenticated;

insert into public.ad_knowledge_pack (version, as_of, active, sections, source_note)
values (
  1, date '2026-11-26', true,
  jsonb_build_object(
    'advantage_plus',
    'Meta now builds sales, app and leads campaigns in one Advantage+ campaign setup. The older separate Advantage+ shopping and Advantage+ app campaign types can no longer be created or edited (since May 2026). Meta chooses placements automatically (Advantage+ placements) and has been removing some options to exclude single placements; some detailed targeting options have also been combined. So: start with automatic placements, give Meta a broad audience (location, an age range, at most one or two interests) and judge results after the learning period instead of editing every day. Button names in Ads Manager change often, so describe each step by its purpose.',
    'messages',
    'For Click-to-Messenger and Click-to-WhatsApp ads, choose a campaign objective that offers the Messaging apps conversion location, then choose Messenger or WhatsApp as the destination. A WhatsApp number must be linked to the Facebook Page and sit in the same Meta Business Manager, otherwise WhatsApp is not offered as a destination. Set a short greeting and a ready first message that names the product. Measure with the Messaging conversations started column. The Build AI agent answers the chats that start from these ads, so it must be connected before the ads go live. For WhatsApp, Meta gives a free window for chats that start from an ad; its length is on Meta''s pricing page.',
    'pixel',
    'For ads that send people to a website, install the Meta Pixel and also send the same events from the server with the Conversions API, using the same event name and the same event id so that Meta can remove duplicates. Check Event Match Quality in Events Manager; Meta suggests aiming for 6 or higher. Use the Test Events tool before spending money. A shop that sells only through chat does not need a Pixel for message ads.',
    'reels',
    'Reels is one of the placements Meta can choose automatically. Make a short vertical video (9:16). Put the hook in the first seconds, add captions because many people watch without sound, keep text away from the top and bottom edges, show the product in use, and end with one clear message to send. The Content Generator can write the hook (125 characters or fewer).',
    'learning_and_scaling',
    'After a campaign starts, Meta needs time to learn. Meta''s guidance is to let an ad set gather about 50 results in a week before judging it, and to avoid big edits in the first days. Change one thing at a time. When something works, common practice is to raise the budget in steps of about 20 percent instead of doubling it.'
  ),
  'Written 26 Nov 2026 from Meta''s developer changelog (v25.0, Advantage+ campaigns), the Marketing API pages for Click-to-WhatsApp ads, the Conversions API best-practice pages, and general practice. Ads Manager changes often: compare this with the Ads Manager screens every month and publish a new version.'
);

-- ---------------------------------------------------------------------------
-- Credits and history
-- ---------------------------------------------------------------------------

create table public.ad_plan_usage (
  shop_id uuid not null references public.shops (id) on delete cascade,
  month   date not null,                   -- first day of the Bangladesh month
  used    integer not null default 0 check (used >= 0),
  primary key (shop_id, month)
);

alter table public.ad_plan_usage enable row level security;

create policy "ad_plan_usage: owner read"
  on public.ad_plan_usage for select to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.ad_plan_usage from anon, authenticated;
grant select on public.ad_plan_usage to authenticated;

create table public.ad_plans (
  id                uuid primary key default gen_random_uuid(),
  shop_id           uuid not null references public.shops (id) on delete cascade,
  title             text not null default '',
  goal              text not null check (goal in ('messages_whatsapp', 'messages_messenger', 'sales', 'traffic', 'awareness')),
  language          text not null check (language in ('bn', 'en')),
  -- running: a credit is taken and the job is working. done: finished. failed: could not be made (credit given back).
  status            text not null default 'running' check (status in ('running', 'done', 'failed')),
  input             jsonb not null check (jsonb_typeof(input) = 'object'),
  result            jsonb check (result is null or jsonb_typeof(result) = 'object'),
  -- A short code, never a model answer: timeout, ai_failed, unsafe, not_configured
  error             text check (error is null or char_length(error) <= 200),
  model             text,
  knowledge_version integer,
  input_tokens      integer not null default 0,
  output_tokens     integer not null default 0,
  created_at        timestamptz not null default now(),
  finished_at       timestamptz
);

create index ad_plans_shop_idx on public.ad_plans (shop_id, created_at desc);
create index ad_plans_running_idx on public.ad_plans (shop_id) where status = 'running';

alter table public.ad_plans enable row level security;

create policy "ad_plans: owner read"
  on public.ad_plans for select to authenticated
  using (public.owns_shop(shop_id));

-- A plan that is still being written cannot be deleted (its job would lose the place to save to).
-- Deleting never gives a credit back.
create policy "ad_plans: owner delete finished"
  on public.ad_plans for delete to authenticated
  using (public.owns_shop(shop_id) and status <> 'running');

revoke all on public.ad_plans from anon, authenticated;
grant select, delete on public.ad_plans to authenticated;

-- The owner's email switch for "your plan is ready" (the same kind of switch as the other alerts).
alter table public.shops
  add column notify_ad_plan boolean not null default true;

grant insert (notify_ad_plan) on public.shops to authenticated;
grant update (notify_ad_plan) on public.shops to authenticated;

-- ---------------------------------------------------------------------------
-- Job functions (server only)
-- ---------------------------------------------------------------------------

-- Fails one running plan and gives its credit back. Does nothing when the plan is not running.
create function public.adplan_fail(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop    uuid;
  v_created timestamptz;
begin
  update public.ad_plans
     set status = 'failed',
         error = left(coalesce(p_reason, 'failed'), 200),
         finished_at = now()
   where id = p_id and status = 'running'
  returning shop_id, created_at into v_shop, v_created;
  if v_shop is null then
    return;
  end if;
  update public.ad_plan_usage
     set used = greatest(used - 1, 0)
   where shop_id = v_shop
     and month = date_trunc('month', v_created at time zone 'Asia/Dhaka')::date;
end;
$$;

-- A job that ran longer than stale_minutes was lost (the function was stopped): fail it, give the credit back.
create function public.adplan_expire_stale(p_shop_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_minutes integer;
  v_n       integer := 0;
  r         record;
begin
  select s.stale_minutes into v_minutes from public.ad_plan_settings s where s.id = 1;
  for r in
    select p.id as pid
      from public.ad_plans p
     where p.shop_id = p_shop_id
       and p.status = 'running'
       and p.created_at < now() - make_interval(mins => v_minutes)
  loop
    perform public.adplan_fail(r.pid, 'timeout');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- Takes one credit and opens a running plan, in one step that two requests cannot both win.
-- {ok: true, id, used, limit} or {ok: false, reason: limit | busy | no_shop, used, limit}.
-- busy: this shop already has a plan being written.
create function public.adplan_reserve(
  p_shop_id  uuid,
  p_title    text,
  p_goal     text,
  p_language text,
  p_input    jsonb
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
  select coalesce(p.ad_plans_per_month, 0) into v_limit
    from public.shops s
    left join public.plans p on p.id = s.plan_id
   where s.id = p_shop_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_shop', 'used', 0, 'limit', 0);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('adplan:' || p_shop_id::text, 0));
  perform public.adplan_expire_stale(p_shop_id);

  insert into public.ad_plan_usage (shop_id, month, used) values (p_shop_id, v_month, 0)
  on conflict (shop_id, month) do nothing;

  if exists (select 1 from public.ad_plans a where a.shop_id = p_shop_id and a.status = 'running') then
    select u.used into v_used from public.ad_plan_usage u where u.shop_id = p_shop_id and u.month = v_month;
    return jsonb_build_object('ok', false, 'reason', 'busy', 'used', coalesce(v_used, 0), 'limit', v_limit);
  end if;

  update public.ad_plan_usage u
     set used = u.used + 1
   where u.shop_id = p_shop_id and u.month = v_month and u.used < v_limit
  returning u.used into v_used;

  if v_used is null then
    select u.used into v_used from public.ad_plan_usage u where u.shop_id = p_shop_id and u.month = v_month;
    return jsonb_build_object('ok', false, 'reason', 'limit', 'used', coalesce(v_used, 0), 'limit', v_limit);
  end if;

  insert into public.ad_plans (shop_id, title, goal, language, input)
  values (p_shop_id, left(coalesce(p_title, ''), 200), p_goal, p_language, p_input)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'used', v_used, 'limit', v_limit);
end;
$$;

-- Saves the finished plan. Returns false when the plan was no longer running (it was failed as stale
-- first, and its credit is already back); the result is then not saved.
create function public.adplan_finish(
  p_id                uuid,
  p_title             text,
  p_result            jsonb,
  p_model             text,
  p_input_tokens      integer,
  p_output_tokens     integer,
  p_knowledge_version integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.ad_plans
     set status = 'done',
         title = left(coalesce(p_title, ''), 200),
         result = p_result,
         model = p_model,
         input_tokens = greatest(coalesce(p_input_tokens, 0), 0),
         output_tokens = greatest(coalesce(p_output_tokens, 0), 0),
         knowledge_version = p_knowledge_version,
         finished_at = now()
   where id = p_id and status = 'running';
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- What the shop has used this month and what its plan allows.
create function public.adplan_credit_status(p_shop_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'used', coalesce((select u.used from public.ad_plan_usage u
                       where u.shop_id = p_shop_id and u.month = public.content_month_start()), 0),
    'limit', coalesce((select p.ad_plans_per_month from public.shops s
                         join public.plans p on p.id = s.plan_id where s.id = p_shop_id), 0))
$$;

-- What the plan needs to know about the shop's AI agent, for message goals: which channels are connected
-- and the plan's daily reply limit. Only facts: no tokens, no names of customers.
create function public.adplan_agent_info(p_shop_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'plan_replies_per_day',
      coalesce((select p.ai_replies_per_day from public.shops s join public.plans p on p.id = s.plan_id where s.id = p_shop_id), 0),
    'messenger',
      coalesce(
        (select jsonb_build_object('connected', true,
                                   'paused', (c.paused or (c.pause_until is not null and c.pause_until > now())))
           from public.channels c
          where c.shop_id = p_shop_id and c.type = 'messenger' and c.status = 'connected'
          limit 1),
        jsonb_build_object('connected', false,
                           'needs_reconnect', exists (select 1 from public.channels c
                                                       where c.shop_id = p_shop_id and c.type = 'messenger' and c.status = 'needs_reconnect'))),
    'whatsapp',
      coalesce(
        (select jsonb_build_object('connected', true,
                                   'paused', (c.paused or (c.pause_until is not null and c.pause_until > now())),
                                   'mode', c.wa_mode)
           from public.channels c
          where c.shop_id = p_shop_id and c.type = 'whatsapp' and c.status = 'connected'
          limit 1),
        jsonb_build_object('connected', false,
                           'needs_reconnect', exists (select 1 from public.channels c
                                                       where c.shop_id = p_shop_id and c.type = 'whatsapp' and c.status = 'needs_reconnect')))
  )
$$;

-- Server only.
revoke execute on function public.adplan_fail(uuid, text) from public, anon, authenticated;
revoke execute on function public.adplan_expire_stale(uuid) from public, anon, authenticated;
revoke execute on function public.adplan_reserve(uuid, text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.adplan_finish(uuid, text, jsonb, text, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.adplan_credit_status(uuid) from public, anon, authenticated;
revoke execute on function public.adplan_agent_info(uuid) from public, anon, authenticated;
grant execute on function public.adplan_fail(uuid, text) to service_role;
grant execute on function public.adplan_expire_stale(uuid) to service_role;
grant execute on function public.adplan_reserve(uuid, text, text, text, jsonb) to service_role;
grant execute on function public.adplan_finish(uuid, text, jsonb, text, integer, integer, integer) to service_role;
grant execute on function public.adplan_credit_status(uuid) to service_role;
grant execute on function public.adplan_agent_info(uuid) to service_role;
