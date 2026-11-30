-- Build AI - Phase 6: WhatsApp channel.
--
-- WhatsApp numbers use the same tables as Facebook Pages (channels, channel_secrets, channel_events,
-- conversations). This migration adds only what is new:
--  * channels: the WhatsApp Business account, the shown number, the mode (ads only / ads and direct),
--    the display name status and whether the number also runs in the WhatsApp Business app (coexistence)
--  * channel_secrets: the two-step verification PIN set when the number is registered (encrypted)
--  * oauth_states: the kind of login (Facebook or WhatsApp signup) and the channel the signup produced
--  * conversations: the ad the customer came from and the free entry point window of Meta
--  * wa_usage: how many service messages a number sent this month (for the free-limit guard)
--  * channel_due_reminders: now also returns WhatsApp chats
--
-- Rules carried over: Row Level Security on every table, tokens only in server-only tables.

-- ---------------------------------------------------------------------------
-- channels
-- ---------------------------------------------------------------------------

alter table public.channels
  add column waba_id         text check (waba_id is null or char_length(waba_id) between 1 and 64),
  -- The number as people know it, for the owner's screen (for example "+880 1XXX-XXXXXX").
  add column display_phone   text check (display_phone is null or char_length(display_phone) <= 40),
  -- ads_only: only chats that start from a Click-to-WhatsApp ad or a Page button, while Meta's free
  --           window is open. ads_and_direct: customers who message the number directly as well.
  add column wa_mode         text not null default 'ads_only' check (wa_mode in ('ads_only', 'ads_and_direct')),
  -- Meta's display name review: approved, pending, declined, expired, none, or null when unknown.
  add column name_status     text check (name_status is null or char_length(name_status) <= 40),
  add column wa_coexistence  boolean not null default false;

create index channels_waba_idx on public.channels (waba_id) where waba_id is not null;

grant select (waba_id, display_phone, wa_mode, name_status, wa_coexistence)
  on public.channels to authenticated;

alter table public.channel_secrets
  add column pin_ciphertext text;

-- ---------------------------------------------------------------------------
-- oauth_states: Facebook login or WhatsApp signup
-- ---------------------------------------------------------------------------

alter table public.oauth_states
  add column kind              text not null default 'facebook' check (kind in ('facebook', 'whatsapp')),
  add column result_channel_id uuid references public.channels (id) on delete set null;

-- ---------------------------------------------------------------------------
-- conversations: the ad a chat came from and Meta's free entry point window
-- ---------------------------------------------------------------------------

alter table public.conversations
  -- {source_type, source_id, source_url, headline, ctwa_clid} of the first message from an ad. No customer content.
  add column ad_ref          jsonb check (ad_ref is null or jsonb_typeof(ad_ref) = 'object'),
  -- The message that came from the ad, when the free window may have started.
  add column fep_started_at  timestamptz,
  -- When the free window ends (start + the window length from the settings).
  add column fep_expires_at  timestamptz,
  -- When we answered inside 24 hours of the start. Without that answer Meta never opens the window.
  add column fep_replied_at  timestamptz;

-- ---------------------------------------------------------------------------
-- wa_usage: service messages per number and month (UTC month, "2026-11")
-- ---------------------------------------------------------------------------

create table public.wa_usage (
  channel_id       uuid not null references public.channels (id) on delete cascade,
  month            text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  -- Messages we sent outside a free entry point window. They may count against Meta's free allowance.
  service_sent     integer not null default 0 check (service_sent >= 0),
  -- Messages Meta reported back as billable. One is enough to know the free allowance is used up.
  billed_seen      integer not null default 0 check (billed_seen >= 0),
  near_notified    boolean not null default false,
  stopped_notified boolean not null default false,
  updated_at       timestamptz not null default now(),
  primary key (channel_id, month)
);

alter table public.wa_usage enable row level security;
revoke all on public.wa_usage from anon, authenticated;

-- Adds to the counters (creating the month's row when needed) and returns the new row.
create function public.wa_usage_add(p_channel_id uuid, p_month text, p_sent integer default 0, p_billed integer default 0)
returns setof public.wa_usage
language sql
security invoker
set search_path = public
as $$
  insert into public.wa_usage as u (channel_id, month, service_sent, billed_seen)
  values (p_channel_id, p_month, greatest(p_sent, 0), greatest(p_billed, 0))
  on conflict (channel_id, month) do update
    set service_sent = u.service_sent + greatest(p_sent, 0),
        billed_seen  = u.billed_seen + greatest(p_billed, 0),
        updated_at   = now()
  returning u.*;
$$;

-- Marks a notice ("near" or "stopped") as sent. Returns true only the first time, so the owner is told once.
create function public.wa_usage_mark_notice(p_channel_id uuid, p_month text, p_kind text)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  changed integer;
begin
  if p_kind not in ('near', 'stopped') then
    raise exception 'unknown notice kind';
  end if;
  insert into public.wa_usage (channel_id, month) values (p_channel_id, p_month)
  on conflict (channel_id, month) do nothing;
  if p_kind = 'near' then
    update public.wa_usage set near_notified = true, updated_at = now()
     where channel_id = p_channel_id and month = p_month and not near_notified;
  else
    update public.wa_usage set stopped_notified = true, updated_at = now()
     where channel_id = p_channel_id and month = p_month and not stopped_notified;
  end if;
  get diagnostics changed = row_count;
  return changed > 0;
end;
$$;

revoke execute on function public.wa_usage_add(uuid, text, integer, integer) from public, anon, authenticated;
revoke execute on function public.wa_usage_mark_notice(uuid, text, text) from public, anon, authenticated;
grant execute on function public.wa_usage_add(uuid, text, integer, integer) to service_role;
grant execute on function public.wa_usage_mark_notice(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Reminders for half-finished orders now cover WhatsApp chats too. The worker still checks night
-- time, the plan limit, the 24 hour window and (for WhatsApp) the mode and the free window.
-- ---------------------------------------------------------------------------

create or replace function public.channel_due_reminders(p_now timestamptz default now(), p_limit integer default 50)
returns table (conversation_id uuid, channel_id uuid, shop_id uuid)
language sql
stable
security invoker
set search_path = public
as $$
  select c.id, c.channel_id, c.shop_id
    from public.conversations c
    join public.channels ch on ch.id = c.channel_id
   where ch.type in ('messenger', 'whatsapp')
     and c.channel = ch.type
     and ch.status = 'connected'
     and ch.reminder_delay_minutes is not null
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

revoke execute on function public.channel_due_reminders(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.channel_due_reminders(timestamptz, integer) to service_role;
