-- Build AI - Phase 0 foundation schema.
--
-- Principles
--  * Row Level Security (RLS) is on for every table. Default deny: a table with RLS and no
--    policy is unreadable from the app.
--  * A signed-in user only reaches the shop they own (one shop = one owner, no team in v1).
--  * Columns the server manages (plan_id, ai_state) are not writable from the app: the
--    authenticated role only gets column-level grants for what the screens edit.
--  * The server (Edge Functions with the service_role key) bypasses RLS. Its protection is in
--    code: the AI worker must never read shop cost prices (added in Phase 1) and must not trust
--    shops.ai_state alone (it re-checks the plan limit itself).
--  * The service_role key never goes into the app. The app only has the anon key.
--
-- Later phases add their own tables (items, orders, channels, ...) with RLS in new migrations.

-- ---------------------------------------------------------------------------
-- profiles: one row per auth user
-- ---------------------------------------------------------------------------

create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  email         text,
  display_name  text,
  photo_url     text,
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);

alter table public.profiles enable row level security;

create policy "profiles: read own"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

create policy "profiles: update own"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, photo_url) on public.profiles to authenticated;

-- Create the profile when a user signs up (email or Google).
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, display_name, photo_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep email and last login in sync.
create function public.handle_user_signin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
     set email = new.email,
         last_login_at = new.last_sign_in_at
   where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_signin
  after update of last_sign_in_at, email on auth.users
  for each row
  when (old.last_sign_in_at is distinct from new.last_sign_in_at
        or old.email is distinct from new.email)
  execute function public.handle_user_signin();

-- Users that already exist when this migration runs.
insert into public.profiles (id, email, last_login_at)
select id, email, last_sign_in_at from auth.users
on conflict (id) do nothing;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_user_signin() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- plans: plan definitions shown in the app (numbers are DRAFT, see plan section M13)
-- ---------------------------------------------------------------------------

create table public.plans (
  id                        text primary key,
  name                      text not null,
  ai_replies_per_day        integer not null check (ai_replies_per_day >= 0),
  channels                  integer not null check (channels >= 0),
  content_credits_per_month integer not null check (content_credits_per_month >= 0),
  ad_plans_per_month        integer not null check (ad_plans_per_month >= 0),
  price_bdt                 integer not null check (price_bdt >= 0),
  sort_order                integer not null default 0,
  is_active                 boolean not null default true
);

alter table public.plans enable row level security;

create policy "plans: read active"
  on public.plans for select to authenticated
  using (is_active);

revoke all on public.plans from anon, authenticated;
grant select on public.plans to authenticated;

insert into public.plans
  (id, name, ai_replies_per_day, channels, content_credits_per_month, ad_plans_per_month, price_bdt, sort_order)
values
  ('starter', 'Starter',  30, 1,  20,  1,  399, 1),
  ('growth',  'Growth',  100, 2,  60,  3, 1199, 2),
  ('pro',     'Pro',     300, 3, 150,  8, 2999, 3),
  ('scale',   'Scale',   800, 5, 400, 20, 7999, 4)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- shops: one per owner
-- ---------------------------------------------------------------------------

create table public.shops (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null unique references auth.users (id) on delete cascade,
  name           text not null check (char_length(btrim(name)) between 1 and 120),
  business_type  text,
  timezone       text not null default 'Asia/Dhaka',
  reply_language text not null default 'bn' check (reply_language in ('bn', 'en', 'both')),
  order_fields   jsonb not null default '["name","phone","address"]'::jsonb,
  price_policy   text not null default 'fixed',
  plan_id        text references public.plans (id),
  ai_state       text not null default 'off' check (ai_state in ('active', 'paused', 'limit_reached', 'off')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger shops_set_updated_at
  before update on public.shops
  for each row execute function public.set_updated_at();

alter table public.shops enable row level security;

create policy "shops: read own"
  on public.shops for select to authenticated
  using (owner_id = (select auth.uid()));

create policy "shops: create own"
  on public.shops for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy "shops: update own"
  on public.shops for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- No delete policy: deleting a shop wipes all of its data, so it goes through a server function.
revoke all on public.shops from anon, authenticated;
grant select on public.shops to authenticated;
grant insert (owner_id, name, business_type, timezone, reply_language, order_fields, price_policy)
  on public.shops to authenticated;
grant update (name, business_type, timezone, reply_language, order_fields, price_policy)
  on public.shops to authenticated;
-- plan_id and ai_state are deliberately not granted: only the server changes them.

-- Helper for the policies of later tables: does the signed-in user own this shop?
create function public.owns_shop(p_shop_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.shops s
     where s.id = p_shop_id
       and s.owner_id = (select auth.uid())
  );
$$;

revoke execute on function public.owns_shop(uuid) from public, anon;
grant execute on function public.owns_shop(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Storage buckets (private). Object paths start with the shop id: <shop_id>/<file>
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('item-images', 'item-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('invoices',    'invoices',    false, 10485760, array['application/pdf'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Product images (Phase 1): the shop owner reads and writes.
create policy "item images: owner read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'item-images'
    and exists (
      select 1 from public.shops s
       where s.id::text = (storage.foldername(name))[1]
         and s.owner_id = (select auth.uid())
    )
  );

create policy "item images: owner insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'item-images'
    and exists (
      select 1 from public.shops s
       where s.id::text = (storage.foldername(name))[1]
         and s.owner_id = (select auth.uid())
    )
  );

create policy "item images: owner update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'item-images'
    and exists (
      select 1 from public.shops s
       where s.id::text = (storage.foldername(name))[1]
         and s.owner_id = (select auth.uid())
    )
  )
  with check (
    bucket_id = 'item-images'
    and exists (
      select 1 from public.shops s
       where s.id::text = (storage.foldername(name))[1]
         and s.owner_id = (select auth.uid())
    )
  );

create policy "item images: owner delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'item-images'
    and exists (
      select 1 from public.shops s
       where s.id::text = (storage.foldername(name))[1]
         and s.owner_id = (select auth.uid())
    )
  );

-- Invoice PDFs (Phase 4): written by the server, readable by the owner.
create policy "invoices: owner read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'invoices'
    and exists (
      select 1 from public.shops s
       where s.id::text = (storage.foldername(name))[1]
         and s.owner_id = (select auth.uid())
    )
  );
