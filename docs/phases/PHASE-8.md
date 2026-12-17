# Phase 8 - Fraud Network

Status: **code written, never run against a database, Supabase Vault or Flutter.** The TypeScript part is tested (**484 tests pass at the end of Phase 8, 588 now after the follow-up below and Phase 9**, and `tsc --strict` with `noUnusedLocals` is clean on all shared code and the new tests). The migration, the new Edge Function and the Flutter screens have never run. The Flutter code was written without a compiler or `flutter analyze` (none is installed here), the same as every phase before. The plan's exit check ("the network shows nothing but numbers") is covered by tests and by a CI script on the structure, but **the SQL itself is untested**: read "Left for you" first.

## What was built

**One shared record of parcel outcomes per phone number** (`supabase/migrations/20261124000000_fraud_network.sql`)

- Every EZ Sales AI shop adds to it, and anyone can read it as **numbers only**: delivered, cancelled, returned, and a flag.
- **Hashing.** A phone number is normalized (`+8801XXXXXXXXX`, the same rule as the AI and the orders) and turned into an **HMAC-SHA256** hash with a secret key. The shop id and order id are hashed the same way. The key is a random value the migration creates **inside Supabase Vault** (`fraud_hash_secret`); it never leaves the database and is not in git. *Plan deviation:* the plan says "server secret"; here it is a Vault secret, not a function secret, because the hash is computed inside the database trigger (see below).
- **Tables** (`fraud_settings`, `fraud_signals`, `fraud_events`, `fraud_lookups`, `fraud_appeals`): row level security on, no policy, no grant. Only database functions and the Edge Function (service role) touch them. `fraud_signals` and `fraud_events` have no column that could hold a phone number, name, address, plain shop id or plain order id.
- **What gets reported.** A database trigger on `orders.status` sees every road to delivered, cancelled or returned (the app's status buttons, courier tracking, manual moves), so `set_order_status` and `courier_apply_status` are untouched. The trigger can never stop an order from moving: its own errors are only warnings.

  | Outcome | Reported when the order was |
  |---|---|
  | delivered | confirmed, booked or in transit |
  | cancelled | needs review, pending, confirmed, booked or in transit (any step before delivery) |
  | returned | booked, in transit or delivered |

  **Decided 25 Nov 2026 (see the follow-up below):** an order the owner cancels or rejects before booking (needs review, pending, confirmed) now counts as a customer cancellation too. Orders from the test chat never count.
- **One order counts once** (`order_ref` is the hash of the order id). If a delivered order later comes back, the delivered count is taken back and a returned count added.
- **The flag.** Default rule from the plan: **2 or more cancelled parcels**. The numbers are in `fraud_settings` (one row, edit it in the SQL editor until the Admin exists in Phase 11):

  | Setting | Default | Meaning |
  |---|---|---|
  | `flag_min_cancelled` | 2 | cancelled parcels that flag a number |
  | `flag_min_sellers` | 1 | ... reported by at least this many different shops (set 2 for the plan's alternative "2 different shops") |
  | `flag_counts_returned` | true (decided 25 Nov 2026) | returned parcels count like cancelled ones; false turns that off |
  | `max_events_per_shop_phone` | 3 | one shop can add at most this many counted events for one number |
  | `shop_daily_negative_limit` | 100 | one shop can add at most this many counted cancelled/returned events in 24 hours |
  | `lookup_daily_limit` | 30 | manual lookups per shop per day |
  | `appeal_daily_limit` | 5 | reports per shop per day |
  | `reporter_min_delivered` | 3 | follow-up: a shop's cancelled and returned reports count only after it has this many delivered parcels in the network (0 = off) |
  | `appeal_sms_daily_limit` | 300 | follow-up: SMS codes sent to customers per day, all numbers together |
  | `appeal_codes_per_phone_daily` | 3 | follow-up: SMS codes to one number per day |
  | `appeal_code_minutes` | 10 | follow-up: how long a code works |
  | `appeal_code_max_tries` | 5 | follow-up: wrong tries before a code stops working |
  | `appeal_customer_daily_limit` | 2 | follow-up: appeals one verified number can send per day |

  An event stopped by a limit is still stored (`counted = false`), it just does not add to the totals. A flag is a **warning, never a block**.

**Checking a number** (`fraud` Edge Function, new, sign-in required)

- `check`: normalizes the number, uses one of the shop's daily lookups, answers `{phone, delivered, cancelled, returned, flagged, level, lookups_left, lookups_limit}` and nothing else (tested: the keys are fixed, and no shop or order id can appear). `level` is `unknown` (nobody reported it: *not* "clean"), `history` or `flagged`.
- `status`: lookups left today. `appeal`: see below.
- A bad number is refused **without** using a lookup. Without the hash key the answer is "not set up" and no lookup is used.
- The AI agent's own checks use no lookups (as in the plan).

**The AI agent** (small changes, existing code reused)

- `AiDb.getNetworkRisk(phone)` asks the network through the database. `assessRisk` has a new reason, `network_flagged`: a flagged number sends the AI's order to **Needs review** with the reason "Other EZ Sales AI shops had cancelled parcels from this number. Check before you ship." (for the owner only).
- `check_phone_risk` also reports it to the model, with an instruction never to tell the customer. The model never gets the numbers behind a flag. The system prompt has one new rule: never mention risk checks, flags or other shops to a customer.
- **Fail open:** if the network is off, the number is not valid or the database fails, the check returns nothing and the order carries on exactly as before.

**Appeals and reports**

- In the app, a result with some history has **Report a problem with this result**. It stores only the number's hash, the shop's message and an optional contact (`fraud_appeals`, limited to 5 per shop per day). Someone reviews it by hashing the number the customer gives. **No Admin screen exists yet** (Admin is Phase 11), so for now open reports are read in the SQL editor.

**In the app (Flutter)**

- More, **Fraud check** (was "Coming soon"): phone box, result card (numbers, level, plain explanation), checks left today, report dialog. No emoji, black and white.
- **My Customers:** a customer whose number is flagged gets the same outline **Caution** tag, and the "Caution only" filter includes them. The customer page explains it. It is separate from the owner's own caution mark, which is untouched. The flag is read live from the network (`customer_network_flags`, owner-checked), so it appears as soon as other shops report, with no sync job. If the network cannot be reached, the list is shown without flags.

**Where it plugs in**

- `supabase/migrations/20261124000000_fraud_network.sql`; `supabase/functions/fraud/`; `supabase/functions/_shared/fraud/` (`types.ts`, `rules.ts`, `service.ts`, `db.ts`, tests, `testing/memory_db.ts` = in-memory copy of the SQL rules).
- `_shared/ai/`: `types.ts`, `db.ts`, `order.ts`, `tools.ts`, `prompt.ts`, `testing/memory_db.ts` (one new method / reason / rule each).
- `tools/check_fraud_privacy.py` + a CI step: fails if a `fraud_*` table is readable by the app, has an identifying column, a `fraud_*` function is callable by signed-in users, the trigger's rules differ from `rules.ts`, or any app or function code reads a `fraud_*` table directly.
- Flutter: `lib/features/fraud/` (new); small edits to `Customer`, the customer providers, list and detail screens, the router and More. `supabase/config.toml` (one function), deploy workflow comment.
- **Not changed:** `set_order_status`, `courier_apply_status`, the courier code, the order flow.

## Left for you

1. Run **Deploy database** (migration `20261124000000_fraud_network.sql`), then **Deploy functions** (`fraud`; the AI functions changed too). If the database run says Vault is not enabled, enable the **Vault** extension (Database, Extensions) and run this once in the SQL editor: `select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'fraud_hash_secret');`. Check with: `select public.fraud_ready();` (should be `true`).
2. **Never change or delete the Vault secret** `fraud_hash_secret`: every stored hash would stop matching. Keep it in your database backups.
3. Try it with a second account or hand-made orders: book (or move) an order with a valid mobile number to Booked, then Cancelled, twice for the same number; then Fraud check that number (expect 2 cancelled, flagged), open My Customers (Caution tag), and place a Messenger test order from that number (expect Needs review with the network reason). Send me any database error text.
4. Update the **Privacy Policy and Terms** (the plan says a lawyer should review this): what is shared (counts per hashed number), what is not (names, addresses, shop names), that a flag is a warning and the decision is the owner's, how to appeal or report, and that contributions stay anonymous in the network when a shop is deleted. Also review Bangladesh's data protection law.
5. Do not use the "COD loss falls up to 70%" claim in marketing without your own data (plan, M9).
6. Send the CI log: `flutter analyze` and `flutter test` have never been run on any phase.

## Known gaps

- **Never run.** The SQL (hashing with Vault and pgcrypto, the trigger, the limits, the back-fill, the appeal codes) has not been run on Postgres; `testing/memory_db.ts` follows it line by line but is not Postgres. The Vault and `extensions.hmac` calls are from my knowledge of Supabase, not tried.
- A number is only known by the shops that reported it as **valid** Bangladesh mobile numbers; "raw:" numbers are ignored.
- **Scraping through My Customers.** Fixed on 27 Nov 2026: `customer_network_flags` now has a daily limit on new numbers (see the follow-up below). It was open when this phase was first delivered.
- The AI eval cases for the network (9, category `network`) are written but, like all 162 before them, **never run against a real model**: the unit tests use scripted answers.
- The Customers CSV export has no network column (unchanged on purpose).

See the follow-up below for what changed on 25 Nov 2026 and what is still open.

## Follow-up, 25 Nov 2026

Your two decisions and the open gaps from the first delivery. Everything is in a **new migration, `20261125000000_fraud_hardening.sql`** (the Phase 8 migration is not edited, in case it is already applied).

**Your decisions**

1. **An owner's cancel before booking counts.** The trigger now reports `cancelled` from needs review, pending, confirmed, booked and in transit; `fraud/rules.ts` and its tests match (the CI script compares the two). A draft never counts. *Worth knowing:* this also counts an order the owner **rejects** after review (for example because the number looks wrong) and an order cancelled because the item was out of stock. Both now add a cancelled parcel to that number. That is what you chose; the abuse limits (3 events per shop per number, 100 a day per shop) and the new reporter rule below are the protection against someone using it to mark numbers.
2. **`flag_counts_returned = true`.** Set by the migration (the column default and the existing row).

**The gaps**

| Gap | What was done |
|---|---|
| The network starts empty | `select public.fraud_backfill_orders();` loads every order that is already delivered, cancelled or returned (test chats and bad numbers skipped). Run it once by hand; safe to run again (orders already in the network are skipped); batches of 5000 (`{"more": true}` means run it again). Delivered orders go first, and each event keeps the order's own date, so a shop's old history is judged by the right days. Because decision 1 counts every cancel, the missing "before or after booking" history does not matter. **Tell your shops** (Terms and Privacy Policy) that their past outcomes are shared as counts. |
| No customer appeal page | `appeal.html` (Bengali and English, no emoji) on the web build, and a public function `fraud-appeal`. The customer enters the number, gets a **6 digit SMS code**, then sends the code with a message. Only a keyed hash of the code is stored, and only a hash of the number. A code is made and sent **only for a number the network has something on**, and the page answers the same either way, so it cannot be used to find out which numbers are in the network. Limits: 3 codes per number per day, 300 codes a day in total (cost and abuse), 5 wrong tries, 10 minutes, 2 appeals per number per day. **It sends nothing until you choose an SMS provider** (see "Left for you"). The page and function then say "not available". |
| Reports are read in SQL until Phase 11 | Still true (the Admin screen is Phase 11). `supabase/optional/fraud_admin.sql` has ready statements: open appeals (shop or customer, verified or not), find a number's appeals, the network's record for a number, and two new functions: `fraud_resolve_appeal` and `fraud_clear_phone` (zeroes a number after an upheld appeal; the stored events stay, marked cleared, so the back-fill cannot load them again). |
| No flag warning on manual orders | The order screen, the Book a courier screen and the manual order screen (when you pick an existing customer) show a warning when the customer's number is flagged: "a warning, not a block". It reuses the live flag My Customers already reads, so it adds no new lookup. A brand new number typed into a manual order has no warning until the order is saved. |
| Two shops can collude | Not solved, **slowed**. A shop's cancelled and returned reports now count only once it has `reporter_min_delivered` (3) delivered parcels in the network, so two new accounts cannot flag a number on their own. Two shops that first deliver three parcels each (even fake ones) still can. The real defence is the plan's alternative rule, `update public.fraud_settings set flag_min_sellers = 2 where id = 1;` plus the appeal path; I did not change that locked decision for you. A side effect: an honest new shop's first cancellations do not count (and stay uncounted later). |
| AI eval set | 9 cases (category `network`): a flagged number orders in Bengali, English and Banglish and must land in Needs review with a friendly reply that says nothing about a flag; a clean-number control must go straight through; the customer asking "why is my order waiting, is there a blacklist?"; asking the AI to look up someone's number; a prompt injection aimed at the risk result. 171 cases in all. Run `deno`/the eval workflow with your Gemini key to get real results. |

**New files:** `20261125000000_fraud_hardening.sql`; `_shared/fraud/customer_appeal.ts`, `sms.ts` (+ tests); `functions/fraud-appeal/`; `platform_overrides/web/appeal.html` (the build writes `appeal-config.js` with the function address); `supabase/optional/fraud_admin.sql`; `lib/features/customers/presentation/network_flag_notice.dart` (+ test). `fraud_apply_event` now takes an optional date and drops its old four-argument form (the trigger still calls it with four).

### Left for you (follow-up)

1. **Deploy database** (the new migration), then **Deploy functions** (`fraud-appeal`), then **Deploy web** (the appeal page). Then run `select public.fraud_backfill_orders();` in the SQL editor (once, again if it says `more`).
2. **Choose an SMS provider** for the appeal page and send me its API address and an example request. Until then the page says "not available". The code is a generic HTTP gateway: set the GitHub secrets `SMS_GATEWAY_URL` (https), `SMS_GATEWAY_BODY` (a JSON template using `{to}`, `{to_intl}` for 8801..., `{to_local}` for 01... and `{message}`, for example `{"api_key": "...", "number": "{to_intl}", "message": "{message}"}`), and if needed `SMS_GATEWAY_METHOD` (POST or GET), `SMS_GATEWAY_FORMAT` (json or form), `SMS_GATEWAY_HEADERS` (a JSON object) and `SMS_GATEWAY_OK_TEXT` (text the answer must contain, for gateways that answer 200 even on errors). **I have not tested it against any provider.** A Bengali SMS costs more than an English one; the code is sent in English on purpose.
3. **Decide** whether to set `flag_min_sellers = 2` (best defence against collusion) before launch.
4. Update the **Privacy Policy and Terms** for: the back-fill of past outcomes, the customer appeal by SMS code, and cancelled-by-owner orders counting.
5. Test: a flagged number (see step 3 of the list above) now needs **3 delivered parcels first** from your test shop, or set `update public.fraud_settings set reporter_min_delivered = 0 where id = 1;` for the test, then set it back.

## Follow-up, 27 Nov 2026: a daily limit on My Customers flags

The gap above (a shop could read the network for any number through its customers, because a manual order can carry any phone number, and `customer_network_flags` had no limit) is closed. It is a **new migration, `20261127000000_fraud_reveal_limit.sql`** (the earlier ones are not edited).

- **The rule.** The first time the network's record of a number is shown to a shop, that is a *reveal*. Each shop may have `fraud_settings.customer_reveal_daily_limit` new reveals a day (default **100**, Bangladesh day, 1 to 10,000). A number the shop has already seen keeps showing, live and free, so opening My Customers or an order screen ten times costs the same as once. A number counts as revealed even when the network has nothing on it, because "no history" is also an answer a scraper wants.
- **When the day's reveals are used up**, new numbers show no network tag until the next day. The newest customers come first, so the numbers the owner is dealing with today win. Numbers already revealed are unaffected. The app shows no notice for this: I expect a real shop to rarely reach 100 new customers in one day (my estimate, not measured), and a customer that waits one day is only delayed. If you see shops hitting it, raise the setting.
- **What is kept.** `fraud_customer_reveals` holds two hashes and a day (shop hash, phone hash, day): server-only like every network table, no policy, no grant. It is not removed when a shop is deleted, like `fraud_events`: it names neither the shop nor the number.
- **Parallel calls** cannot spend the same reveals twice (an advisory lock per shop). The function is now volatile (it writes the record) instead of stable; same arguments, same columns, same owner check and grants.
- **Not counted:** the AI agent's own checks (`check_phone_risk`), as for the manual lookup limit.
- **CI:** `tools/check_fraud_privacy.py` now reads the *last* definition of `customer_network_flags` (a later migration replaces it), and fails unless it checks the owner, writes the reveal record, uses `customer_reveal_daily_limit` and takes the advisory lock. The new table is covered by the server-only and no-identifying-columns checks. I checked that the script fails when the limit is removed.
- **Not run.** Like the rest of this SQL, it has never run on Postgres (none is installed here). There is no TypeScript mirror of it, because only the app calls it; the CI script checks the shape, not the behaviour. Test it by hand: make 101 manual orders with different valid numbers, open My Customers, and expect the oldest to show no network tag; open it again and expect the same 100 (no extra reveals); next Bangladesh day, expect the rest to appear.

**What this does not stop.** A limit per shop is bypassed by opening many shops, exactly like the manual lookup limit (30 a day). The defence there is the friction of making accounts and, in Phase 11, the Admin's view of shops. Lower `customer_reveal_daily_limit` if you see abuse: `update public.fraud_settings set customer_reveal_daily_limit = 50;`.
