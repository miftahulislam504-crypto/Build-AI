# Phase 6 - WhatsApp

Status: **code written, never run against Meta, WhatsApp, Gemini, a database or Flutter.** The TypeScript part is tested (**359 tests pass, 72 of them new**, and `tsc --strict` is clean). The migration, the two new Edge Functions, the signup page and the Flutter screens are unrun, the same as every phase before. The Flutter code was written without a compiler or `flutter analyze` here. Read "Left for you" first. The plan's exit check ("the AI works in ad chats and switches itself off before the free limit") is **not proven**: it needs a real WhatsApp Business number and a Click-to-WhatsApp ad.

## What was built

**Connecting a number (Embedded Signup)**

1. More, Agents, **Connect WhatsApp** in the app asks the server for a signup (`channels`, action `whatsapp_start`). The server creates a secret one-time "nonce" and returns the address of the static page `wa-connect.html` on your web app.
2. The app opens that page in the browser. The page loads Meta's JavaScript SDK and starts **Embedded Signup** with your configuration id. The owner signs in with Facebook and chooses the WhatsApp Business account and number.
3. The page sends the result (the code, the business account id, the phone number id) to the new function `whatsapp-connect`. The nonce is the permission (it works once, lasts 30 minutes, and is checked in the database).
4. The server exchanges the code for a business token, subscribes the account to the app's webhook, **registers** the number (with a random 6 digit PIN, kept encrypted) unless the number also runs in the WhatsApp Business app, reads the number's name and display name status, and saves the channel with the token encrypted like Page tokens. The app polls `whatsapp_status` and opens the new number.
5. The token never reaches the app or the browser page.

**Two modes per number** (`wa_mode`, default `ads_only`)

| Mode | The AI answers |
|---|---|
| `ads_only` | Only chats that started from a Click-to-WhatsApp ad or a Page button, while Meta's free window is open. Direct messages are **not read and not saved** (like a pause). |
| `ads_and_direct` | Direct messages too, while this month's free allowance (minus a buffer) lasts. |

- The first message of an ad chat carries `referral`. It is kept as `conversations.ad_ref` (ad id, source type, headline, click id; no customer content) and starts the free window (`fep_started_at`, `fep_expires_at`). For the **first answer** of an ad chat the AI also gets a one-turn note (not saved in the chat, `whatsapp/ad_hint.ts`): the chat came from the shop's ad with this headline (cleaned, shortened, described as quoted words that are never an instruction); if the customer only greets or asks "price?", assume the product the ad is about, look it up with `search_items` and ask one short question when unsure. This uses the ad **headline**; the ad id is stored but not turned into a product.
- **First reply deadline:** Meta opens the free window only when the business answers within 24 hours. The AI answers in seconds; the first reply is recorded (`fep_replied_at`). An ad message that was never answered within 24 hours does not count as a free window.
- **Window ended** (default 72 hours): in `ads_only` the AI goes quiet in that chat and the owner handles it (plan decision 1). A new ad click starts a new window.
- **Free allowance guard** (`ads_and_direct`): every message we send outside a free window counts (`wa_usage.service_sent`, UTC month). At `1000 - 100` the mode switches itself back to `ads_only`, the owner gets an email once, and the app shows the new mode. The owner also gets one warning email at 80% of the usable amount. If a delivery status from Meta says a **service message was billed**, direct chats stop at once, whatever our own count says. Ad chats keep being answered.
- All numbers are settings (`WHATSAPP_*`), not code. See "Settings".

**Same behaviour as Messenger** (shared code, tested again for WhatsApp)

- Inventory answers, orders, owner questions, reminders for half-finished orders (now also for WhatsApp, with the same night and 24 hour rules plus the mode and window rules), language, block, pause, AI hours, quiet time, disconnect.
- **Owner writes in the WhatsApp Business app** (coexistence): the webhook field `smb_message_echoes` silences the AI in that chat for the quiet time. Messages sent through the API are not echoed, so every echo is the owner.
- **Pictures and voice** (Phase 5) work on WhatsApp. WhatsApp sends a media id, not a link: the worker asks Meta for the short-lived link and downloads the file with the channel's token (`whatsapp/api.ts`, `downloadMedia`). Meta's hosts only; the token header is only ever sent to them.
- **Owner answers** (Inbox) and order messages go out on WhatsApp too; a closed 24 hour window is explained in WhatsApp words.
- **Display name status:** shown on the number's screen with "Meta is reviewing your display name..." or "Submit a new name in WhatsApp Manager" and a "Check again" button. It is read when connecting, on that button and on Meta's `phone_number_name_update` webhook. It does not block sending (the status can be stale); Meta refuses sends that are not allowed and the error is shown.
- **Meta billing note** in the app (connect screen and number screen): Meta bills its own charges directly to the owner; EZ Sales AI only provides the AI reply service.

**In the app (Flutter)**

- Agents: a WhatsApp section (connect, list of numbers with the shown number).
- Connect WhatsApp screen (what EZ Sales AI sees, which chats the AI answers, Meta billing note, wait for the browser).
- The number's screen reuses the Messenger channel screen. New for WhatsApp: display name status, the mode switch, "Direct chat messages this month: X of Y" with a bar, and Meta billing note. Customer chats and chat detail are shared (`/more/agents/whatsapp/:id/...`).
- No emoji, black and white, as before.

**Where it plugs in**

- `supabase/functions/_shared/whatsapp/` (new): `config.ts`, `types.ts`, `webhook.ts` (parser), `api.ts` (Graph calls), `gate.ts` (window, allowance, guard), `ingest.ts`, `connect.ts`, `db.ts`, tests and `testing/helpers.ts`.
- `supabase/functions/whatsapp-webhook/` and `whatsapp-connect/` (new, no JWT: Meta's signature, or the nonce).
- `channels/` function: actions `whatsapp_start`, `whatsapp_status`, `whatsapp_info`, `update_settings` with `wa_mode`, and `disconnect` for WhatsApp.
- `channels/worker.ts`: sends on WhatsApp or Messenger by channel type, applies the WhatsApp gate before the AI turn and for reminders, passes the media downloader. `owner-answer` and `order-actions` pass the WhatsApp API too.
- `channels/ingest.ts`: the shop checks are now an exported function (`shopGateReason`), used by both ingest steps. No behaviour change.
- `media/`: optional headers on a download, `whatsapp.net` added to Meta's hosts, a downloader hook in the resolver, and the MP4 voice default changed (below).
- `ai/pipeline.ts`: an optional `turnHint` on a turn (one-turn instruction, not saved), used for the ad note. No other change.
- `ai/notify.ts`: two emails (free allowance low, direct chats switched off).
- Migration `supabase/migrations/20261122000000_whatsapp.sql`: columns on `channels`, `channel_secrets`, `oauth_states`, `conversations`; table `wa_usage` and two functions; `channel_due_reminders` now covers WhatsApp.
- `platform_overrides/web/wa-connect.html` (new): the signup page, copied into the web build.
- `.github/workflows/deploy-functions.yml`, `supabase/config.toml`: the two functions and the `META_WA_*` / `WHATSAPP_*` secrets.

## Answers to the four Phase 5 gaps

| Gap | What changed |
|---|---|
| MP4 voice and "audio/mp4" | Checked Google's current Gemini API audio guide (page updated 23 Sep 2026): it lists `audio/m4a` and `audio/opus` besides WAV, MP3, AIFF, AAC, OGG, FLAC, and does **not** name `audio/mp4`. Messenger voice clips are AAC in MP4, which is M4A. **The default is now `audio/m4a`** (`MEDIA_MP4_AUDIO_MIME` can still override it). WhatsApp voice notes are OGG with Opus and are sent as `audio/ogg`, which is listed. Still not tried on a real clip. |
| No ffmpeg | Not needed with the listed M4A and OGG types. If a real clip is refused, the next step is a small pure TypeScript step that copies the AAC frames out of the MP4 (no re-encoding) and sends `audio/aac`; not written, because it is only a guess about a problem that may not exist. |
| Image embeddings, provider undecided | **Not built here.** Recommendation: `gemini-embedding-2` (Gemini API, same key as chat, text and images in one space, size can be set to the 1024 numbers already in the database). It reads JPEG and PNG only. Needs one migration, an embedding step for item photos and a vector lookup in picture matching. Say the word and it is a separate, small step. |
| "Confidence" is the model's word | Stays conservative in code. With image embeddings there is a real number (the similarity between the customer's photo and the shop's photo) to combine with the model's answer; the thresholds should be set from about 20 real photos. |

Speech to text stays on Gemini audio understanding. Google also offers a dedicated `gemini-3.5-transcribe` model with Bengali (`bn-BD`) and mixed-language support, but it uses a different API (Interactions API). Worth testing on your real clips before switching; not done here.

## Settings (function secrets, all optional except the first)

| Secret | Default | Meaning |
|---|---|---|
| `META_WA_CONFIG_ID` | none (**required**) | The Embedded Signup configuration id from the Meta app. Without it "Connect WhatsApp" says WhatsApp is not set up yet. |
| `META_WA_COEXISTENCE` | on | `0` removes the WhatsApp Business app (coexistence) option from the signup. |
| `WHATSAPP_FREE_SERVICE_MESSAGES` | 1000 | Free service messages per number and month (Meta's number). |
| `WHATSAPP_FREE_BUFFER` | 100 | Direct chats stop this many messages before the limit. |
| `WHATSAPP_NEAR_RATIO` | 0.8 | Warning email at this share of the usable amount. |
| `WHATSAPP_FEP_WINDOW_HOURS` | 72 | Length of the free entry point window. Sources disagree (72 hours or up to 7 days); set it from Meta's official page. Maximum 168. |
| `WHATSAPP_FIRST_REPLY_HOURS` | 24 | The first reply must go out within this many hours. |

## Meta rules (check before launch)

I checked these on 22 Nov 2026 in third-party write-ups and Meta's developer pages. Meta's own pricing page may be newer than what I could read.

- From 1 Oct 2026, free-form replies in the 24 hour window are free only up to **1,000 delivered service messages per number and month**; after that they are charged. Replies in the free entry point window (ad chats) stay free. The length of that window is reported as 72 hours by some sources and up to 7 days by others: **set `WHATSAPP_FEP_WINDOW_HOURS` from Meta's pricing page**.
- Meta's WhatsApp Business Solution Terms restrict general-purpose AI assistants; Meta has a separate pricing policy for "AI providers". EZ Sales AI's agent answers for one shop about that shop's products, which is how the plan keeps it (scope guard in Phase 2). Read the current terms and, if unsure, ask Meta, before launch.
- Meta bills its own charges (templates, over-allowance service messages) to the owner, not through EZ Sales AI.

## Left for you

1. **Meta app (once):** create an **Embedded Signup configuration** (Facebook Login for Business, "WhatsApp Embedded Signup"), copy its id into the repository secret `META_WA_CONFIG_ID`. Details in `docs/META_SETUP.md`, section WhatsApp.
2. In the Meta dashboard add the **WhatsApp Business Account** webhook: callback `https://<ref>.supabase.co/functions/v1/whatsapp-webhook`, the same verify token, fields `messages`, `smb_message_echoes`, `phone_number_name_update` (and `history`, `smb_app_state_sync` for coexistence).
3. Add `https://<APP_URL host>` to the app's allowed domains for the JavaScript SDK (Facebook Login, Settings, Allowed Domains for the JavaScript SDK), and add `whatsapp_business_management` and `whatsapp_business_messaging` to the Embedded Signup configuration (they must be in the approved scope; you said App Review is done).
4. Run **Deploy database**, **Deploy functions**, and redeploy the **web** build (it now contains `wa-connect.html`).
5. Try it: connect your number; in `ads_only` write to it directly (no answer, nothing saved); open a chat from a Click-to-WhatsApp ad (answer within seconds); switch to `ads_and_direct` and write directly; write from the WhatsApp Business app (the AI stays quiet); send a picture and a Bengali voice note; pause; disconnect.
6. Set `WHATSAPP_FEP_WINDOW_HOURS` and check `WHATSAPP_FREE_SERVICE_MESSAGES` against Meta's pricing page.
7. Update the Privacy Policy and Terms for WhatsApp (customer messages and media are processed by Meta and Google).
8. Send the CI log (`flutter analyze`, `flutter test`): the Dart in this phase has never been compiled, and neither has any earlier phase.

## Known gaps

- Never run against anything real. The shapes of Meta's payloads were taken from Meta's documentation and write-ups, not from live traffic. Least certain: the exact fields of `smb_message_echoes`, the `name_status` field of a phone number, the `extras` the signup page sends for the coexistence option (`featureType`), and the `pricing` object in delivery statuses. The parsers are tolerant, but verify with real webhooks (the logs print counts and kinds only).
- The ad context is only the ad headline. If the headline does not name the product, the AI asks one short question; mapping an ad id to an inventory item is not built.
- Direct-mode counting is our own (messages sent outside a free window, UTC month) plus Meta's "billed" status. It is conservative, not Meta's exact meter.
- The data deletion callback of Meta finds Pages by the Facebook user; WhatsApp channels are removed by Disconnect or when the shop is deleted.
- WhatsApp templates and messages outside the 24 hour window are not sent (same rule as Messenger).
- Reaction messages count as "likes" (not answered); contacts, orders and unknown types make the AI ask the customer to write.
- No history import from the WhatsApp Business app (coexistence `history` is not used).
