-- Build AI - Phase 3: Messenger channel.
--
-- Adds what a real Facebook Page needs: the connected channel with its controls (pause, schedule,
-- silence time, reminder), the encrypted Page token (server only), the queue of incoming events
-- (replaces Cloud Tasks from the original plan), the short-lived state of the Facebook login, and
-- the record of Meta data-deletion requests.
--
-- Rules carried over:
--  * Row Level Security on every table. The app can read its own channels; everything else is
--    written by Edge Functions (service_role).
--  * The Page access token is stored encrypted (AES-256-GCM, key in a function secret) in a table
--    that no app user can read. It is never in a table the app can select from.
--  * The AI code still never reads the cost-price table.

-- ---------------------------------------------------------------------------
-- channels: one connected Facebook Page (WhatsApp numbers use the same table in Phase 6)
-- ---------------------------------------------------------------------------

create table public.channels (
  id                     uuid primary key default gen_random_uuid(),
  shop_id                uuid not null references public.shops (id) on delete cascade,
  type                   text not null check (type in ('messenger', 'whatsapp')),
  -- Facebook Page id (WhatsApp: phone number id)
  external_id            text not null check (char_length(external_id) between 1 and 64),
  name                   text not null check (char_length(name) between 1 and 200),
  status                 text not null default 'connected'
                           check (status in ('connected', 'needs_reconnect', 'disconnected')),
  -- Pause. "paused" means until the owner turns it on again; pause_until is a timed pause.
  paused                 boolean not null default false,
  pause_until            timestamptz,
  -- Weekly schedule in Asia/Dhaka: null = always on, otherwise a list of
  -- {"day": 0-6 (0 = Sunday), "from": "HH:MM", "to": "HH:MM"} windows. Outside every window the AI is off.
  schedule               jsonb check (schedule is null or jsonb_typeof(schedule) = 'array'),
  -- After the owner writes by hand in the Page inbox, the AI stays quiet in that chat this long.
  silence_minutes        integer not null default 30 check (silence_minutes between 1 and 1440),
  -- Reminder for half-finished orders. Null = off (default).
  reminder_delay_minutes integer check (reminder_delay_minutes is null or reminder_delay_minutes between 15 and 720),
  -- Facebook user (app-scoped id) who connected the Page. Used to answer Meta's data-deletion call.
  fb_user_id             text,
  last_error             text,
  last_error_at          timestamptz,
  connected_at           timestamptz not null default now(),
  disconnected_at        timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

-- A Page can be connected to one shop at a time. A disconnected row does not block anybody.
create unique index channels_active_external_key
  on public.channels (type, external_id)
  where status <> 'disconnected';
create index channels_shop_idx on public.channels (shop_id);
create index channels_fb_user_idx on public.channels (fb_user_id) where fb_user_id is not null;

create trigger channels_set_updated_at
  before update on public.channels
  for each row execute function public.set_updated_at();

alter table public.channels enable row level security;

create policy "channels: owner read"
  on public.channels for select to authenticated
  using (public.owns_shop(shop_id));

-- Column-level grant: fb_user_id stays server-side. The app selects these columns by name.
revoke all on public.channels from anon, authenticated;
grant select (id, shop_id, type, external_id, name, status, paused, pause_until, schedule,
              silence_minutes, reminder_delay_minutes, last_error, last_error_at, connected_at,
              disconnected_at, created_at)
  on public.channels to authenticated;

-- ---------------------------------------------------------------------------
-- channel_secrets: the encrypted Page access token. No policies, no grants: server only.
-- ---------------------------------------------------------------------------

create table public.channel_secrets (
  channel_id  uuid primary key references public.channels (id) on delete cascade,
  -- "v1.<iv>.<ciphertext>" (base64url), AES-256-GCM
  ciphertext  text not null,
  updated_at  timestamptz not null default now()
);

alter table public.channel_secrets enable row level security;
revoke all on public.channel_secrets from anon, authenticated;

-- ---------------------------------------------------------------------------
-- conversations: link to the channel, one reminder at most
-- ---------------------------------------------------------------------------

alter table public.conversations
  add column channel_id uuid references public.channels (id) on delete cascade,
  add column reminder_sent_at timestamptz;

-- Page-scoped ids are only unique inside one Page, so uniqueness is per channel.
drop index public.conversations_channel_customer_key;
create unique index conversations_channel_customer_key
  on public.conversations (channel_id, customer_ref)
  where channel_id is not null and customer_ref is not null;

alter table public.conversations
  add constraint conversations_real_channel_has_channel_id
  check (channel = 'playground' or channel_id is not null);

create index conversations_channel_idx on public.conversations (channel_id, last_customer_msg_at desc);

-- The owner blocks or unblocks a customer through the channels Edge Function, not directly.

-- ---------------------------------------------------------------------------
-- channel_events: webhook inbox. One row per incoming customer message. Dedupes Meta's retries and
-- lets a worker pick up several quick messages from one customer together.
-- ---------------------------------------------------------------------------

create table public.channel_events (
  id              uuid primary key default gen_random_uuid(),
  channel_id      uuid not null references public.channels (id) on delete cascade,
  shop_id         uuid not null references public.shops (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  -- Messenger message id (mid) or postback key: the dedupe key
  external_id     text not null check (char_length(external_id) between 1 and 300),
  -- echo = the owner wrote by hand in the Page inbox (stored only to dedupe Meta's retries)
  kind            text not null check (kind in ('text', 'attachment', 'postback', 'echo')),
  -- Cleared once the event is processed: the message itself lives in public.messages.
  text            text check (text is null or char_length(text) <= 4000),
  attachment_types text[] not null default '{}',
  event_time      timestamptz,
  status          text not null default 'pending'
                    check (status in ('pending', 'processing', 'done', 'skipped', 'failed')),
  attempts        integer not null default 0,
  claim_token     uuid,
  claimed_at      timestamptz,
  last_error      text,
  created_at      timestamptz not null default now(),
  processed_at    timestamptz
);

create unique index channel_events_dedupe_key on public.channel_events (channel_id, external_id);
create index channel_events_open_idx
  on public.channel_events (conversation_id, created_at)
  where status in ('pending', 'processing');
create index channel_events_done_idx on public.channel_events (processed_at) where status in ('done', 'skipped', 'failed');

alter table public.channel_events enable row level security;
revoke all on public.channel_events from anon, authenticated;

-- Takes every waiting event of one conversation (and events whose worker died) for processing.
create function public.channel_claim_events(p_conversation_id uuid, p_stale_seconds integer default 120)
returns setof public.channel_events
language sql
security invoker
set search_path = public
as $$
  with token as (select gen_random_uuid() as value)
  update public.channel_events e
     set status = 'processing',
         claim_token = (select value from token),
         claimed_at = now(),
         attempts = e.attempts + 1
   where e.conversation_id = p_conversation_id
     and (
       e.status = 'pending'
       or (e.status = 'processing' and e.claimed_at < now() - make_interval(secs => greatest(p_stale_seconds, 10)))
     )
  returning e.*;
$$;

-- Conversations that have waiting events but no worker on them (a worker died or was busy).
create function public.channel_stuck_conversations(p_older_than_seconds integer default 20, p_limit integer default 50)
returns table (conversation_id uuid)
language sql
stable
security invoker
set search_path = public
as $$
  select e.conversation_id
    from public.channel_events e
   where (
           e.status = 'pending'
           or (e.status = 'processing' and e.claimed_at < now() - interval '2 minutes')
         )
     and e.created_at < now() - make_interval(secs => greatest(p_older_than_seconds, 5))
     and e.attempts < 3
   group by e.conversation_id
   order by min(e.created_at)
   limit least(greatest(p_limit, 1), 200);
$$;

-- Half-finished orders whose reminder is due. The worker checks the remaining rules (night time,
-- plan limit, last message from the AI) before it sends.
create function public.channel_due_reminders(p_now timestamptz default now(), p_limit integer default 50)
returns table (conversation_id uuid, channel_id uuid, shop_id uuid)
language sql
stable
security invoker
set search_path = public
as $$
  select c.id, c.channel_id, c.shop_id
    from public.conversations c
    join public.channels ch on ch.id = c.channel_id
   where ch.type = 'messenger'
     and ch.status = 'connected'
     and ch.reminder_delay_minutes is not null
     and c.channel = 'messenger'
     and c.state = 'open'
     and not c.blocked
     and c.reminder_sent_at is null
     and c.last_customer_msg_at is not null
     and c.last_customer_msg_at + make_interval(mins => ch.reminder_delay_minutes) <= p_now
     and c.last_customer_msg_at + interval '23 hours 30 minutes' > p_now
     and jsonb_array_length(coalesce(c.order_draft -> 'lines', '[]'::jsonb)) > 0
     and (c.silent_until is null or c.silent_until <= p_now)
     and not exists (
       select 1 from public.owner_questions q
        where q.conversation_id = c.id and q.status = 'open'
     )
   order by c.last_customer_msg_at
   limit least(greatest(p_limit, 1), 200);
$$;

revoke execute on function public.channel_claim_events(uuid, integer) from public, anon, authenticated;
revoke execute on function public.channel_stuck_conversations(integer, integer) from public, anon, authenticated;
revoke execute on function public.channel_due_reminders(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.channel_claim_events(uuid, integer) to service_role;
grant execute on function public.channel_stuck_conversations(integer, integer) to service_role;
grant execute on function public.channel_due_reminders(timestamptz, integer) to service_role;

-- ---------------------------------------------------------------------------
-- oauth_states: the Facebook login in progress. Server only. The Page tokens it collects are
-- encrypted and deleted when the owner picks a Page (or after 15 minutes).
-- ---------------------------------------------------------------------------

create table public.oauth_states (
  id               uuid primary key default gen_random_uuid(),
  -- The unguessable value sent to Facebook as "state" and checked when Facebook calls back.
  nonce            text not null unique,
  shop_id          uuid not null references public.shops (id) on delete cascade,
  status           text not null default 'waiting' check (status in ('waiting', 'ready', 'error')),
  error            text,
  fb_user_id       text,
  -- encrypted JSON: [{"id", "name", "access_token"}]
  pages_ciphertext text,
  expires_at       timestamptz not null default (now() + interval '15 minutes'),
  created_at       timestamptz not null default now()
);

create index oauth_states_expires_idx on public.oauth_states (expires_at);

alter table public.oauth_states enable row level security;
revoke all on public.oauth_states from anon, authenticated;

-- ---------------------------------------------------------------------------
-- meta_deletion_requests: answers to Meta's "Data Deletion Request Callback". Server only.
-- ---------------------------------------------------------------------------

create table public.meta_deletion_requests (
  code          text primary key,
  kind          text not null default 'deletion' check (kind in ('deletion', 'deauthorize')),
  channels_removed integer not null default 0,
  created_at    timestamptz not null default now()
);

alter table public.meta_deletion_requests enable row level security;
revoke all on public.meta_deletion_requests from anon, authenticated;
