# Phase 7 - Couriers

Status: **code written, never run against a courier, a database or Flutter.** The TypeScript part is tested (**445 tests pass, 86 of them new**, and `tsc --strict` with `noUnusedLocals` is clean on all shared code and the new tests). The migration, the two Edge Functions and the Flutter screens have never run. The Flutter code was written without a compiler or `flutter analyze` (none is installed here), the same as every phase before. The plan's exit check ("a sandbox or test parcel can be booked with every courier and its status arrives") is **not proven**: it needs your courier accounts. Read "Left for you" and "What I could not confirm" first.

## What was built

**Five couriers behind one interface** (`supabase/functions/_shared/couriers/`)

Every courier has an adapter with the same calls: `connect()` (check the login, list pickup stores), `createParcel()`, `getStatus()`, `cancel()`, and for Pathao and RedX `listAreas()`.

| Courier | Login | Test server | Cancel through the API | Area |
|---|---|---|---|---|
| Steadfast | API key + secret key | none | no (use the Steadfast panel) | not used |
| Pathao | client id, client secret, panel email, panel password (exchanged for tokens, refreshed automatically) | yes | no (use the Pathao panel) | city / zone / area, optional |
| RedX | access token | yes | yes (RedX applies it a little later) | area, **required** |
| Paperfly | panel username + password, `paperflykey`, store name | none | documented, but reported not working | not used |
| CarryBee | client id, client secret, client context | yes | yes | not used |

- **Pathao tokens** are kept (encrypted) with the login, refreshed 5 minutes before they expire, and renewed once if a call is answered with 401. A refused refresh falls back to the password.
- **Plan deviation:** Paperfly also needs the `paperflykey` header value (shown on the Paperfly panel's API Docs page). The plan listed only username, password and store name.
- **No test call exists for Paperfly**, so connecting it says "saved, checked at the first booking" (`verified = false`) and a 401 is still caught.
- All courier calls have a time limit (15 s), reads are tried twice after a gateway error, **a booking is never repeated automatically**.

**Booking** (`couriers` function, action `book`)

1. The order is **claimed** in the database (`courier_claim`): it must belong to the shop, be `confirmed`, have no parcel, and not be in a booking already. Two taps or two devices cannot make two parcels (tested).
2. The parcel is checked against each courier's documented limits (name and address length, phone, weight, Tk 100,000 for CarryBee ...) and the owner gets one plain "fix this" message.
3. The courier is called. Then `courier_attach` saves the parcel (consignment id, tracking code, cash amount, weight) and moves the order `confirmed -> booked`, with history lines.
4. A clear "no" from the courier frees the order. **No answer at all** (timeout) keeps the order locked for 5 minutes and tells the owner to look in the courier panel first. A parcel the courier made but we could not save shows the tracking code and says not to book it again.
5. The reference sent to the courier is `BAI-<order no>`, and `BAI-<n>-2`, `-3` after a cancelled booking, so a courier that rejects a repeated reference never blocks a rebooking.
- Cash to collect defaults to the order total (product + delivery charge - discount). The owner can change it (0 = already paid), the weight, and add a note for the rider.

**Cancelling a parcel** (only while the order is `booked`, i.e. not picked up): if the courier confirms, the parcel is taken off and the order returns to `confirmed` (a server-only move that is not part of `order_transition_allowed`, on purpose). RedX only *accepts* the request, so the parcel stays until RedX shows it cancelled. Steadfast and Pathao cannot be cancelled by API: the app says where to do it.

**Following parcels** (`courier-worker` function, called by cron every 15 minutes)

- Each active parcel (`booked`, `in_transit`, booked within `COURIER_POLL_MAX_DAYS`) is asked about at most every `COURIER_POLL_MINUTES` (default 30), oldest check first, up to 40 per run, within a time budget. CarryBee calls are spaced (60 per minute allowed). A failed check is noted (`courier_synced_at`) so one broken parcel never blocks the queue.
- The owner can also tap **Refresh status** on the order (not more often than every 20 seconds per parcel).
- The courier's own word is always kept (`orders.courier_status`) and shown in plain English (`courier_status_label`). Only known words **move the order**: booked, in transit, delivered, returned, cancelled. An unknown word never moves it.
- Moves use `courier_apply_status`: same rules as `set_order_status` (the allowed-moves table, stock given back on cancel and return) but callable only by the server. A move that is not allowed (a late or repeated word) is quietly skipped; orders never go backwards. A manual change by the owner wins: once an order is delivered by hand, a later "pending" does nothing.
- A courier that drops a parcel **before pickup** ("cancelled" while the order is still `booked`) frees the order (back to `confirmed`) instead of cancelling it, so the owner chooses: book again or cancel the order. In transit, "cancelled" cancels the order and returns the stock.
- A partial delivery marks the order delivered with a note "Check the cash and goods you received".
- A login a courier refuses sets the account to `needs_reconnect`; the app says so and checks for that courier stop until it is connected again.

**Email** (same Resend setup as before; one switch in Settings, "Parcel problems", on by default): only for what needs a look: returned, cancelled, dropped before pickup, partly delivered. A plain delivery is not emailed (the order shows it).

**Credential safety**

- The login is encrypted with the same AES-256-GCM key as Page tokens (`TOKEN_ENCRYPTION_KEY`) and stored in `courier_secrets`, which has no policy and no grant: nobody reads it but the Edge Functions. It is decrypted only inside `couriers` and `courier-worker`. It never goes back to the app (`list` returns settings only), never into logs, and error messages never repeat it (tested).
- **Plan deviation:** the plan says KMS envelope encryption. The stack decided in earlier phases is Supabase (no Cloud KMS), so the key is a function secret, as for Meta tokens.
- Courier server addresses come from function secrets only (https, no login in the address); an owner cannot make the server call another address.
- A courier receives what it needs to deliver: the customer's name, phone, address, the items text, cash to collect, weight.

**Labels** (in the app, web and Android): **Print label** / **Share label** make an A6 PDF with the courier, order number, customer, phone, address, cash to collect (or "Paid. Collect nothing"), items, weight, the tracking code and a **QR code of the tracking code**. The text is drawn like the invoice (Bengali needs Flutter's text engine), the QR is a real code in the PDF. The label is built from the order, so it can be printed again at any time without asking the courier. The plan's adapter call `label()` is therefore not a courier call: no courier label API is used. Labels are unlimited.

**In the app (Flutter)**

- More, **Couriers**: the five couriers, connected or not.
- A courier's screen: login form (secret fields hidden, show/hide), test-server switch where one exists, pickup store (picked by itself when there is one, a list otherwise), default weight, change login, disconnect.
- Order screen: **Book a courier** (confirmed orders), then the parcel card (courier, tracking, status, cash, weight, last checked) with Refresh status, Print label, Share label, Copy tracking code, Cancel parcel.
- Booking screen: order summary, courier choice, delivery area (RedX search; Pathao city, zone, area), cash to collect, weight, note.
- No emoji, black and white, as before.

**Where it plugs in**

- `supabase/migrations/20261123000000_couriers.sql`: tables `courier_accounts`, `courier_secrets`; courier columns and an attempt counter on `orders` and a polling index; `order_events.kind` now allows `courier`; `shops.notify_courier`; functions `courier_claim`, `courier_release`, `courier_attach`, `courier_clear`, `courier_record_status`, `courier_apply_status`, `courier_display_name` (all server-only except the last).
- `supabase/functions/_shared/couriers/` (new): `types.ts`, `config.ts`, `http.ts`, `status.ts`, `validate.ts`, one adapter per courier, `registry.ts`, `store.ts`, `service.ts`, `db.ts`, `runtime.ts`, tests, `testing/` (fake courier server, in-memory database that follows the SQL rules).
- `supabase/functions/couriers/` and `courier-worker/` (new, JWT required; the worker accepts only the service role key).
- `ai/notify.ts`: one new email (`parcelEmail`, `notifyOwnerAboutParcel`). No other change to the AI code.
- Flutter: `lib/features/couriers/` (new); small edits to `Order` (optional courier fields, so every existing constructor call still works), `Shop` (`notifyCourier`), the order screen, Settings, the router and More.
- `supabase/config.toml`, `.github/workflows/deploy-functions.yml` (two functions, optional `COURIER_*` secrets), `supabase/optional/courier_cron.sql`.

## Settings (function secrets, all optional)

| Secret | Default | Meaning |
|---|---|---|
| `COURIER_STEADFAST_URL`, `COURIER_PAPERFLY_URL` | see `couriers/config.ts` | The courier's server address |
| `COURIER_PATHAO_URL`, `COURIER_PATHAO_SANDBOX_URL` | `https://api-hermes.pathao.com`, `https://courier-api-sandbox.pathao.com` | |
| `COURIER_REDX_URL`, `COURIER_REDX_SANDBOX_URL` | `https://openapi.redx.com.bd/v1.0.0-beta`, `https://sandbox.redx.com.bd/v1.0.0-beta` | |
| `COURIER_CARRYBEE_URL`, `COURIER_CARRYBEE_SANDBOX_URL` | `https://developers.carrybee.com`, `https://sandbox.carrybee.com` | **Check these** (see below) |
| `COURIER_DEFAULT_WEIGHT_GRAMS` | 500 | Weight when none is set |
| `COURIER_POLL_MINUTES` | 30 | A parcel is checked again after this long |
| `COURIER_POLL_MAX_DAYS` | 30 | Parcels older than this are not followed |
| `COURIER_POLL_BATCH` | 40 | Parcels checked per run |
| `COURIER_TIMEOUT_MS` | 15000 | Give up on a courier call after this long |
| `COURIER_RUN_BUDGET_SECONDS` | 90 | A run stops starting new checks after this long |

`TOKEN_ENCRYPTION_KEY` (already set for Meta) is required: without it the `couriers` function says couriers are not set up yet.

## What I could not confirm (read before you trust a courier)

The network was off in the build environment, and the couriers' own documentation pages could not be opened (several are single-page apps or blocked). I built each adapter from the most detailed sources I could read, and **checked nothing against a live server**:

- **Steadfast:** a published SDK's documentation and a WordPress plugin page: base `portal.packzy.com/api/v1`, headers `Api-Key` and `Secret-Key`, `create_order`, `status_by_cid`, `get_balance`. Its `pending` status covers the whole journey, so a Steadfast parcel stays *Booked* until delivered or cancelled.
- **Pathao:** a published SDK's documentation (eleven endpoints, no cancel). **The live host is the least certain: `api-hermes.pathao.com` (my recollection, plus a third-party list) against `courier-api.pathao.com` (another package).** Set `COURIER_PATHAO_URL` if the first does not answer. Pathao's status words are matched by their parts ("Pending", "Picked", "At the Sorting Hub", "Returned to Merchant" ...) because their exact spelling is not certain. The raw word is always kept and shown.
- **RedX:** a published SDK's documentation and a ShopUp OpenAPI collection: hosts, token header, endpoints and the status words. **The cancel request body** (`PATCH /parcels` with `entity_type`, `update_details`) comes from the SDK's description, and RedX's word for a cancelled parcel is not documented there (a word containing "cancel" is read as cancelled).
- **Paperfly:** a published SDK's documentation. The tracking answer is a row of milestone columns; I read it tolerantly (any key case) but the exact key names are not confirmed. **The documented cancel path answered 404 when the SDK author tried it.** The `paperflykey` is taken from the owner, not guessed.
- **CarryBee:** a WooCommerce plugin and a third-party documentation set. **The sources disagree on the sandbox host (`sandbox.carrybee.com` against `stage-sandbox.carrybee.com`), and the production host is not confirmed.** The shape of the store list is not certain either (the code accepts three shapes). CarryBee's own page is `developers.carrybee.com`. Set `COURIER_CARRYBEE_URL` and `COURIER_CARRYBEE_SANDBOX_URL` once you have your real hosts.

## Left for you

1. Run **Deploy database** (migration `20261123000000_couriers.sql`), then **Deploy functions** (`couriers`, `courier-worker`). `TOKEN_ENCRYPTION_KEY` must already be set.
2. Run `supabase/optional/courier_cron.sql` once in the SQL editor (needs pg_cron and pg_net; remove the two `create_secret` lines if an earlier cron file already created them). Without it nothing updates by itself; the Refresh button still works.
3. **Try each courier** with your own account, as small as you can:
   - Pathao, RedX, CarryBee: connect with the **test server** switch on, book a parcel, refresh, print the label, cancel (RedX, CarryBee).
   - Steadfast and Paperfly have no test server: connect, book **one real parcel to yourself**, check it in the courier panel, cancel it there.
   - For each: if connecting or booking fails with a message about a missing field or an unexpected answer, send me the message (it never contains your login).
4. Check the hosts under "What I could not confirm" and set the `COURIER_*` secrets if they differ.
5. Add your courier-terms and data note (the customer's name, phone and address go to the courier) to the Privacy Policy and Terms.
6. Send the CI log: `flutter analyze` and `flutter test` have never been run on any phase.

## Known gaps

- **Never run.** See above. The SQL functions have not been run against Postgres either; the in-memory test database mirrors their rules, it is not Postgres.
- **No webhooks.** The plan says use a courier's webhook when there is one. Pathao, CarryBee and RedX have webhooks, each with its own handshake or signature that I could not confirm, so all five are **polled** (every 15 minutes at best, a parcel at most every 30). Webhooks are a later step once one courier is proven live.
- **Pathao and CarryBee areas:** Pathao city/zone/area are optional (Pathao reads the address); CarryBee, Steadfast and Paperfly use the address only. CarryBee's city/zone/area lists are not built.
- Delivery fee and courier charges are not stored (Pathao returns a fee at booking; it is read but not saved). No return-parcel or exchange flows, no pickup scheduling, no bulk booking.
- A courier that reports a partial delivery marks the order delivered with a warning; the cash difference is not worked out.
- Parcels are followed for 30 days after booking, then no longer.
- A shop that disconnects a courier can no longer follow its booked parcels (the app says so first).
- Fraud outcomes (delivered, returned, cancelled per phone number) are in the order history and statuses for Phase 8 to read; nothing is shared yet.
- Emails only for problems, not for every status (no push: Decision 1).
