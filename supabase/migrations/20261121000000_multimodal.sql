-- Phase 5: pictures and voice messages.
--
-- The webhook now keeps the download link of each picture and voice message until the worker has
-- processed the event. Meta's links expire after a short time, so they are only useful to the worker
-- that picks the event up right away. They are emptied when the event is finished (done, skipped or
-- failed), the same way the message text is. Nothing else changes in the database: the matching
-- reads the existing items.images paths and the private item-images bucket.

alter table public.channel_events
  add column attachments jsonb not null default '[]'::jsonb;

alter table public.channel_events
  add constraint channel_events_attachments_is_array check (jsonb_typeof(attachments) = 'array');

comment on column public.channel_events.attachments is
  'Phase 5: [{"type":"image|audio|...","url":"https://..."}]. Meta download links; cleared when the event is finished.';
