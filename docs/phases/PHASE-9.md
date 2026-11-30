# Phase 9 - Content Generator

Status: **code written, never run against Gemini, a database or Flutter.** The TypeScript part is tested (**73 new tests, 588 in all, all pass**, `tsc --strict` with `noUnusedLocals` is clean). The migration, the two Edge Functions and the Flutter screens have never run, and the Dart was written without a compiler or `flutter analyze` (none is installed here), as in every phase before. The plan's exit check ("all outputs come out right in three languages") needs a real Gemini run: the tests use scripted model answers, so they prove the checks and the plumbing, **not the quality of the writing**.

## What was built

**The writer** (`supabase/functions/content/`, `supabase/functions/_shared/content/`)

- The owner picks a product, what to write (**Short post** or **Full post**) and a language (**Bengali**, **English** or **both**). One request gives, per language:
  - Short post: a **hook** (the first line, built for Reels), a few short lines, a call to action.
  - Full post: a **headline**, a story-based post of three to five short paragraphs, a call to action.
  - Both: a **pinned comment blueprint** in three parts, each ready to paste: *Answer* (the question people ask first: price, sizes), *How to order*, *Question* (starts replies).
  - "Both" languages gives two complete versions, each written natively (not translated word for word).
- **The product comes from one of three places:** an item of the shop (name, category, description, attributes, price, variant names, and **nothing else**: the cost price is never read, and the CI script `check_ai_no_private.py` now scans the content code too), the owner's own words (name, features, price, notes), or a **photo** (the model reads it into a name, a category and a few things it can see; the photo is not stored; a feature with a number in it is dropped, so a price printed in the picture cannot become a "fact").
- **Reels hook validator.** A hook should be at most **125 characters** (Unicode code points, the same count in the server and in the app). Going over is not an error: the owner sees a counter ("136 of 125 characters, 11 over") and a **shorter suggestion** (whole sentences first, then clauses, then words, never mid-word, never ending on a comma or "and") with a **Use this** button. No red, no block. The hook can be edited and the counter follows. `hook.ts` and `lib/features/content/domain/hook_validator.dart` are the same algorithm, with the same test examples.
- **Bangladeshi brand strategy.** The prompt carries a short style guide with two house styles, chosen from the product and the shop's business type: **value** (benefit and use first, price easy to find, an obvious next step: for everyday goods such as electronics, grocery, home, health) and **heritage** (feel, craft, occasion, one small story, warm and refined: for fashion, crafts, beauty, gifts). Plan deviation, said plainly: the plan names Daraz and Aarong; the guide is written from their general tone, I did not study their posts and no wording is copied.
- **Season-smart hooks.** `content_seasons` (the plan's `config/season_calendar`) holds 8 rows: Ramadan, Eid-ul-Fitr, Eid-ul-Adha, Pohela Boishakh, Pohela Falgun, winter, summer, monsoon. Islamic dates are worked out with the tabular Islamic calendar and checked in tests against the 2026 and 2027 dates (they agree within a day). Because the moon decides, each row has **`date_adjust_days` (-1, 0, +1)**, the plan's "Admin adjusts one day": set it in the SQL editor (`supabase/optional/content_admin.sql`) until the Admin exists in Phase 11. The writer is told which occasion is on or coming (at most two, occasions before long seasons) and **never to write a calendar date**, only "coming soon" or "this Eid". The app shows "Coming up: Eid-ul-Adha, in about 5 days".
- **Daily sample chips.** Nine categories (fashion, electronics, food, beauty, home, grocery, kids, health, gifts and accessories), six built-in sample products each in English and Bengali. Once a day at 02:00 Bangladesh time the database cron calls `content-worker`, which asks the model for fresh chips per category (aware of the season) and stores them in `content_chips`. **The app only reads that cache** (through the `content` function); before the first run, or when the model is down, it shows the built-in chips. Tap a chip to fill in the product name (Bengali or English to match the chosen language).
- **Credits.** One credit per generated draft (both languages together are one). The monthly allowance is `plans.content_credits_per_month` (Starter 20, Growth 60, Pro 150, Scale 400), counted per Bangladesh month in `content_usage`. The credit is taken in one database step that two requests cannot both win, **before** any model call, and **given back** when a draft cannot be made. **Deleting a draft from the history does not refund its credit.** A shop with no plan has no credits. Extra content credits for sale and the `credits` ledger of the plan (kinds `content`, `ad_plan`) come with billing in Phase 11.
- **History.** Every finished draft is saved in `content_history` (the owner reads and deletes their own through row level security) and opens again for free.

**The checks every draft passes (`guard.ts`)** before the owner sees it. A failing draft gets **one** second try with every problem listed, then the credit is given back and the owner is told. A draft fails when it:

- is not the JSON asked for, or lacks a field or a language;
- is in the wrong script (Bengali version not mostly Bengali, English version with Bengali);
- names **any amount in taka that is not the shop's price** (even "1 taka"), or any other number, phone number, link or hashtag that is not in the facts or the owner's notes (days to an occasion and this and next year are allowed);
- promises something the facts do not: free delivery, a guarantee, a warranty, a refund, a discount or offer, a percentage. Said in the owner's own notes, they are facts.

Emoji are removed quietly when the shop has them off (the existing AI setting). A hook over 125 characters is **not** a failure.

**In the app (Flutter, `lib/features/content/`)** More, **Content** (was "Coming soon"): credits left, the occasions coming up, product source (type it in, from inventory, from a photo), sample chips by category, price and notes, kind, language, **Write**. Each draft shows one card per language: editable hook with counter and suggestion, post, **Copy post**, the three pinned parts and **Copy pinned comment**. **History** lists earlier drafts. Black and white, no emoji, no new packages.

## Where it plugs in

- `supabase/migrations/20261126000000_content.sql`: `content_seasons` (with the seed), `content_chips`, `content_usage`, `content_history`, and `content_reserve`, `content_finish`, `content_release`, `content_credit_status`, `content_month_start`. Seasons and chips are server-only (no policy, no grant); usage and history are the owner's to read, history also to delete; the functions are callable by the service role only.
- `supabase/functions/content/` (sign-in required: `status`, `chips`, `generate`), `supabase/functions/content-worker/` (daily chips, service role only), `supabase/functions/_shared/content/` (`hook.ts`, `seasons.ts`, `chips.ts`, `prompt.ts`, `guard.ts`, `service.ts`, `db.ts`, `types.ts`, tests, `testing/`).
- `supabase/optional/content_cron.sql` (daily chips), `supabase/optional/content_admin.sql` (seasons, plans, usage, token cost).
- `tools/check_content.py` + a CI step: row level security everywhere, the two server-only tables give the app nothing, the app may only read usage and read or delete history, every function is revoked from the app's roles, **the season seed equals the season rows the tests use**, no mention of cost prices.
- Reused, not rewritten: `LlmProvider` and Gemini config, the text helpers of the AI guard (numbers, script share, emoji), the media helpers (image type check, model JSON reading), `authenticateOwner`, the Flutter widgets, router and `file_picker`.
- **Not changed:** the AI agent, orders, couriers, the fraud network. The Phase 8 follow-up is separate (see `PHASE-8.md`).

## Left for you

1. **Deploy database** (`20261126000000_content.sql`), **Deploy functions** (`content`, `content-worker`). Check: `select count(*) from public.content_seasons;` is 8, and `select content_credits_per_month from public.plans;` shows 20, 60, 150, 400.
2. **Set a plan on your test shop** (a shop with no plan has no content credits): `update public.shops set plan_id = 'growth' where id = '...';` (until Phase 11 sells plans).
3. Optional: run `supabase/optional/content_cron.sql` (daily chips). Without it the built-in chips are shown.
4. **Try it with real Gemini**, because this is the part nobody has seen: a short post and a full post, in Bengali, English and both, from an item, from typed words and from a photo. Judge the **Bengali** (natural, polite, not machine-like), the hooks, and whether pinned comments are useful. Send me what you dislike and I will tune the prompt. The same `GEMINI_API_KEY` and model as the agent are used; the cost per draft is unmeasured (`content_admin.sql` shows tokens per day, `content_history` keeps them per draft). Add this to the Phase 2 cost measurement.
5. Check the **occasion dates** the first time one is near. If Bangladesh's Eid is a day after the table's, set `date_adjust_days = 1` for that row (`content_admin.sql`).
6. Send the CI log: `flutter analyze` and `flutter test` have never been run on any phase.

## Known gaps

- **Never run.** Writing quality, Bengali quality and the model's JSON discipline are unknown. The guard is deliberately strict and **may reject good drafts** (for example the word "offer" or a small number it cannot match to the facts); after two tries the owner gets "could not be made safe, no credit used". If that happens often, tell me which messages and I will loosen the right rule.
- **Share:** only **Copy** (post and pinned comment), no system share sheet. A share sheet needs the `share_plus` package; I could not check here that it resolves with your Flutter version, and a bad dependency would break every build. It is a one-line addition when you want it.
- **Photo size:** under 3 MB, sent inside the request. The app cannot shrink a photo (no image package), so a big phone photo is refused with a message. HEIC is accepted by the server but only if the picker returns it as a supported type.
- The sample chips are written by the model once a day and are not checked by a person. They have no digits, links or odd symbols, and they only fill a text box.
- Hijri dates come from a table formula, not from a sighting; use `date_adjust_days`. Christmas, Durga Puja, Language Martyrs' Day and Independence and Victory Days are **not** in the calendar (the last three are days of remembrance, so I left them out of selling hooks; add rows if you want others).
- `content_usage` is not given back if the function stops between taking the credit and writing the draft (a rare crash); the half-written row is cleaned up after an hour.
- No extra content credits for sale and no `content` line in the plan ledger yet (Phase 11). The first generation of a month, the 1st in Bangladesh time, starts a new count.
- The model's thinking level (`GEMINI_THINKING_LEVEL`) applies to content too; a high level makes posts slower and costlier. Consider a lower one if you use the same key and model for both.
