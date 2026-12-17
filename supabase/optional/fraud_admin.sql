-- EZ Sales AI - fraud network: things the operator does in the SQL editor until the Admin screen exists
-- (Phase 11). Run the statements one at a time. Nothing here is run automatically.
-- The SQL editor runs as the database owner, so it can call the server-only fraud_* functions.

-- 1. Load the orders that were delivered, cancelled or returned before the network existed.
--    Safe to run again. If the answer says "more": true, run it again.
select public.fraud_backfill_orders();

-- 2. Is the hash key in place? (Must be true.)
select public.fraud_ready();

-- 3. Open reports, oldest first. "source" is shop (an owner reported) or customer (the number was
--    proved with an SMS code). The phone is only a hash: to find the reports for a number the
--    customer or owner gives you, hash it the same way:
select a.id, a.created_at, a.source, a.verified, a.message, a.contact
  from public.fraud_appeals a
 where a.status = 'open'
 order by a.created_at;

select a.id, a.created_at, a.source, a.verified, a.status, a.message, a.contact
  from public.fraud_appeals a
 where a.phone_hash = public.fraud_phone_hash('01712345678')   -- put the number here
 order by a.created_at desc;

-- 4. What the network holds for that number (numbers only), and who may be behind it is NOT stored.
select public.fraud_check('01712345678');

-- 5. An appeal is upheld: clear the number's record (totals go to zero, stored events stay, marked
--    cleared, so the back-fill cannot load them again) and close the appeal.
select public.fraud_clear_phone('01712345678');
select public.fraud_resolve_appeal('00000000-0000-0000-0000-000000000000', 'resolved', 'Record cleared after checking.');

-- 6. An appeal is not upheld: close it with a note.
select public.fraud_resolve_appeal('00000000-0000-0000-0000-000000000000', 'rejected', 'Orders were real.');

-- 7. Settings (one row). Examples:
--    flag only when two different shops reported (the plan's alternative rule; also the best defence
--    against two shops flagging a number together):
-- update public.fraud_settings set flag_min_sellers = 2, updated_at = now() where id = 1;
--    turn the new-reporter gate off (for testing with one shop) or change how many delivered
--    parcels a shop needs before its cancelled and returned reports count:
-- update public.fraud_settings set reporter_min_delivered = 0, updated_at = now() where id = 1;
--    turn returned parcels off as a reason to flag:
-- update public.fraud_settings set flag_counts_returned = false, updated_at = now() where id = 1;
select * from public.fraud_settings;

-- 8. How the reports were counted: how many events a limit stopped, by reason.
select skipped_reason, count(*) from public.fraud_events where not counted group by skipped_reason;
