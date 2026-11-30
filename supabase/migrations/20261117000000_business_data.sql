-- Build AI - Phase 1: business data (shop profile, items, cost prices, knowledge base,
-- API keys, search). Everything is protected by Row Level Security.
--
-- Embedding vectors are 1024 numbers (vector(1024)). Changing the size later means a new migration.

create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------
-- Shop profile: fields collected during onboarding
-- ---------------------------------------------------------------------------

alter table public.shops
  add column delivery_charge numeric(10,2) not null default 0 check (delivery_charge >= 0),
  add column payment_methods text[] not null default '{}',
  add column office_hours jsonb;

grant insert (delivery_charge, payment_methods, office_hours) on public.shops to authenticated;
grant update (delivery_charge, payment_methods, office_hours) on public.shops to authenticated;

-- ---------------------------------------------------------------------------
-- items
-- ---------------------------------------------------------------------------

create table public.items (
  id                 uuid primary key default gen_random_uuid(),
  shop_id            uuid not null references public.shops (id) on delete cascade,
  name               text not null check (char_length(btrim(name)) between 1 and 200),
  type               text not null default 'product' check (type in ('product', 'service')),
  description        text,
  category           text,
  price              numeric(12,2) not null default 0 check (price >= 0),
  -- null means "stock is not tracked" (services, made-to-order items)
  stock              integer check (stock is null or stock >= 0),
  -- paths inside the private item-images bucket: <shop_id>/<item_id>/<file>
  images             text[] not null default '{}' check (cardinality(images) <= 5),
  attributes         jsonb not null default '{}'::jsonb check (jsonb_typeof(attributes) = 'object'),
  variants           jsonb not null default '[]'::jsonb check (jsonb_typeof(variants) = 'array'),
  source             text not null default 'app' check (source in ('app', 'csv', 'api')),
  external_id        text check (external_id is null or char_length(external_id) between 1 and 200),
  is_active          boolean not null default true,
  embedding          extensions.vector(1024),
  embedding_status   text not null default 'pending'
                       check (embedding_status in ('pending', 'ready', 'failed', 'disabled')),
  embedding_attempts smallint not null default 0,
  embedded_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  -- several rows may have no external id (null values are distinct)
  constraint items_shop_external_id_key unique (shop_id, external_id)
);

create index items_shop_updated_idx on public.items (shop_id, updated_at desc);
create index items_name_trgm_idx on public.items using gin (name extensions.gin_trgm_ops);
create index items_embedding_idx on public.items using hnsw (embedding extensions.vector_cosine_ops);
create index items_pending_idx on public.items (updated_at) where embedding_status = 'pending';

-- Any change to what the AI searches on marks the item for a new embedding.
-- Stock and price changes do not.
create function public.items_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    if (new.name, new.type, new.description, new.category, new.attributes, new.variants)
       is distinct from
       (old.name, old.type, old.description, old.category, old.attributes, old.variants) then
      new.embedding_status := 'pending';
      new.embedding_attempts := 0;
    end if;
  end if;
  return new;
end;
$$;

create trigger items_before_write
  before insert or update on public.items
  for each row execute function public.items_before_write();

alter table public.items enable row level security;

create policy "items: owner read"
  on public.items for select to authenticated
  using (public.owns_shop(shop_id));

create policy "items: owner insert"
  on public.items for insert to authenticated
  with check (public.owns_shop(shop_id));

create policy "items: owner update"
  on public.items for update to authenticated
  using (public.owns_shop(shop_id))
  with check (public.owns_shop(shop_id));

create policy "items: owner delete"
  on public.items for delete to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.items from anon, authenticated;
grant select, delete on public.items to authenticated;
-- The embedding columns are written only by the server.
grant insert (shop_id, name, type, description, category, price, stock, images, attributes,
              variants, source, external_id, is_active)
  on public.items to authenticated;
grant update (shop_id, name, type, description, category, price, stock, images, attributes,
              variants, source, external_id, is_active)
  on public.items to authenticated;

-- ---------------------------------------------------------------------------
-- items_private: cost price. The AI worker must never read this table.
-- ---------------------------------------------------------------------------

create table public.items_private (
  item_id    uuid primary key references public.items (id) on delete cascade,
  shop_id    uuid not null references public.shops (id) on delete cascade,
  cost_price numeric(12,2) check (cost_price is null or cost_price >= 0),
  updated_at timestamptz not null default now()
);

create function public.items_private_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger items_private_before_write
  before insert or update on public.items_private
  for each row execute function public.items_private_before_write();

alter table public.items_private enable row level security;

create policy "items_private: owner read"
  on public.items_private for select to authenticated
  using (public.owns_shop(shop_id));

create policy "items_private: owner insert"
  on public.items_private for insert to authenticated
  with check (
    public.owns_shop(shop_id)
    and exists (select 1 from public.items i where i.id = item_id and i.shop_id = items_private.shop_id)
  );

create policy "items_private: owner update"
  on public.items_private for update to authenticated
  using (public.owns_shop(shop_id))
  with check (
    public.owns_shop(shop_id)
    and exists (select 1 from public.items i where i.id = item_id and i.shop_id = items_private.shop_id)
  );

create policy "items_private: owner delete"
  on public.items_private for delete to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.items_private from anon, authenticated;
grant select, delete on public.items_private to authenticated;
grant insert (item_id, shop_id, cost_price) on public.items_private to authenticated;
grant update (item_id, shop_id, cost_price) on public.items_private to authenticated;

-- ---------------------------------------------------------------------------
-- knowledge: questions and answers the AI can use (FAQ, delivery and return policy, ...)
-- ---------------------------------------------------------------------------

create table public.knowledge (
  id                 uuid primary key default gen_random_uuid(),
  shop_id            uuid not null references public.shops (id) on delete cascade,
  question           text not null check (char_length(btrim(question)) between 1 and 500),
  answer             text not null check (char_length(btrim(answer)) between 1 and 4000),
  source             text not null default 'owner' check (source in ('owner', 'learned', 'import')),
  approved           boolean not null default true,
  embedding          extensions.vector(1024),
  embedding_status   text not null default 'pending'
                       check (embedding_status in ('pending', 'ready', 'failed', 'disabled')),
  embedding_attempts smallint not null default 0,
  embedded_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index knowledge_shop_updated_idx on public.knowledge (shop_id, updated_at desc);
create index knowledge_embedding_idx on public.knowledge using hnsw (embedding extensions.vector_cosine_ops);
create index knowledge_pending_idx on public.knowledge (updated_at) where embedding_status = 'pending';

create function public.knowledge_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    if (new.question, new.answer) is distinct from (old.question, old.answer) then
      new.embedding_status := 'pending';
      new.embedding_attempts := 0;
    end if;
  end if;
  return new;
end;
$$;

create trigger knowledge_before_write
  before insert or update on public.knowledge
  for each row execute function public.knowledge_before_write();

alter table public.knowledge enable row level security;

create policy "knowledge: owner read"
  on public.knowledge for select to authenticated
  using (public.owns_shop(shop_id));

create policy "knowledge: owner insert"
  on public.knowledge for insert to authenticated
  with check (public.owns_shop(shop_id));

create policy "knowledge: owner update"
  on public.knowledge for update to authenticated
  using (public.owns_shop(shop_id))
  with check (public.owns_shop(shop_id));

create policy "knowledge: owner delete"
  on public.knowledge for delete to authenticated
  using (public.owns_shop(shop_id));

revoke all on public.knowledge from anon, authenticated;
grant select, delete on public.knowledge to authenticated;
grant insert (shop_id, question, answer, source, approved) on public.knowledge to authenticated;
grant update (question, answer, approved) on public.knowledge to authenticated;

-- ---------------------------------------------------------------------------
-- shop_api_keys: keys for the public API. Only a hash is stored; the key is shown once.
-- ---------------------------------------------------------------------------

create table public.shop_api_keys (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid not null references public.shops (id) on delete cascade,
  name         text not null check (char_length(btrim(name)) between 1 and 80),
  key_prefix   text not null,
  key_hash     text not null unique,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

create index shop_api_keys_shop_idx on public.shop_api_keys (shop_id);

alter table public.shop_api_keys enable row level security;

create policy "api keys: owner read"
  on public.shop_api_keys for select to authenticated
  using (public.owns_shop(shop_id));

create policy "api keys: owner insert"
  on public.shop_api_keys for insert to authenticated
  with check (public.owns_shop(shop_id));

create policy "api keys: owner revoke"
  on public.shop_api_keys for update to authenticated
  using (public.owns_shop(shop_id))
  with check (public.owns_shop(shop_id));

revoke all on public.shop_api_keys from anon, authenticated;
-- key_hash is deliberately not readable from the app.
grant select (id, shop_id, name, key_prefix, created_at, last_used_at, revoked_at)
  on public.shop_api_keys to authenticated;
grant insert (shop_id, name, key_prefix, key_hash) on public.shop_api_keys to authenticated;
grant update (revoked_at) on public.shop_api_keys to authenticated;

-- ---------------------------------------------------------------------------
-- Bulk import and stock update. One function serves the CSV import in the app (runs as the
-- signed-in owner, so RLS applies) and the public API (runs as service_role for the shop that
-- owns the API key).
--
-- Rows are partial on update: a field that is absent from a row is left unchanged.
-- "name" is required because Postgres checks the new row before it resolves the conflict.
-- ---------------------------------------------------------------------------

create function public.import_items(
  p_shop_id uuid,
  p_rows    jsonb,
  p_source  text default 'csv'
)
returns jsonb
language plpgsql
security invoker
set search_path = public, extensions
as $$
declare
  r          record;
  v_id       uuid;
  v_inserted boolean;
  v_created  integer := 0;
  v_updated  integer := 0;
  v_errors   jsonb := '[]'::jsonb;
begin
  if p_source not in ('csv', 'api') then
    raise exception 'invalid source';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'rows must be an array';
  end if;
  if jsonb_array_length(p_rows) > 500 then
    raise exception 'at most 500 rows per call';
  end if;

  for r in
    select e.value as j, e.ordinality::integer as row_no
      from jsonb_array_elements(p_rows) with ordinality as e(value, ordinality)
  loop
    begin
      insert into public.items as it
        (shop_id, name, type, description, category, price, stock, is_active,
         external_id, source, attributes, variants)
      values (
        p_shop_id,
        r.j ->> 'name',
        coalesce(r.j ->> 'type', 'product'),
        r.j ->> 'description',
        r.j ->> 'category',
        coalesce((r.j ->> 'price')::numeric, 0),
        (r.j ->> 'stock')::integer,
        coalesce((r.j ->> 'is_active')::boolean, true),
        nullif(r.j ->> 'external_id', ''),
        p_source,
        coalesce(r.j -> 'attributes', '{}'::jsonb),
        coalesce(r.j -> 'variants', '[]'::jsonb)
      )
      on conflict (shop_id, external_id) do update set
        name        = case when r.j ? 'name'        then excluded.name        else it.name end,
        type        = case when r.j ? 'type'        then excluded.type        else it.type end,
        description = case when r.j ? 'description' then excluded.description else it.description end,
        category    = case when r.j ? 'category'    then excluded.category    else it.category end,
        price       = case when r.j ? 'price'       then excluded.price       else it.price end,
        stock       = case when r.j ? 'stock'       then excluded.stock       else it.stock end,
        is_active   = case when r.j ? 'is_active'   then excluded.is_active   else it.is_active end,
        attributes  = case when r.j ? 'attributes'  then excluded.attributes  else it.attributes end,
        variants    = case when r.j ? 'variants'    then excluded.variants    else it.variants end
      returning it.id, (it.xmax = 0) into v_id, v_inserted;

      if r.j ? 'cost_price' then
        insert into public.items_private (item_id, shop_id, cost_price)
        values (v_id, p_shop_id, (r.j ->> 'cost_price')::numeric)
        on conflict (item_id) do update set cost_price = excluded.cost_price;
      end if;

      if v_inserted then
        v_created := v_created + 1;
      else
        v_updated := v_updated + 1;
      end if;
    exception when others then
      v_errors := v_errors || jsonb_build_array(
        jsonb_build_object('row', r.row_no, 'message', sqlerrm)
      );
    end;
  end loop;

  return jsonb_build_object('created', v_created, 'updated', v_updated, 'errors', v_errors);
end;
$$;

revoke execute on function public.import_items(uuid, jsonb, text) from public, anon;
grant execute on function public.import_items(uuid, jsonb, text) to authenticated, service_role;

-- Stock (and optionally price) update by external id, for the public API and inbound webhook.
create function public.update_stock(
  p_shop_id uuid,
  p_updates jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public, extensions
as $$
declare
  r         record;
  v_count   integer;
  v_updated integer := 0;
  v_errors  jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_updates) is distinct from 'array' then
    raise exception 'updates must be an array';
  end if;
  if jsonb_array_length(p_updates) > 500 then
    raise exception 'at most 500 updates per call';
  end if;

  for r in
    select e.value as j, e.ordinality::integer as row_no
      from jsonb_array_elements(p_updates) with ordinality as e(value, ordinality)
  loop
    begin
      update public.items it
         set stock = case when r.j ? 'stock' then (r.j ->> 'stock')::integer else it.stock end,
             price = case when r.j ? 'price' then (r.j ->> 'price')::numeric else it.price end
       where it.shop_id = p_shop_id
         and it.external_id = r.j ->> 'external_id';
      get diagnostics v_count = row_count;
      if v_count = 0 then
        v_errors := v_errors || jsonb_build_array(
          jsonb_build_object('row', r.row_no, 'message', 'no item with this external_id')
        );
      else
        v_updated := v_updated + v_count;
      end if;
    exception when others then
      v_errors := v_errors || jsonb_build_array(
        jsonb_build_object('row', r.row_no, 'message', sqlerrm)
      );
    end;
  end loop;

  return jsonb_build_object('updated', v_updated, 'errors', v_errors);
end;
$$;

revoke execute on function public.update_stock(uuid, jsonb) from public, anon;
grant execute on function public.update_stock(uuid, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Search. Never returns cost price or embeddings.
-- Without a query embedding it matches on name and category (typo tolerant).
-- With one it also ranks by meaning. The AI applies its own score threshold.
-- ---------------------------------------------------------------------------

create function public.search_items(
  p_shop_id         uuid,
  p_query           text,
  p_query_embedding extensions.vector(1024) default null,
  p_limit           integer default 10
)
returns table (
  id       uuid,
  name     text,
  type     text,
  category text,
  price    numeric,
  stock    integer,
  images   text[],
  score    real
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select i.id, i.name, i.type, i.category, i.price, i.stock, i.images,
         greatest(
           similarity(i.name, p_query),
           case when i.name ilike '%' || p_query || '%'
                  or coalesce(i.category, '') ilike '%' || p_query || '%'
                then 0.6 else 0 end,
           coalesce(1 - (i.embedding <=> p_query_embedding), 0)
         )::real as score
    from public.items i
   where i.shop_id = p_shop_id
     and i.is_active
     and (
       i.name ilike '%' || p_query || '%'
       or coalesce(i.category, '') ilike '%' || p_query || '%'
       or similarity(i.name, p_query) > 0.2
       or (p_query_embedding is not null and i.embedding is not null)
     )
   order by score desc, i.name
   limit least(greatest(p_limit, 1), 50);
$$;

revoke execute on function public.search_items(uuid, text, extensions.vector, integer) from public, anon;
grant execute on function public.search_items(uuid, text, extensions.vector, integer) to authenticated, service_role;

create function public.search_knowledge(
  p_shop_id         uuid,
  p_query           text,
  p_query_embedding extensions.vector(1024) default null,
  p_limit           integer default 5
)
returns table (
  id       uuid,
  question text,
  answer   text,
  score    real
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select k.id, k.question, k.answer,
         greatest(
           similarity(k.question, p_query),
           case when k.question ilike '%' || p_query || '%' then 0.6 else 0 end,
           coalesce(1 - (k.embedding <=> p_query_embedding), 0)
         )::real as score
    from public.knowledge k
   where k.shop_id = p_shop_id
     and k.approved
     and (
       k.question ilike '%' || p_query || '%'
       or similarity(k.question, p_query) > 0.2
       or (p_query_embedding is not null and k.embedding is not null)
     )
   order by score desc
   limit least(greatest(p_limit, 1), 20);
$$;

revoke execute on function public.search_knowledge(uuid, text, extensions.vector, integer) from public, anon;
grant execute on function public.search_knowledge(uuid, text, extensions.vector, integer) to authenticated, service_role;
