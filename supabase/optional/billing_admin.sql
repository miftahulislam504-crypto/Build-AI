-- Phase 11: one-time setup for the operator. Run each block in the Supabase SQL editor.

-- 1. Make yourself an admin (the Admin entry then shows on the More screen after you sign in again).
--    Use the email of the account you sign in with.
insert into public.admins (user_id, note)
select id, 'operator' from auth.users where email = 'you@example.com'
on conflict (user_id) do nothing;

-- 2. Open payments. This can also be done in the app (More, Admin, Plans and payments), but the first time
--    the quickest way is here. Put your own bKash number. send_money = a personal or agent number,
--    payment = a bKash merchant number.
update public.billing_settings
   set bkash_number = '01XXXXXXXXX',
       bkash_kind = 'send_money',
       instructions = 'Your payment is checked within a few hours. Keep the bKash message until it is approved.',
       enabled = true
 where id = 1;

-- 3. Give a shop a plan by hand (for example a 7 day trial). The AI agent is switched on too.
--    select public.billing_grant_plan('<shop id>', 'growth', 7, 'admin', null, 'trial', null);

-- 4. Check that plans end on time: this lists the scheduled job (it is added by the migration when pg_cron
--    is switched on; see billing_cron.sql if the list is empty).
select jobname, schedule, active from cron.job where jobname like 'billing%';

-- 5. Shops that have a plan with no end date (given by hand before billing existed). They never run out.
--    Give them an end date if they should.
select id, name, plan_id from public.shops where plan_id is not null and plan_expires_at is null;
