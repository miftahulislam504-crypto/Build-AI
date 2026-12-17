alter table public.conversations add column summary text, add column summary_upto timestamptz;

create table public.ai_budget_alerts (key text primary key, sent_at timestamptz not null default now());
alter table public.ai_budget_alerts enable row level security;
revoke all on public.ai_budget_alerts from anon, authenticated;

create function public.ai_tokens_since(p_since timestamptz) returns bigint
language sql stable set search_path = public as
$$ select coalesce(sum(input_tokens + output_tokens), 0)::bigint from public.ai_runs where created_at >= p_since $$;
revoke execute on function public.ai_tokens_since(timestamptz) from public, anon, authenticated;
grant execute on function public.ai_tokens_since(timestamptz) to service_role;
