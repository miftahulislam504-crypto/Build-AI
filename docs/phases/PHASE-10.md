# Phase 10 - Ad Plan Generator

Status: **code written, never run against Gemini, a database or Flutter.** The TypeScript part is tested (**69 new tests, 657 in all, all pass**, `tsc --strict` with `noUnusedLocals` is clean for the new code). The migration, the Edge Function and the Flutter screens have never run, and the Dart was written without a compiler or `flutter analyze` (none is installed here), as in every phase before. Whether the plans are *good* (useful, correct for Bangladesh, written in natural Bengali) is unseen.

This delivery also contains the **Phase 8 follow-up of 27 Nov 2026** (a daily limit on My Customers flags): see `PHASE-8.md`.

## What was built

**The planner** (`supabase/functions/ad-plan/`, `supabase/functions/_shared/adplan/`)

- The owner chooses a **goal** (chats on WhatsApp, chats on Messenger, sales on the website, visits to the website, reach), a **product** (from inventory or typed in), an optional **category**, an **area** (any of the eight divisions, or the whole country, plus districts as text), a **budget** (daily or total, in whole taka, and how many days, 7 to 30) and the **language of the plan** (Bengali or English; the ad copies are always Bengali). Optional notes (an offer the shop really runs).
- A plan is made by a **background job**. The request answers at once with the plan's id, the job runs after the answer (`EdgeRuntime.waitUntil`), and the app watches the plan's row (every 4 seconds while it runs). The owner can leave the screen: the plan is saved in History and an **email** says when it is ready or could not be made (there is no push service in this project, so, as for the other alerts, it is an email; a new switch, **Ad plan ready**, is in Settings).
- A **stronger model with deep reasoning.** The ad plan starts from the chat model's Gemini settings and changes only what it needs (`adplan/config.ts`): `ADPLAN_MODEL` (default: the chat model), `ADPLAN_THINKING_LEVEL` (default `high`; or `ADPLAN_THINKING_BUDGET` for Gemini 2.5), `ADPLAN_MAX_OUTPUT_TOKENS` (default 16000, because thinking counts), `ADPLAN_TIMEOUT_MS` (110 s per call), `ADPLAN_RUN_BUDGET_MS` (130 s: after that the job does not start a second try). One `GEMINI_API_KEY` serves both. **Set `ADPLAN_MODEL` to the strongest Gemini model you can use**; I do not know which model names your key can call.
- **One credit per plan, one plan at a time.** The monthly allowance is `plans.ad_plans_per_month` (Starter 1, Growth 3, Pro 8, Scale 20: the plan's table, already in the database). The credit is taken in one database step **before** the model is called; a plan that **fails gives its credit back** (a failed plan stays in History as "Not made"). Deleting a finished plan never gives a credit back; opening one is free. A second plan cannot start while one is being written (`busy`). A job that is lost (the function was stopped) is failed after `stale_minutes` (15) and its credit comes back the next time the owner opens the screen.

**What the plan contains**

- **Day-by-day checklist:** Day 1 set up, Days 2 to 7 learn, Day 7 onward read and scale (three to eight steps each).
- **Two ready-to-paste Bengali ad copies** (angle, headline, text, call to action), each with a Copy button.
- **Targeting suggestions** for the area and category (location, audience, up to six interests, notes), and **Advantage+, Pixel and Reels guidance** put to use for this shop and goal.
- **Budget split in exact taka.** The model only proposes *percentages* (three to five parts, whole numbers, adding up to exactly 100). The code turns them into amounts that add up to the total to the taka (largest remainder), with a per-day figure.
- **BD benchmarks** (CPM, CPC, CTR, cost per message) from the config table `ad_benchmarks`, **never written by the model**: the guard rejects a plan that writes a benchmark number. Always shown as **estimates**, with a label saying whether the range is "a rough range" or "from measured data". From them the code works out **what to expect** (chats, link clicks or views over the whole run; never a promise; a sales plan gets clicks only, because no benchmark says how many clicks become orders).
- **Link to the AI agent for chat goals** (the plan's "Click-to-WhatsApp/Messenger: build the plan with the agent in mind"): the code reads the real state of the shop's channel (connected? needs reconnecting? paused? WhatsApp mode?) and the plan's daily AI replies, and works out how many chats a day the budget can bring against how many chats the AI replies can answer (5 to 7 replies a chat, the plan's own figure, in `ad_plan_settings`). The verdict (ok, tight, over, not connected, paused, no plan) and its notes are shown in the plan ("Your AI agent") and given to the model so the checklist includes getting the agent ready.
- **Season-aware:** the Content Generator's occasion calendar is reused, so a plan can be timed around the coming Eid (the model never writes a calendar date).
- **What Ads Manager looks like now:** the table `ad_knowledge_pack` (the plan's `config/ads_knowledge_pack`): versioned, dated, one active version, injected into the prompt. Every plan records the version it was written with and shows "Written with Ads Manager notes version N, dated ...". Version 1 was written on 26 Nov 2026 (see below).
- **History:** every plan is saved in `ad_plans`; the owner reads and deletes their own through row level security; reopening is free.

**The checks every plan passes (`guard.ts`)**, with **one** second try (all problems listed) and then the credit back. A plan fails when it:

- is not the JSON asked for, lacks a part, has too few or too many steps, does not have exactly two complete ad copies, or has a budget split that does not add up to 100;
- is in the wrong script (the plan text must match the chosen language; ad copies must be Bengali);
- names an amount of taka that is **not the daily budget, the total budget or the shop's price**; writes a **benchmark number**; or writes a percentage or any other number that is not in the facts, the budget, the days of the plan, the split's own percents or the knowledge pack (age ranges are allowed);
- promises a result ("guaranteed", ROAS), or has a phone number, a link or a hashtag;
- (ad copies only, they face customers) names a price that is not the shop's, or promises free delivery, a guarantee, a warranty, a refund, a discount or a percentage that the facts do not. Said in the owner's own notes, they are facts.

Emoji are removed quietly when the shop has them off. The product details, notes, knowledge pack and benchmarks are given to the model as **data**; the prompt tells it to ignore any instruction inside them.

**In the app (Flutter, `lib/features/ad_plan/`)** More, **Ad plan** (was "Coming soon"): credits left, the form, **Make the plan**, a progress panel while it is written, then the finished plan with **Copy** on each ad copy and **Copy the whole plan**; **History** (open, delete). No new packages.

## Where it plugs in

- `supabase/migrations/20261128000000_ad_plans.sql`: `ad_plan_settings`, `ad_benchmarks` (4 seeded placeholder ranges), `ad_knowledge_pack` (version 1 seeded), `ad_plan_usage`, `ad_plans`, `shops.notify_ad_plan`, and `adplan_reserve`, `adplan_finish`, `adplan_fail`, `adplan_expire_stale`, `adplan_credit_status`, `adplan_agent_info`. Settings, benchmarks and the pack are server-only (no policy, no grant); usage and plans are the owner's to read, plans also to delete (not while running); the functions are callable by the server only. It reuses `content_month_start()` from Phase 9.
- `supabase/functions/ad-plan/` (sign-in required: `status`, `start`), `supabase/functions/_shared/adplan/` (`budget.ts`, `agent.ts`, `prompt.ts`, `guard.ts`, `service.ts`, `config.ts`, `notify.ts`, `db.ts`, `types.ts`, tests, `testing/`).
- `supabase/optional/adplan_admin.sql`: edit benchmarks, publish a new knowledge pack version, limits, plan credits, and queries for token cost and failures. The Admin screen itself stays in Phase 11.
- `tools/check_adplan.py` + a CI step: row level security everywhere, server-only tables give the app nothing, the app may only read usage and read or delete plans (a running plan cannot be deleted), every function is revoked from the app's roles, **every seeded benchmark is labelled `placeholder`**, the seed and settings equal the test fixtures, the numbers come from code, no mention of cost prices. The cost-price scan (`check_ai_no_private.py`) now covers the ad plan code too.
- Small changes to existing code: `content/guard.ts` now **exports** seven small helpers (no logic change); the Content screen's item picker is now public (`ItemPickerSheet`, renamed from `_ItemPicker`); `Shop` and Settings got the `notify_ad_plan` switch; the router and the More list; the deploy workflow lists the optional `ADPLAN_*` secrets.
- Reused, not rewritten: `LlmProvider` and the Gemini provider, the content item reader, seasons and prompt retry text, the text helpers of the AI guard, the model JSON reader, the email sender, `authenticateOwner`, and the Flutter widgets.
- **Not changed:** the AI agent, orders, couriers, the fraud network (apart from the 27 Nov follow-up), the Content Generator's behaviour.

## Where the numbers and Ads Manager facts came from (read this)

- **Benchmarks are placeholders.** I did not have Bangladesh Ads Manager data. The seeded ranges (CPM 60 to 250 taka, CPC 3 to 12, CTR 0.8 to 2.5 percent, cost per chat started 10 to 50) are my **rough guesses**, labelled "Estimate, a rough range" in the app, and CI fails if one is seeded as measured. They are not good enough to give owners for real money. **Replace them with your own numbers** before launch (`supabase/optional/adplan_admin.sql`). The plan's own warning applies: do not claim results without your own data.
- **The knowledge pack (version 1)** was written on 26 Nov 2026 from a few searches of Meta's developer pages (the Marketing API v25.0 changelog on the end of the separate Advantage+ shopping and app campaign types, the Click-to-WhatsApp ad pages, the Conversions API best-practice pages) plus general practice. I did not read Ads Manager itself. The "about 50 results in a week" and "raise the budget in steps of about 20 percent" lines are general guidance, not Meta rules. The plan tells owners to describe steps by purpose, not by button name, because the names change. **Compare it with Ads Manager and publish version 2 before launch**, then once a month.
- **The 72 hours / 7 days question for WhatsApp's free window** (the plan's pricing note) is not decided here: the pack says only that the length is on Meta's pricing page.

## Left for you

1. **Deploy database** (`20261127000000_fraud_reveal_limit.sql`, `20261128000000_ad_plans.sql`) and **Deploy functions** (`ad-plan`). Check: `select count(*) from public.ad_benchmarks;` is 4, `select version, active from public.ad_knowledge_pack;` shows `1 | true`, `select ad_plans_per_month from public.plans;` shows 1, 3, 8, 20.
2. **Set the repository secret `ADPLAN_MODEL`** (and `ADPLAN_THINKING_LEVEL` if the model is a Gemini 3 model; `ADPLAN_THINKING_BUDGET` for 2.5). Without them the chat model is used with high thinking.
3. **Check the time limit of your Supabase plan.** The job runs after the answer and must end before the function's wall-clock limit (as far as I know, 150 seconds on the free plan and 400 on the paid one; please check the current numbers). With deep reasoning a plan may take a minute or two. If plans fail with `timeout`, lower the thinking level, use a faster model, or raise `ADPLAN_TIMEOUT_MS` and `ADPLAN_RUN_BUDGET_MS` only if your limit allows it. A lost job is failed and its credit comes back by itself after 15 minutes.
4. **Give your test shop a plan** (`update public.shops set plan_id = 'growth' where id = '...';`).
5. **Try it with real Gemini**: each goal; a shop with the channel connected and not connected; Bengali and English; a product from inventory and a typed one. Judge whether the checklist is something you would follow, whether the Bengali ad copies are natural, and whether the targeting is sensible for Bangladesh. Send me what you dislike and I will tune the prompt. Look at `select error, count(*) from ad_plans where status = 'failed' group by error` after a few tries.
6. **Replace the placeholder benchmarks and review the knowledge pack** (above).
7. Run the whole CI once and send me the log (`flutter analyze` and `flutter test` have never been run on any phase).

## Known gaps

- **Never run.** Plan quality, Bengali quality, the model's JSON discipline and the thinking time are unknown. The guard is strict and **may reject good plans** (for example a number it cannot match to the facts, such as "after 48 hours", or the word "guarantee" used in a warning); after two tries the owner gets "could not write a plan that passed the checks, no credit used". If that happens often, send me the owner's inputs and I will loosen the right rule.
- **Benchmarks are placeholders and the knowledge pack is from searches, not from Ads Manager** (above).
- **The "what to expect" ranges are arithmetic on those placeholders**: budget divided by a cost range. They say nothing about conversion, product fit or creative quality.
- **No push notification**, only the email and the screen's own refresh (no push service exists in this project). The screen reads the plan every 4 seconds while it is open; there is no Realtime subscription.
- **A running plan cannot be cancelled** by the owner.
- **Copy only**, no share sheet (needs `share_plus`, as in Phase 9). The plan is text; it has no charts.
- **The plan is not tied to the owner's real Ads Manager account.** It does not read their ads or results (that needs Meta's Marketing API and another permission); the owner follows it by hand.
- **Budget floor** (100 taka a day) and the 7 to 30 days range are my own limits, not Meta rules; change them in `ad_plan_settings`.
- **No extra ad plans for sale and no `ad_plan` line in the plan ledger yet** (Phase 11); a month starts on the 1st in Bangladesh time.
- The **eight divisions** are the targeting choices; the districts are free text and are not checked against a list.
- Targeting suggestions are the model's, within the knowledge pack's advice to stay broad. Detailed targeting options in Ads Manager change, so the plan names kinds of interests, not exact Meta categories.
