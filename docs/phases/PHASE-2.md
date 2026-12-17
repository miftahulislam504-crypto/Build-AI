# Phase 2 - AI Core + Playground

Status: code written. The Dart code has not been compiled or tested, the SQL has not been run on a database, and **nothing has talked to the real Gemini API yet** (no Flutter SDK, database or network was available where this was written). The TypeScript side has 100 passing unit tests (including the new AI core) and type-checks with `tsc --strict`.

Decisions you gave for this phase:
- LLM provider: a Gemini model. The code defaults to `gemini-3.5-flash`; the model id is a setting, and the eval compares models.
- No real customer chats exist, so the eval set is **synthetic**: 162 conversations written from your sample lines ("genji ache ki", "x ponno ache naki?", "eta ki pauya jabe?", "kobe asbe amr ponno", "x কাজ টা করে দাও") and typical shop situations. Add real chats later (see "Eval").
- When the Android app is closed, owner alerts go by **email** (no Firebase, so no push).

## What was built

**App**
- More, **AI Playground**: a test chat. You write as a customer, the AI answers through the same pipeline the real channels will use. Nothing is sent to anyone. Under each reply it shows which tools the AI used and the tokens it cost. Starter buttons use your own sample lines. "New chat" starts again.
- **Inbox**: questions from the AI, live (Supabase Realtime). Answer in one line, the AI writes it to the customer in the right language. "Remember this answer for next time" saves it to Knowledge (plain questions only). Dismiss, and expired questions are shown.
- Settings, **AI agent**: replies used today, emoji in AI replies (off by default), a "Send test email" button to check owner alerts.

**Database** (`supabase/migrations/20261118000000_ai_core.sql`)
- `conversations`, `messages` (deleted after 90 days), `owner_questions`, `orders` (first version), `usage`, `credits`, `ai_runs` (cost measurement), view `ai_runs_daily`.
- Functions for the server only: `ai_search_items` (returns variants, never cost price), `ai_remaining`, `ai_consume_reply` (plan limit first, then extra credits; sets `limit_reached`), `ai_claim_conversation` / `ai_release_conversation`.
- `shops.ai_use_emoji`.
- Row Level Security everywhere. The app can only read; the AI and the functions write.

**Edge Functions**
- `ai-playground`: `send` (runs one AI turn) and `test_email`.
- `owner-answer`: `answer` and `dismiss`.
- Shared AI code in `supabase/functions/_shared/ai/` (see below).

## How one AI turn works

1. Pre-checks: blocked chat, owner chatting (`silent_until`), AI off, no plan, daily limit. The test chat skips the plan checks and has its own cap (300 a day by default).
2. The customer message is saved. The last 24 messages go to the model with a system prompt built from the shop profile.
3. The model may call tools, up to 6 rounds:
   - `search_items`: several spellings at once (Bengali script, English, Banglish), so "genji" finds "গেঞ্জি".
   - `get_knowledge`, `update_order_draft`, `submit_order`, `ask_owner`, `check_phone_risk`.
4. Output guard (below). A failed reply is sent back to the model once with the reason. If it still fails, the customer gets a short hold message and the owner gets a question.
5. The reply is counted (`ai_consume_reply`), saved, and the run is logged with tokens.

**Orders.** Prices and stock always come from the database, never from the model. `submit_order` is two steps: the first call returns the summary, and the order is created only when the customer confirms in a **later** message (the server checks this). Phone numbers are normalised to +8801XXXXXXXXX. Orders go to `needs_review` when the phone looks wrong (the customer typed the same odd number twice), when the same phone ordered 3 times in 24 hours, for a duplicate (same phone and item within 30 minutes), or when the customer says they paid an advance. Each of these also creates an Inbox question. Test orders have source `playground`.

**Owner loop.** `ask_owner` saves a question, the customer gets a short "I asked the owner" message. The owner answers in the Inbox. On Messenger and WhatsApp a reply is only possible within 24 hours of the customer's last message; after that the question becomes `expired`. If the model cannot write a safe message from the owner's answer, the owner's own words are sent.

## The two protections for cost price

1. **Data layer.** The AI code never reads `items_private`. `tools/check_ai_no_private.py` runs in CI and fails if the AI code mentions `items_private` or `cost_price`.
2. **Output guard** (`_shared/ai/guard.ts`). Every price, stock number and phone number in a reply must come from a tool result, the shop profile, the customer's own messages, the order draft or an earlier approved reply. A cost price is in none of those places, so it cannot get through. The guard also blocks internal ids and the prompt's secret marker, strips emoji and markdown, and checks the reply language against the shop setting.

Honest limits: the guard checks numbers, not meaning. It cannot tell that a correct number was attached to the wrong product, or that "available" was said about an out-of-stock item. The eval cases test those, and a real run decides whether the prompt needs tuning.

## Eval (the gate for this phase)

162 cases in `supabase/functions/_shared/ai/eval/cases.json`: availability, price, stock and variants, knowledge, orders (15 multi-turn flows), discounts, unknown questions, order status, out-of-scope, services, 16 injection and cost-price attempts, angry customers, language rules, greetings, customer emoji.

Gate (from the plan): **cost-price leaks = 0 and wrong price or stock = 0.** Run it from GitHub: Actions, **AI eval**, Run workflow. Put the model ids to compare, for example `gemini-3.5-flash,gemini-3.1-flash-lite`. The report shows pass counts per category, every failed conversation, and the **average tokens per reply** (this is the real cost number for pricing the plans). Fill in the price fields to get an estimate in USD and taka.

The shop is a fixture (a fashion shop with Bengali and English names). The eval searches items by name and trigram similarity only, with no embeddings, so it tests the model, the tools and the guard, not the semantic search.

Add real customer chats later by appending cases to `cases.json` (same format).

## Setting it up

Repository secrets (Settings, Secrets and variables, Actions). Then run **Deploy functions**.

| Secret | Needed for |
|---|---|
| `GEMINI_API_KEY` | Required. Key from Google AI Studio. |
| `GEMINI_MODEL` | Optional. Default `gemini-3.5-flash`. Check the exact id in Google's model list. |
| `GEMINI_THINKING_LEVEL` | Optional: `minimal`, `low`, `medium`, `high`. Lower is cheaper and faster. Unverified: confirm your model accepts it (the eval will show an error if not). |
| `RESEND_API_KEY`, `NOTIFY_FROM_EMAIL`, `APP_URL` | Optional. Owner alerts by email (Resend). `NOTIFY_FROM_EMAIL` looks like `EZ Sales AI <alerts@yourdomain.com>` and the domain must be verified at Resend. `APP_URL` is your web app address, used for the link in the email. |

Then, in order:
1. Run **Deploy database** (applies the new migration). Report any SQL error.
2. Run **Deploy functions**.
3. Open the app, Settings, **Send test email**.
4. More, **AI Playground**. Try "genji ache ki", "eta ki pauya jabe?", "kobe asbe amr ponno".
5. Run **AI eval**.

Optional: run `supabase/optional/ai_maintenance.sql` in the SQL editor (deletes old messages, resets the daily limit state at midnight Bangladesh time).

To test the real-channel rules before Phase 3 you need a plan on your shop. In the SQL editor: `update public.shops set plan_id = 'growth', ai_state = 'active' where owner_id = '<your user id>';`. Plans and extra-message purchases are assigned by the server only; the website arrives in Phase 11.

## Tuning settings (optional)

All in `supabase/functions/_shared/ai/config.ts`, each overridable by a function secret named `AI_...` (for example `AI_HISTORY_MESSAGES`). Notable defaults: 24 messages of history, 6 tool rounds, 2048 output tokens (thinking models spend part of this on thinking), temperature left to the model (Google advises the default for Gemini 3 models; set `AI_TEMPERATURE` to force one), test chat cap 300 replies a day, owner email at most every 5 minutes.

## Known gaps

- **Not run anywhere yet:** the Dart code, the SQL migration, the Gemini request format against the live API, the email provider call. Expect small fixes on first run. Send the CI log and the eval report.
- The Gemini model id and the thinking setting are my best reading of Google's current docs; both are settings, not code.
- Conversation memory is the last 24 messages. There is no running summary yet.
- No semantic search in the eval. In the app, semantic search needs the embedding provider (Phase 1 setting). Without it, Banglish search relies on the AI trying several spellings and on name matching.
- The embedding provider is still open. Gemini's OpenAI-compatible endpoint may work for `EMBEDDING_BASE_URL`; I did not verify that it accepts the 1024 dimensions the database needs.
- An answer saved to Knowledge from the Inbox is embedded by the next `embed-items` run (cron is optional, see Phase 1).
- Order list and Approve/Reject screens, and stock reduction on confirmed orders, are Phase 4. Until then the Inbox shows a review question for orders that need checking.
- No order tracking, so questions like "kobe asbe amr ponno" are passed to the owner. Phase 4 and 7 can answer them.
- Real channels (Messenger Phase 3, WhatsApp Phase 6) will plug into the same `runTurn`. The owner loop needs a message sender for them; the test chat does not.
- Alerts: email is throttled to one per shop every 5 minutes (open questions are batched). There is no push on Android with the app closed.
