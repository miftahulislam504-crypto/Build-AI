# Phase 11 - Billing and Launch

Status: **code written, never run against a database, bKash, Supabase, Vercel, Google Play or Flutter.** The TypeScript part is tested (**46 new tests, 703 in all, all pass**, `tsc --strict` with `noUnusedLocals` is clean for the shared code; all seven CI check scripts pass). The migration, the four Edge Functions, the billing page, the Flutter screens, the release workflow and the signing patch have never run. The Dart was written without a compiler or `flutter analyze` (none is installed here), as in every phase before.

## What you decided, and what I did with it

- **Payment gateway: bKash with the transaction ID (TrxID).** No bKash API, no merchant agreement needed. The owner sends money to your bKash number, then types the TrxID and the number they sent from on the billing page.
- **Plans and packs: already in the plan (M13).** The prices are the draft ones (Starter 399, Growth 1,199, Pro 2,999, Scale 7,999; packs 300 for 299, 1,000 for 999, 3,000 for 2,799). You can change every price and limit in the Admin screen. The two screenshots you sent show another product's plans (Slate, Graphite, Obsidian, Diamond): I used only their **layout** for the "All plans, side by side" table (black header, one column per plan, the feature names stay while it scrolls, zebra rows), with EZ Sales AI's own plans and **black checkmarks instead of red** (the plan allows black, white and grey only).

## What was built

**1. Paying (the billing page)** - `platform_overrides/web/billing.html`, served next to the web app (`https://<your-vercel-app>/billing.html`). Signs in with the same account as the app (email and password, or Google), shows the current plan, the end date and the extra messages left, the plans side by side, the extra message packs and the owner's payments with their state. Choosing a plan or pack shows how to pay (the bKash number with a Copy button, the exact amount) and a form for the **TrxID** and the **number sent from**. English only (the plan's UI language). **The app has no buy button and no link to this page** (store payment rules; `tools/check_billing.py` fails if the Dart code mentions `billing.html`). Settings in the app only says what the plan is and when it ends, and "manage on the website".

**2. How a payment becomes a plan** - database functions in `supabase/migrations/20261129000000_billing.sql`, called by the `billing` Edge Function:

- The owner never sends a price; `billing_submit_payment` reads it from `plans` or `message_packs`. A TrxID counts once (a rejected one can be used again). Limits per shop: 10 submissions a day, 3 waiting at once (changeable).
- Approving one payment is **one locked step** (`billing_approve_payment`): it gives the plan or adds the messages, marks the payment approved, and a second approve changes nothing. Giving a plan wakes the AI (`ai_state` becomes `active` from `off` or `limit_reached`); adding messages wakes it from `limit_reached`. That is the "buy and the AI runs again at once" of the plan.
- **Two ways to approve.** (a) You, in the Admin screen (More, Admin, Payments): check the TrxID in your bKash app, tap Approve or Reject (a reason). (b) **Your phone forwards the bKash "You have received Tk ..." text message** to the `payment-webhook` function (an SMS forwarding app that can call a URL, with the secret `BILLING_WEBHOOK_SECRET`). The message is parsed (TrxID, amount, sender, time) and stored once; when it matches a payment (same TrxID, amount at least the price, same number, not older than 14 days) the payment is noted as matching. With **Approve matching messages by itself = on** (Admin, Plans and payments; **off by default**) the match approves the payment at once, whichever of the two arrives first. With it off, you still see "The bKash message matches. Safe to approve." on the payment and approve it with one tap.
- The owner gets an **email** when a payment is approved or rejected (with your reason).

**3. Plans that end** - `shops.plan_expires_at`. A plan lasts 30 days (changeable). Paying for the **same plan while it still runs adds the days to its end date; anything else starts now** (no proration). After the end date plus **2 grace days** (changeable) `billing_expire_plans()` (pg_cron, every 10 minutes, registered by the migration when pg_cron is on; `supabase/optional/billing_cron.sql` otherwise) ends the plan: `plan_id` becomes empty and `ai_state` `off`, so the AI, the content credits and the ad plan credits stop through the code that already existed, with no change to it. **A plan with no end date (given by hand before billing) never ends.** The `billing-worker` function (hourly cron) sends **one email 3 days before the end** and **one when the plan ended** (once per end date; a failed send is tried again next hour).

**4. Extra messages** - the three packs, applied to the existing `credits` ledger (kind `extra_pack`, once per payment). They need a plan (without a plan the AI does not run, so a pack would sit unused). Used after the plan's daily limit, as before.

**5. Admin (M15)** - More, **Admin** (only users in the `admins` table see it; the server checks again on every call): **Payments** (approve, reject), **Shops** (search by name or email; plan, end date, extra messages, 7 days of use, plan history and payments; give a plan for N days, end a plan, add or take back messages with a reason), **Plans and payments** (edit plan prices and limits, hide or show plans and packs, edit the bKash number, the note, the lengths, the two switches), **Fraud reports** (read, close; look at a number's totals and clear a number's record; the number is never written to the log), **AI trace** (the latest turns: tools, failed checks, tokens, time; **no message text and no phone number**, because `ai_runs` is stored without them), **Config** (move a season a day, edit benchmark ranges, publish a new Ads Manager notes version). Every change is written to `admin_log`.

**6. Launch** - `docs/RELEASE.md` (steps and checklist), `.github/workflows/release-android.yml` (a signed Play Store bundle and APK on request), `tools/gen_upload_keystore.sh`, `tools/android_release_signing.py`, `tools/load_test.ts` and `tools/load_test_report.sql` (many shops sending at once), and **draft** `privacy.html` and `terms.html` next to the billing page (you need a lawyer, and a Play Store listing needs a privacy policy address).

## Decisions I made that you may want to change

1. **A plain page instead of a Next.js site.** The plan says a small Next.js site on Vercel. The project already serves plain pages beside the Flutter web app (`appeal.html`, `wa-connect.html`) with no extra build, so the billing page is one more of them. Nothing is lost for a page with one table and one form; say so if you still want Next.js.
2. **bKash by TrxID, approved by you or by a matching forwarded message**, auto-approve off until you turn it on. A text message from a fake sender could imitate a bKash message and approve a payment on its own, which is why it is off by default.
3. **Grace of 2 days** after the end date, so a late payment does not cut a shop off in the middle of a sale. Set 0 to cut at once.
4. **No automatic trial.** Give a shop a plan for 7 days from Admin (Shops, Give a plan) instead; that also stops people opening many accounts for free days.
5. **Only message packs are for sale.** The plan has no content-credit or ad-plan packs or prices, so I did not invent them. Phases 9 and 10 said "no extra credits until Phase 11": they stay unavailable until you decide a price. The ledger kind exists; it is two small edits and a product row.
6. **Payment records stay when a shop is deleted** (the shop id is cleared, the name at the time is kept), for accounting and so a TrxID cannot be used twice by deleting the shop. The privacy draft says so.
7. **Upgrades are not prorated**: another plan starts now for a full period and the days left on the old plan are lost. A new plan is simple; say so if you want a rule.

## What you must do (Left for you)

1. **Deploy database** (`20261129000000_billing.sql`), then **Deploy functions** (`billing`, `payment-webhook`, `billing-worker`, `admin`).
2. In the SQL editor run `supabase/optional/billing_admin.sql`: put **your email** (you become an admin) and **your bKash number** (payments open). Sign in again in the app: More now shows **Admin**.
3. Check the cron job exists: `select * from cron.job where jobname like 'billing%'` (the migration registers it only when pg_cron was already on). If empty, run `supabase/optional/billing_cron.sql` (it also sets the hourly email job). **Without the expiry job no plan ever ends.**
4. Add the repository secrets `BILLING_WEBHOOK_SECRET` (a long random text; optional, only for the forwarded bKash messages) and, if the billing page is not under `APP_URL`, `BILLING_URL`. For **Google sign-in on the billing page**, add `https://<your-vercel-app>/billing.html` to Supabase, Authentication, URL Configuration, Redirect URLs. Run **Build** (it writes `billing-config.js` into the web build) and deploy the web build to Vercel.
5. **Try the whole path by hand** with a test shop and a small amount (a plan costs at least 399, set a plan price to 10 for the test): pay by bKash, submit the TrxID on the billing page, approve it in Admin, watch the AI turn on; then do it again with the forwarded message. The steps are below.
6. **Decide the final prices** after measuring the real cost per reply (tokens are in `usage`, `content_history`, `ad_plans`), then edit them in Admin.
7. Launch: `docs/RELEASE.md`. **In-app account deletion does not exist and Google Play requires it for apps with accounts**; see the gaps.

### Testing by hand

1. Admin, Plans and payments: bKash number set, **Accept payments** on. Set the **Starter** price to 10 for the test.
2. Billing page, sign in, choose Starter, send 10 taka by bKash to your number, submit the TrxID and your sending number. The payment shows **Waiting**; Admin, Payments shows it with "Approve" and "Reject".
3. Approve. The billing page shows the plan and the end date, an email arrives, Settings in the app shows "Active until ...", and the AI answers (the shop needs a connected channel or the playground).
4. Forwarded message: put the SMS forwarding app on the phone that receives bKash messages, URL `https://<ref>.supabase.co/functions/v1/payment-webhook`, header `x-billing-secret: <your secret>` (if the app cannot set headers, set the function secret `BILLING_ALLOW_URL_SECRET` to `true` and use `?secret=...`; URLs are written to logs, so prefer the header), body = the message text. Pay again with a new TrxID; the payment should show "The bKash message matches" (auto-approve off) or become approved by itself (on). **Check that the parser reads a real message of yours**; if not, send me the text with the digits changed.
5. Expiry: in the SQL editor set `plan_expires_at` of the test shop to three days ago and run `select public.billing_expire_plans();` (grace is 2 days). The AI stops, the plan is empty, `ai_state` is `off`. Pay again: it turns on at once.
6. Load: `tools/load_test.ts` against a staging project (see the file's first lines), then `tools/load_test_report.sql`.

## Known gaps

- **Never run.** The SQL (fifteen functions in plpgsql and SQL, one of them `security definer` because it reads the owners' emails from `auth.users`, and the pg_cron registration in a `do` block) has never met Postgres; `MemoryBillingDb` follows it step by step but is not Postgres. Run the "by hand" steps first.
- **The bKash message format comes from public examples, not from a bKash document.** The parser is lenient and refuses anything that does not say "You have received". Test it with a real message. Your bKash merchant and agent accounts may word it differently.
- **Auto-approval trusts a text message.** Keep it off until you have seen it work and accept that risk.
- **No in-app account deletion.** There is no "delete my shop" in the app or the server. Google Play requires in-app deletion plus a web address for the request for apps that let people create an account. The privacy draft therefore says "write to us". Needs a server function (disconnect the channels and revoke the Meta tokens, delete the stored images, delete the shop and the sign-in) and a button; a separate small phase, and worth doing before the Play Store.
- **Google Play payments policy.** The app shows no prices, buttons or links, as planned. Whether Google still counts the AI service as a digital product that must use Play Billing is a judgment about the policy that I cannot settle; the plan's fallback is to give the APK from your website.
- **No refunds, no receipts.** A plan purchase makes no invoice; a rejected payment sends no money back (you do that in bKash).
- **Money rules unseen in use**: no proration, a shop that pays for another plan loses the days left, a shop with a plan and a pack payment pending cannot see it in the app.
- **No password reset** on the billing page (the app's own gap since Phase 0); signing in with Google works if the redirect address is allowed.
- **The Admin screens and the billing page were written without a browser or a compiler**; expect small errors the CI log will show.
- **Config editing is narrow**: no new plans or packs from the screen (only edits), no season dates beyond one day either way, one knowledge pack section at a time.
- **The load test was run only against a local stand-in**, never against Supabase. It measures the webhook's answer time; the queue delay is read afterwards from the database.
- The privacy policy and the terms are **drafts with blanks**.
