# Phase 3 - Messenger

Status: code written. **Nothing in this phase has run against a real Facebook Page, a database or Flutter** (no Flutter SDK, Postgres or network was available where it was written). The TypeScript side has passing unit tests and type-checks with `tsc --strict`; the SQL, the Dart code, the five Edge Functions (Deno) and every call to Meta are unrun. Setup: `docs/META_SETUP.md`.

## What was built

**App** (More, **Agents**)
- Agents list: connected Pages with a status badge ("AI on", "Paused until 3:40 PM", "Outside AI hours", "Needs reconnect"). WhatsApp is shown as "Coming soon".
- **Connect Messenger**: "Continue with Facebook" opens Facebook in the browser; the app waits and updates by itself; the owner picks the Page; Connect. The screen says plainly what EZ Sales AI can see: only messages to the chosen Page, never personal messages, friends or other Pages.
- **Page screen**: pause (1 hour, 3 hours, rest of today, until I turn it on, and "Turn the AI on again"), **AI hours** (weekly days and a time range in Bangladesh time), **quiet time** after the owner writes by hand (15 minutes to 4 hours), **reminder** for unfinished orders (off by default; 30 minutes, 1 or 3 hours), Customer chats, **Disconnect** (one tap and a confirmation).
- **Customer chats**: the chats on the Page, a read-only transcript (live), **Block / Unblock customer**.

**Server**
- `messenger-webhook`: checks Meta's signature on the raw body, reads messages, echoes and postbacks, stores what may be stored, answers 200, then runs the AI in the background (`EdgeRuntime.waitUntil`).
- `facebook-callback`: finishes the owner's login on the server, keeps the Pages and their tokens encrypted, redirects to a plain static page (`fb-connected.html`, part of the web build).
- `channels` (owner login): `facebook_start`, `facebook_status`, `connect_page`, `update_settings`, `disconnect`, `block`, `unblock`.
- `channel-worker` (cron, service role key): left-over messages, reminders, cleanup.
- `meta-data-deletion`: Meta's data deletion and deauthorize callbacks.
- `owner-answer` now delivers the owner's answer to the customer through Messenger (and returns a readable error if Meta refuses, leaving the question open).
- Shared code in `supabase/functions/_shared/channels/`.

**Database** (`supabase/migrations/20261119000000_messenger.sql`, optional `supabase/optional/messenger_cron.sql`)
- `channels` (the app can read it only through a column list; `fb_user_id` is server only), `channel_secrets` (encrypted Page token, no access for any app user), `channel_events` (the webhook inbox), `oauth_states`, `meta_deletion_requests`.
- `conversations.channel_id` and `reminder_sent_at`; uniqueness is now per Page (Page-scoped ids repeat across Pages).
- Server-only functions `channel_claim_events`, `channel_stuck_conversations`, `channel_due_reminders`.

## How a customer message travels

1. Meta posts to `messenger-webhook`. A bad signature gets 401 and nothing else happens.
2. **Ingest decides before anything is stored.** The message is dropped, unread and unsaved, when: the Page is unknown or disconnected, the channel is **paused** or outside its **schedule**, the shop's AI is off or has no plan, the **daily limit is used up** (plan replies and extra credits), or the customer is **blocked**. Likes and stickers are ignored. A repeated message id (Meta retries) is ignored.
3. What is stored is one row in `channel_events` (status `pending`) in a conversation tied to that Page.
4. The response goes out (200). In the background the worker waits `CHANNEL_DEBOUNCE_MS` (3.5 s) so quick follow-ups are answered together, takes all waiting events of that conversation, **re-checks pause, schedule and connection** (the owner may have changed them meanwhile), and runs the same `runTurn` as the Playground.
5. The reply goes out through the Send API (`messaging_type: RESPONSE`, split at 1,900 characters). The event is closed and its text is erased from `channel_events` (the message itself lives in `messages`, deleted after 90 days).
6. If the conversation is busy (another worker, or an owner answer being written) the worker waits and tries again; events that are still waiting are picked up by the cron sweep.

**Owner writes in the Page inbox.** Meta sends an echo. If its `app_id` is not ours, the AI is silenced in that chat for the channel's quiet time and the text is kept as an "owner" message so the AI knows what was said. Our own echoes never silence the AI. An echo without an `app_id` is ignored.

**Pause, schedule, disconnect.** While paused or outside AI hours nothing is read, saved or counted. Disconnect deletes the token, tells Facebook to stop sending, forgets the Facebook user id and drops waiting messages unread. All of it takes effect on the next message.

**Daily limit and notifications.** Unchanged from Phase 2: the last reply of the day is sent, the shop goes to `limit_reached`, the owner gets one email. New messages are then ignored without being saved until the next Bangladesh day or until extra credits are added.

**Reminder.** Off by default. When on, one reminder per conversation, only if: an order is half finished, the AI spoke last, no owner question is open, the owner is not silencing the chat, the delay the owner chose has passed, it is **not between 22:00 and 08:00 (Dhaka)** and the 24-hour window has at least 30 minutes left. The text is fixed (Bengali, English or both by the shop's language), costs no model tokens and counts as one AI reply.

**Token problems.** If Meta says the Page token is no good (error 190, or a permission error), the channel becomes "Needs reconnect", the AI stops on it, the owner gets an email and the Page screen offers "Connect again". Reconnecting the same Page keeps its settings and chats.

## Where this differs from the plan, and why

| Plan | What I did | Why |
|---|---|---|
| Cloud Tasks queue, serial per conversation | A table (`channel_events`) + the existing conversation lock + a cron sweep | The stack is Supabase, not Firebase. Same guarantees: one worker per conversation, retries, no loss when a worker dies. |
| Connect page hosted on the website, opened in a Custom Tab | Facebook login runs through the `facebook-callback` function and a static page in the web build; the app opens the browser and **polls** | The billing website does not exist until Phase 11. This works the same on Android and Web with no deep links. |
| KMS + Secret Manager | AES-256-GCM in the function with `TOKEN_ENCRYPTION_KEY` (a function secret) | No KMS on Supabase. The key is never in the database; the token is never in a table the app can read. |
| Pause: "nothing is processed, read or saved" | Enforced twice: at ingest and again in the worker | The owner can pause between the two. |
| Reminder "never at night" | A reminder that falls due at night waits for 08:00, if the window is still open | My reading of the rule. Tell me if you prefer "drop it". |
| Pictures and voice (Phase 5) | The AI is told "the customer sent a picture or voice message you cannot open" and politely asks for text | Keeps the customer from being ignored until Phase 5. It costs one reply. |

## Decisions you may want to change

1. Any echo that is not from our app silences the AI, including Meta Business Suite auto-replies and other bots on the Page. Quiet time is per channel (default 30 minutes).
2. A customer's name is fetched once, best effort. If Meta does not give it, the chat is shown as "Facebook customer".
3. Retries: a message is tried up to 3 times (model errors). After the third it is closed as failed and the customer gets nothing. Needs an owner alert later if this happens often.
4. The plan's channel limit is checked when connecting (1 Page if the shop has no plan yet).

## Left for you

- [ ] Add the secrets in `docs/META_SETUP.md`; set the Meta dashboard fields; run **Deploy database**, then **Deploy functions**, then deploy the web build.
- [ ] Optional but recommended: run `supabase/optional/messenger_cron.sql` once.
- [ ] Do the six-step check in `docs/META_SETUP.md` on a real Page with a second Facebook account.
- [ ] Send me the CI log (`flutter analyze`, `flutter test`) and any SQL or function error. None of the Dart code has ever been compiled.
- [ ] Check in the Meta dashboard that your plan's permissions list matches the three the login asks for.

## Known gaps

- If the model fails after the customer message was saved, a retry saves it again (the AI then sees it twice). Harmless but untidy.
- The reply is saved and counted before Meta accepts it. If Meta refuses (for example the window closed), the count is not given back.
- The webhook does not rate-limit a flood from one customer.
- No delivery or read receipts, no typing indicator.
- Owner answers on a chat older than 24 hours become `expired` (unchanged rule); there are no message tags.
- The Page screen shows a status read when it opens; it does not update live (pull back and open again).
- Tests: TypeScript logic is covered (signature, encryption, parser, controls, ingest, worker, connect, Meta client with a fake). Not covered: the SQL functions, the Edge Function wrappers, the real Graph API, the Flutter screens and the Connect controller.
