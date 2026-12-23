-- S3 (strengthening plan, Release 3, workstream B1): the AI item search also returns when the item was last changed,
-- so the AI can tell a stock number that was set this morning from one nobody touched for months.
-- The body is the one from 20261118000000_ai_core.sql; only the marked column is new. The columns of a function
-- cannot be changed in place, so it is dropped and made again. Server only, as before. It never returns cost price.
drop function public.ai_search_items(uuid, text, extensions.vector, integer);

create function public.ai_search_items(
  p_shop_id         uuid,
  p_query           text,
  p_query_embedding extensions.vector(1024) default null,
  p_limit           integer default 8
)
returns table (
  id          uuid,
  name        text,
  type        text,
  category    text,
  description text,
  price       numeric,
  stock       integer,
  variants    jsonb,
  attributes  jsonb,
  has_images  boolean,
  score       real,
  updated_at  timestamptz   -- new in S3
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select i.id, i.name, i.type, i.category, i.description, i.price, i.stock,
         i.variants, i.attributes, cardinality(i.images) > 0 as has_images,
         greatest(
           similarity(i.name, p_query),
           case when i.name ilike '%' || p_query || '%'
                  or coalesce(i.category, '') ilike '%' || p_query || '%'
                  or coalesce(i.description, '') ilike '%' || p_query || '%'
                then 0.6 else 0 end,
           coalesce(1 - (i.embedding <=> p_query_embedding), 0)
         )::real as score,
         i.updated_at
    from public.items i
   where i.shop_id = p_shop_id
     and i.is_active
     and (
       i.name ilike '%' || p_query || '%'
       or coalesce(i.category, '') ilike '%' || p_query || '%'
       or coalesce(i.description, '') ilike '%' || p_query || '%'
       or similarity(i.name, p_query) > 0.2
       or (p_query_embedding is not null and i.embedding is not null)
     )
   order by score desc, i.name
   limit least(greatest(p_limit, 1), 20);
$$;

revoke execute on function public.ai_search_items(uuid, text, extensions.vector, integer) from public, anon, authenticated;
grant execute on function public.ai_search_items(uuid, text, extensions.vector, integer) to service_role;
