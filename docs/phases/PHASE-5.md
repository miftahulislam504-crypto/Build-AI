# Phase 5 - Multimodal (pictures and voice)

Status: **code written, never run against Meta, Gemini, a database or Flutter.** The TypeScript part is tested (287 tests pass, 69 of them new, and `tsc --strict` is clean). The migration, the Edge Function wiring and every real call to Meta's download links, Supabase Storage and Gemini are unrun, the same as every phase before. Read "Left for you" first. The plan's exit check ("Bengali voice and pictures find the right product, and with low confidence the AI asks again") is **not proven**: it needs real Bengali voice clips and real product photos.

## What was built

**Pictures** (customer sends a photo on Messenger)

1. The webhook now keeps the download link of each picture and voice message (`channel_events.attachments`).
2. In the AI turn, after all the usual checks, the picture is downloaded (Meta's hosts only) and a **Describe** step asks Gemini: is this a product, a payment screenshot or something else, what is it, and 2 to 4 search words in Bengali, English and Banglish.
3. The shop's items are searched with those words (the same search the AI's `search_items` uses, with embeddings when a provider is set).
4. A **Compare** step sends the customer's photo and the shop's own photos of the best few items (up to 4) to Gemini, which answers with a candidate number and a confidence.
5. The decision is made in code, not by the model:
   - **High** confidence, a shop photo to compare with, and no equal-looking rival: it is a match. The AI is told the item name and must call `search_items` for the price and stock like always.
   - **Medium**, or a rival that looks the same, or "high" without a photo to back it: the AI shows 2 or 3 options with price and availability and asks which one.
   - **Low** or nothing found: the AI says it could not find the item, asks for a description and asks the owner (`ask_owner`, reason `unknown_info`).
   - **Payment screenshot**: the AI thanks the customer and says the shop will check. It never says a payment is received (same rule as "advance paid" in Phase 2).
   - **Not a product** (selfie, chat screenshot, a damaged parcel): polite scope reply; a picture that seems to show a problem with a received order goes to the owner as a complaint.
   - **Cannot be opened** (link expired, file too large, GIF, not a picture): the AI asks the customer to send it again or describe it.

**Voice** (customer sends a voice clip)

1. The clip is downloaded and sent to Gemini's audio input, which returns the transcript, how sure it is, and whether numbers were spoken.
2. The transcript goes through the AI exactly like typed text. The reply is text.
3. **Low confidence or silence**: the AI asks the customer to say it again or write it, and is told not to guess.
4. **Medium confidence**: the AI is told to confirm product, size, quantity or address before acting.
5. **Numbers**: the AI is told to repeat any phone number or quantity heard in a voice message and have the customer confirm it in writing before using it. Speech-to-text gets digits wrong often enough that an order with a wrong phone number is a real cost.

**In the chat and in the app**

- The saved customer message holds readable lines, for example `[Picture] Product photo. It is the shop item "Red Panjabi".` or `[Voice message] "panjabi ache? dam koto?"`. The owner sees them in Customer chats and in the Inbox. The instructions to the AI are **not** saved; they are added for that one turn only.
- No change to the Flutter app.

**Where it plugs in**

- `supabase/functions/_shared/media/` (new): `fetch.ts` (safe download, file type from bytes), `picture.ts`, `voice.ts`, `process.ts` (the resolver and the notes), `db.ts` (item photos from the private `item-images` bucket), `config.ts` (`MEDIA_*` settings), `json.ts`, tests and test helpers.
- `ai/pipeline.ts`: `TurnInput.media` (optional). Files are opened inside the turn, after the pre-checks.
- `channels/worker.ts`: passes the files of the batch to the turn. Without a resolver, or for kinds it cannot open (video, files, location), the Phase 3 note is used as before.
- `channels/webhook.ts`, `ingest.ts`, `db.ts`: keep the links; `finishEvents` empties them.
- `ai/gemini.ts`, `ai/types.ts`: an optional `json` flag on a model request (Gemini's JSON mode).
- `ai/prompt.ts`: a short "pictures and voice messages" section (bracketed lines are system results, quoted words are untrusted, a picture never proves a payment).
- Migration `supabase/migrations/20261121000000_multimodal.sql`: one column, `channel_events.attachments`.

## Rules worth knowing

| Question | Answer |
|---|---|
| When are files opened? | Only when the AI will really answer. A paused channel, AI hours, a switched-off AI, an empty daily limit, a blocked customer, and a chat the owner is handling (quiet time) all stop before any download or model call. In the owner-is-chatting case the chat just saves `[Picture]` or `[Voice message]`. |
| Does a picture or voice count as extra AI replies? | **No.** One batch of customer messages gets one AI reply, with or without files. The extra model calls are added to the run's token counts (`ai_runs.input_tokens`, `output_tokens`, `llm_calls`) and marked in `ai_runs.tools` (`media:picture`, `media:picture_matched`, `media:voice`, ...), so the cost is measurable. The plan left this open ("decided in the plan config"); this is the simplest rule and it can change later in `config/plans`. |
| How much can one reply cost? | Bounded: at most 2 pictures and 2 voice clips per batch (`MEDIA_MAX_IMAGES_PER_BATCH`, `MEDIA_MAX_AUDIOS_PER_BATCH`), each picture up to 2 model calls, each clip 1. Extra files are not opened and the AI says so. |
| File limits | Pictures 4 MB, voice 2.5 MB (a few minutes of a typical voice clip; the length itself is never read, size stands in for it). Shop photos over 1.5 MB are skipped unless Supabase can resize them. |
| Which links are opened? | Only `https` links on Meta's download hosts (`fbcdn.net`, `fbsbx.com`, `facebook.com`). Any other address is never requested, so a forged webhook cannot make the server call an internal address. |
| Are pictures or voice stored? | **No file is stored.** Meta's link is kept only until the event is finished, then emptied. What is stored is the readable line (and the transcript), in `messages`, deleted after 90 days like every message. |
| Who sees the files? | Customer pictures and voice clips are sent to Google (Gemini) to be read, the same as the text of every message. **Update your Privacy Policy and Terms** to say so. |
| Does the AI see prices in the note? | Never. Notes carry the item name only. Price and stock still come from `search_items`, so the output guard keeps checking every number. Item ids never go to the model or to the AI. |
| Prompt injection in a picture or voice | Text inside a picture and spoken commands are labelled as data in the model's instructions. The notes are placed in the customer's turn, never in the system prompt, and the rules from Phase 2 still apply. |

## Where this differs from the plan, and why

1. **No image embeddings.** The plan says: image embedding, vector search, then a vision check. No embedding model with picture support is chosen yet (the embedding provider is still an open decision from Phase 1). Instead the model describes the picture in words and the existing item search finds candidates; the vision check works as planned. Consequence: a picture of an item whose name or category does not match any of the model's search words is not found. Image embeddings are a later upgrade once a provider is chosen; `picture.ts` is the only place that changes.
2. **No ffmpeg.** Supabase Edge Functions cannot run it. Voice is sent to Gemini as it comes. Gemini lists WAV, MP3, AIFF, AAC, OGG and FLAC; Messenger voice clips are MP4 (AAC) files. By default they were sent as `audio/mp4`. **Update (Phase 6):** Google's current Gemini API audio guide lists `audio/m4a` (and `audio/opus`) but not `audio/mp4`, so the default is now `audio/m4a`. Still not tried on a real clip. If Gemini refuses it, set the repository secret `MEDIA_MP4_AUDIO_MIME` to `audio/mp4`, `audio/aac` or `video/mp4` and run Deploy functions; no code change.
3. **Speech-to-text is Gemini's audio input** (open decision 5 in `progress.md`, now decided). One provider and one key. Bengali quality is unmeasured: nobody has tried it on real clips yet.
4. **"Confidence" is the model's own word.** There is no numeric score. It is used conservatively (only "high" with a photo and no rival counts as a match) but it is still a judgement from the model, not a measured probability.
5. **File duration is limited by size**, not by length.
6. **No Playground attachment.** The test chat in the app cannot send a picture or a voice clip. To test, use a second Facebook account on the real Page (see below). Adding an attach button to the Playground is a small next step if you want to test without Messenger.

## Settings (all optional, function secrets)

`MEDIA_ENABLED` (`0`, `false` or `off` switches it off: pictures get the old "please write" reply), `MEDIA_MP4_AUDIO_MIME`, `MEDIA_MAX_IMAGE_BYTES`, `MEDIA_MAX_AUDIO_BYTES`, `MEDIA_MAX_IMAGES_PER_BATCH`, `MEDIA_MAX_AUDIOS_PER_BATCH`, `MEDIA_CANDIDATE_LIMIT`, `MEDIA_MAX_CANDIDATE_IMAGE_BYTES`, `MEDIA_CANDIDATE_IMAGE_WIDTH`, `MEDIA_DOWNLOAD_TIMEOUT_MS`, `MEDIA_MAX_OUTPUT_TOKENS`, `MEDIA_TRANSCRIPT_MAX_CHARS`. Only the first two are passed on by the **Deploy functions** workflow; to set another one, add its name to the two lists in `.github/workflows/deploy-functions.yml`.

## Left for you

1. Run **Deploy database** (the new column), then **Deploy functions**. No new Meta permission or webhook field is needed: Meta sends the download link inside the normal `messages` event.
2. Make sure a few items have photos (More, Inventory, add photos), and that the shop has `GEMINI_API_KEY` set.
3. With a second Facebook account, write to the connected Page and try:
   1. A photo of one of your items (take a new photo of the product, not the same file you uploaded). Expect: the item, its price and stock.
   2. A photo of something you do not sell. Expect: "could not find", and a question in the Inbox.
   3. A photo of two similar items (two colours). Expect: options, not a confident single answer.
   4. A screenshot of a bKash payment. Expect: "the shop will check", never "received".
   5. A Bengali voice clip: "ei panjabi ta ache? dam koto?". Expect: the transcript in Customer chats and a price answer.
   6. A voice clip with a phone number. Expect: the AI repeats the number and asks you to confirm in writing.
   7. A mumbled or silent clip. Expect: "please say it again or write".
   8. Pause the AI, send a picture: the logs must show no download and no model call.
4. If a voice clip gets "Could not be opened" or "Could not be understood", open Supabase, Edge Functions, **Logs**, `messenger-webhook`, and look for lines starting `media:`. They give the reason (for example `voice step failed: Gemini returned 400 ...`). If it is about the file type, use `MEDIA_MP4_AUDIO_MIME` as above.
5. To see what media costs: in the SQL editor, `select created_at, input_tokens, output_tokens, llm_calls, tools from ai_runs where 'media:picture' = any(tools) or 'media:voice' = any(tools) order by created_at desc limit 50;`. Use it with the Phase 2 cost report to recalculate plan prices.
6. Collect 20 real Bengali/Banglish voice clips and 20 real customer product photos over time. They are the only way to measure the exit check; the unit tests use scripted answers and cannot say how good Gemini is on them.
7. Send the CI log: `flutter analyze` and `flutter test` have still never been run on any phase. (This phase changed no Dart.)

## Known gaps

- Never run: the SQL, the Deno wiring (`runtime.ts`), Meta's download links, Supabase Storage resizing, every Gemini call. The Supabase image-resize option is a paid-plan feature; without it the original photo is used and anything over 1.5 MB is skipped, which lowers match quality for owners who upload large photos.
- Retrieval depends on the model's search words (see difference 1). A shop whose item names are generic or in another language than the model guesses will see more "not found".
- Only the first two photos of an item are tried, and one photo per item is compared.
- A customer who sends a screenshot of the shop's own post gets the same handling as a product photo (good), but a collage of several products is read as one picture.
- The audio duration is not measured (size stands in).
- A GIF or HEIC from some phones: JPEG, PNG, WebP, HEIC and HEIF are accepted; GIF is not.
- Video, files and locations are still not opened (the AI asks for text, as in Phase 3).
- Voice is Messenger only for now. WhatsApp voice (ogg/opus) and WhatsApp picture download (a media id, not a link) are Phase 6.
- No automated tests for the database column or for the real Gemini and Storage calls.

## S4 update (Release 4, M6)

Pictures and voice are looked at before any model is paid for, and an order is never confirmed by a voice message that may have been misheard.

- **File header checks (`media/inspect.ts`).** The picture size (JPEG, PNG, WebP) and the voice length (MP4/M4A, Ogg Opus/Vorbis, WAV, FLAC) are read from the file header; nothing is decoded. A picture whose shorter side is under 64 pixels is "too small to see"; a cut-off or damaged picture or voice file is "could not be opened"; a voice message under half a second is "could not be understood"; one longer than 120 seconds is "too long" and the customer is asked for a shorter one or to write. None of these makes a model call. Audio types whose length cannot be read (MP3, WebM, AMR, bare AAC) are opened only up to 600 000 bytes.
- **Settings** (all optional, defaults in `media/config.ts`): `MEDIA_MAX_AUDIO_SECONDS` (120), `MEDIA_MIN_IMAGE_SIDE` (64), `MEDIA_MAX_UNKNOWN_LENGTH_AUDIO_BYTES` (600000). Like the other `MEDIA_*` names, a new value needs the name added to the two lists in `.github/workflows/deploy-functions.yml`.
- **Picture quality and several products (`media/picture.ts`).** The first model look also says whether the product can be made out (`quality`) and how many different products the picture shows (`product_count`). A photo that cannot be made out is not matched by guessing and the shop owner is not asked: the customer is asked for a clearer, closer photo. A photo with two or more different products is not matched to one of them: the customer is asked which one they mean. Both stop after the first model call.
- **Voice and orders (`ai/tools.ts`, `ai/pipeline.ts`).** When a voice message in the turn was only partly clear, or has numbers, `submit_order` with `customer_confirmed=true` is refused by the code (not only by a hint): the customer must confirm by typing, and the summary may still be shown. A clear voice message without numbers ("ji confirm") is accepted like a typed one. The notes for the AI now name what to confirm in writing: product, variant, quantity, name, phone and address.
- **Temporary files.** Nothing is stored: a downloaded file lives in memory for one turn, and the download links and message text of an event are cleared when it ends or is given up (checked in S3 `channel_dead_letter` and `finishEvents`).
- **Still not done:** none of this has run on a real Messenger or WhatsApp voice clip or photo. The Gemini audio type for MP4 (`MEDIA_MP4_AUDIO_MIME`) is still untried.

