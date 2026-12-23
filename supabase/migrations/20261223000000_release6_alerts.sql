-- Release 6 (I2): alerts that ops_health does not have. Read by the ops-health function. Counts only, no customer data.
create function public.ops_health_extra()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'severity', severity, 'count', n, 'detail', detail)), '[]'::jsonb)
  from (
    select 'channel_needs_reconnect' as code, 'warning' as severity, count(*) as n,
           'Channel(s) need reconnecting; customers get no AI reply there. See docs/runbooks/meta-outage.md.' as detail
      from public.channels where status = 'needs_reconnect'
    union all
    select 'courier_tracking_failing', 'warning', count(*),
           'Parcel(s) failed 5 or more tracking checks in a row. See docs/runbooks/courier-booking.md.'
      from public.orders where status = 'in_transit' and courier_sync_failures >= 5
  ) p
  where n > 0
$$;

revoke execute on function public.ops_health_extra() from public, anon, authenticated;
grant  execute on function public.ops_health_extra() to service_role;
