# Data flow map (Phase 0, 18 Dec 2026)

কোড পড়ে লেখা। প্রতিটি ধাপের পাশে ফাইল ও খোলা ঝুঁকি (R-xx, `RISK_REGISTER.md`) দেওয়া আছে। **[ঝুঁকি]** মানে সেই ধাপে সমস্যা আছে।

## 1. Customer message থেকে AI reply (Messenger ও WhatsApp একই পথ)

```mermaid
flowchart TD
  A[Meta webhook] --> B{signature ঠিক?}
  B -- না --> X[401]
  B -- হ্যাঁ --> C[ingest: pause, schedule, plan যাচাই]
  C --> D[channel_events-এ জমা, duplicate বাদ]
  D --> E[200 ফেরত]
  D --> F[worker: 3.5s debounce]
  F --> G[conversation lock 120s]
  G --> H[pipeline: customer message সেভ]
  H --> I[model + tools, সর্বোচ্চ 6 round]
  I --> J[output guard]
  J --> K[ai_consume_reply: limit ও credit]
  K --> L[assistant message সেভ]
  L --> M[Meta-তে send, 3 চেষ্টা]
  M --> N[event done / failed]
```

| # | ধাপ | ফাইল | মন্তব্য |
|---|---|---|---|
| 1 | Signature যাচাই (`x-hub-signature-256`, raw body) | `messenger-webhook/index.ts`, `whatsapp-webhook/index.ts` | ঠিক আছে |
| 2 | Pause, schedule, disconnect, plan gate; owner-এর echo হলে silence window | `channels/ingest.ts`, `channels/controls.ts` | Pause থাকলে message সেভ হয় না (নকশা অনুযায়ী) |
| 3 | `channel_events` insert; unique `(channel_id, external_id)` দিয়ে duplicate বাদ | `channels/db.ts` | ঠিক আছে |
| 4 | দ্রুত 200 ফেরত, বাকি কাজ `EdgeRuntime.waitUntil`-এ | `messenger-webhook/index.ts` | Function মরলে cron sweep ধরে (R-10) |
| 5 | Debounce, তারপর conversation lock (TTL 120s), event claim | `channels/worker.ts` | Timeout নেই বলে lock শেষ হতে পারে **[ঝুঁকি R-07]** |
| 6 | **Pause ও schedule এখানে একবার দেখা হয়** | `worker.ts` `handleBatch` | পরে আর দেখা হয় না **[ঝুঁকি R-03]** |
| 7 | Customer message সেভ, তারপর silence দেখা | `ai/pipeline.ts` | Retry-তে আবার সেভ হয় **[R-05]** |
| 8 | Context: shop, knowledge, শেষ 24 message; model-এ tool: `search_items`, `get_knowledge`, `update_order_draft`, `submit_order`, `ask_owner`, `check_phone_risk` | `ai/tools.ts` | `items_private` (cost price) কোনো পথে ঢোকে না (`check_ai_no_private.py`) |
| 9 | Model call (Gemini), 429/5xx-এ 2 retry | `ai/gemini.ts` | Timeout, fallback model নেই **[R-07]** |
| 10 | Output guard: টাকার সংখ্যা, phone, পণ্যের গণনা, লেখার script (বাংলা/English), ভেতরের id ও prompt-এর গোপন চিহ্ন, দৈর্ঘ্য। ব্যর্থ হলে 1 বার সংশোধন, না হলে owner-কে পাঠানো | `ai/guard.ts` | Customer ও পুরোনো reply-র সংখ্যা মানা হয় **[R-01, R-02]** |
| 11 | `ai_consume_reply`: shop row lock, দৈনিক limit, তারপর credit | migration `ai_core` | Race পরীক্ষিত, ঠিক আছে |
| 12 | Assistant message সেভ, `ai_runs` log | `ai/pipeline.ts` | **Send-এর আগেই** সেভ ও গোনা হয় |
| 13 | Meta-তে send (Messenger 3 চেষ্টা, WhatsApp 3 চেষ্টা) | `channels/messenger.ts`, `whatsapp/api.ts` | ব্যর্থ হলে `failed`, আর চেষ্টা নেই **[R-04]**; send-এর আগে channel আবার দেখা হয় না **[R-03]** |
| 14 | Token অচল হলে channel "needs reconnect" ও owner-কে email | `channels/db.ts`, `ai/notify.ts` | ঠিক আছে |

## 2. Order: AI থেকে stock ও courier

1. **তৈরি:** AI `submit_order` (`ai/tools.ts` থেকে `ai/db.ts` `createOrder`) সরাসরি `orders` table-এ লেখে। Total server হিসাব করে। Duplicate (একই phone ও পণ্য, 30 মিনিট) বা বারবার order হলে `needs_review`। কোনো idempotency key নেই **[R-05]**।
   Owner হাতে বানালে `create_manual_order` (SQL) চলে **[R-06]**।
2. **Owner-কে জানানো:** `onOrderPlaced`, ব্যর্থ হলে `owner_notified_at` খালি থাকে, পরে ধরা পড়ে।
3. **Status বদল:** শুধু `set_order_status` (SQL, `SECURITY DEFINER`)। Order row lock, `owns_shop` যাচাই, অনুমোদিত পরিবর্তনের তালিকা। `confirmed`-এ stock একবারই কমে (`stock_moves` দিয়ে), `cancelled` বা `returned`-এ একবারই ফেরত। পরীক্ষিত: replay ও দুই session একসঙ্গে।
   `in_transit` থেকে cancel করলেও সঙ্গে সঙ্গে stock ফেরত **[R-18]**; কে করল তা লেখা হয় না **[R-19]**।
4. **Courier booking:** `courier_claim` (একসঙ্গে একটিই, পরীক্ষিত) → provider API (15s timeout) → `courier_attach` (একবারই, পরীক্ষিত)। Credential AES-256-GCM-এ `courier_secrets`-এ।
5. **Tracking:** `courier-worker` cron active parcel poll করে; status `orders`-এ।
6. **Invoice ও label:** app-এ (Flutter `pdf` package) order data থেকে তৈরি হয়; server-এ কোনো ফাইল জমা হয় না।

## 3. Payment থেকে plan ও credit

1. Owner billing page বা app-এ bKash TrxID জমা দেয় → `billing_submit_payment` (`pending`; TrxID unique, দিনে সীমা)।
2. Operator-এর phone bKash SMS forward করে → `payment-webhook` (shared secret, constant-time তুলনা; `?secret=` URL-এও চলে **[R-14]**) → `billing_receive_sms`।
3. TrxID, amount ও sender মিললে এবং `auto_approve` চালু থাকলে `billing_approve_payment`, নইলে admin হাতে approve।
4. Approve একটি transaction-এ: payment `approved` + `plan_grants` বা `credits` সারি। বারবার চালালে আবার যোগ হয় না (পরীক্ষিত)।
5. **Usage:** `ai_consume_reply` দৈনিক সংখ্যা `usage`-এ বাড়ায়, তারপর credit; credit-এর খরচ আলাদা ledger entry নয় **[R-15]**।
6. **Expiry:** `billing_cron` (pg_cron) plan শেষ করে; cron না থাকলে শেষ হয় না **[R-10]**।
7. কোনো reconciliation job নেই; `baseline_metrics.sql`-এর `RECONCILE` সারি হাতে চালানো যায়।

## 4. নিয়মিত (background) কাজ

| কাজ | কীভাবে চলে | না চললে |
|---|---|---|
| `channel-worker` sweep: আটকে থাকা message, reminder, 48 ঘণ্টার পুরোনো event মোছা | `optional/messenger_cron.sql`, প্রতি মিনিট (হাতে) | আটকে থাকা message-এর উত্তর যায় না |
| Message মোছা (90 দিন), দৈনিক limit reset | `optional/ai_maintenance.sql` (হাতে) | পুরোনো message থেকে যায় |
| Courier tracking | `optional/courier_cron.sql` (হাতে) | status হালনাগাদ হয় না |
| Content chips | `optional/content_cron.sql` (হাতে) | |
| Item embedding | `optional/embed_cron.sql` (হাতে) | নতুন পণ্য খোঁজে আসে না |
| Billing: plan শেষ, জানানো | `optional/billing_cron.sql` বা migration (`pg_cron` থাকলে) | plan কখনো শেষ হয় না |

## 5. অন্য পথ

- **Content ও ad plan:** app → `content` বা `ad-plan` function (login ও plan যাচাই, মাসিক সীমা) → Gemini → table। Ad plan call-এ 110s timeout; Free plan-এর 150s সীমার কাছাকাছি।
- **Product ছবি:** app → Storage `item-images/<shop>/<item>/<file>` (policy: path-এর প্রথম অংশ নিজের shop)। Embedding: `embed-items`।
- **Public API:** `public-api` (API key, key-প্রতি shop; SQL-এ hash) → `import_items`, `update_stock`; rate limit নেই **[R-13]**।
- **Fraud network:** phone-এর HMAC hash (secret Vault-এ) শুধু server-only table-এ; hash-এর version নেই **[R-16]**।
- **Account মোছা:** `delete-account` (আগে channel disconnect লাগে, ছবি মোছে, তারপর user মোছে; cascade-এ বাকি data; payment record ও hash করা fraud count থেকে যায়)।
- **Meta data deletion callback:** `meta-data-deletion` (signed request যাচাই)।
