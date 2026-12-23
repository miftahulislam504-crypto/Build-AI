# Build AI — System Strengthening & Optimization Plan

**ডকুমেন্টের ধরন:** Existing System Upgrade Plan  
**ভিত্তি:** `BUILD_AI_FINAL_PLAN.md` (Build AI — ফাইনাল প্ল্যান v1.0)  
**পরিকল্পনার ফোকাস:** নতুন ফিচার যোগ নয়; বর্তমানে থাকা সিস্টেমকে আরও নির্ভরযোগ্য, নিরাপদ, দ্রুত, সঠিক ও স্কেলযোগ্য করা।  
**প্রস্তাবিত পদ্ধতি:** Audit → Fix Critical Risks → Harden Core Workflows → Optimize → Continuous Monitoring

---

## 1. এই আপডেটের মূল লক্ষ্য

Build AI-এর বিদ্যমান মডিউল ও ব্যবহারকারীর workflow অক্ষুণ্ণ রেখে সিস্টেমের ভেতরের মান উন্নত করাই এই পরিকল্পনার উদ্দেশ্য। প্রথম কাজ হবে বর্তমানে চালু implementation পরীক্ষা করা; তারপর যে জায়গায় বাস্তব দুর্বলতা পাওয়া যাবে, সেখানে পরিবর্তন করা। পুরো সিস্টেম নতুন করে লেখা বা অকারণে architecture বদলানো হবে না।

### প্রধান লক্ষ্য

1. **তথ্যের নির্ভুলতা:** দাম, স্টক, অর্ডার, কাস্টমার ও বিলিংয়ের ডেটা যেন পরস্পরবিরোধী না হয়।
2. **AI-এর নির্ভরযোগ্যতা:** AI যেন অনুমান করে দাম/স্টক/নীতি না বলে, ভুল অর্ডার না নেয় এবং না জানলে সঠিকভাবে মালিকের কাছে পাঠায়।
3. **কোনো ডেটা বা ইভেন্ট হারানো নয়:** Webhook, order, payment, courier update ও credit event যেন retry বা duplicate delivery-তে নষ্ট/দ্বিগুণ না হয়।
4. **নিরাপত্তা ও গোপনীয়তা:** এক শপের ডেটা অন্য শপে না যায়; secret, private data ও customer data সুরক্ষিত থাকে।
5. **গতি ও স্কেল:** ব্যবহারকারী, conversation, order ও inventory বাড়লেও response time ও service stability বজায় থাকে।
6. **খরচ নিয়ন্ত্রণ:** একই কাজ বারবার না চালানো, অপ্রয়োজনীয় LLM call কমানো এবং প্রতি শপের খরচ পরিমাপ করা।
7. **সহজ অপারেশন:** সমস্যা হলে দ্রুত বোঝা, নির্দিষ্ট জায়গায় সমাধান করা এবং নিরাপদে আগের অবস্থায় ফেরত যাওয়া।

### যেগুলো এই পরিকল্পনার উদ্দেশ্য নয়

- নতুন Sales Agent, নতুন channel বা নতুন customer-facing module বানানো নয়।
- বিদ্যমান UI/branding অকারণে redesign নয়।
- Photo Studio, AI voice reply বা scope-এর বাইরে থাকা ফিচার যোগ নয়।
- Flutter, Firestore, Cloud Functions, Cloud Tasks বা Next.js বদলানো বাধ্যতামূলক নয়। বর্তমান stack যথেষ্ট কি না, তা পরিমাপের ভিত্তিতে সিদ্ধান্ত হবে।

**নতুন কিছু যোগ করার নিয়ম:** কোনো নতুন internal mechanism (যেমন dead-letter queue, reconciliation job বা audit trail) কেবল তখনই যোগ হবে, যখন তা বিদ্যমান feature-এর নির্ভরযোগ্যতা/নিরাপত্তার প্রয়োজন পূরণ করে এবং বর্তমান ব্যবস্থায় সেই কাজ করা যাচ্ছে না।

---

## 2. কাজ শুরুর আগে: বর্তমান সিস্টেমের বাস্তব অবস্থা যাচাই

প্রথমে কোড, Firebase project, production configuration, payment setup, Meta channel এবং courier integration দেখে একটি বাস্তব inventory তৈরি করতে হবে। কেবল পুরোনো specification-এ আছে বলে কোনো কাজ সম্পন্ন ধরে নেওয়া যাবে না।

### Audit checklist

- [ ] M1–M15-এর কোন অংশ production-এ live, কোনটি partial, কোনটি disabled—তালিকা করা।
- [ ] Production, staging ও development environment আলাদা কি না যাচাই।
- [ ] Firestore rules, Storage rules, App Check এবং callable/API authorization পরীক্ষা।
- [ ] সব Cloud Functions-এর timeout, memory, concurrency, retry ও region configuration পরীক্ষা।
- [ ] Cloud Tasks queue configuration, per-conversation ordering এবং retry policy যাচাই।
- [ ] Webhook signature verification, deduplication ও acknowledgement flow পরীক্ষা।
- [ ] Payment webhook-এর signature, idempotency এবং credit ledger মিলিয়ে দেখা।
- [ ] Messenger/WhatsApp token refresh, expiry ও disconnect আচরণ পরীক্ষা।
- [ ] Courier API credential, token refresh, duplicate booking ও status sync পরীক্ষা।
- [ ] LLM, embedding, speech-to-text provider-এর timeout, rate limit ও fallback পরীক্ষা।
- [ ] Backup আছে কি না এবং backup থেকে বাস্তবে restore করা যায় কি না পরীক্ষা।
- [ ] Production log-এ phone, address, access token, API key বা sensitive payload চলে যাচ্ছে কি না পরীক্ষা।
- [ ] বর্তমান latency, error rate, AI cost, queue delay ও order failure-এর baseline নেওয়া।

### Audit output

`docs/system-audit/`-এ এই চারটি নথি রাখতে হবে:

1. `CURRENT_STATE.md` — কোন মডিউল বাস্তবে কী অবস্থায় আছে।
2. `RISK_REGISTER.md` — সমস্যা, প্রভাব, অগ্রাধিকার, owner ও সমাধানের অবস্থা।
3. `BASELINE_METRICS.md` — বর্তমান latency, error, cost ও throughput।
4. `DATA_FLOW_MAP.md` — webhook থেকে AI reply/order/payment/courier পর্যন্ত বাস্তব data flow।

---

## 3. অগ্রাধিকার কাঠামো

| Priority | অর্থ | কাজের ধরন |
|---|---|---|
| **P0 — Critical** | ডেটা হারানো, ভুল টাকা/অর্ডার, security breach বা service outage-এর ঝুঁকি | আগে সমাধান; অন্য optimization অপেক্ষা করবে |
| **P1 — High** | AI ভুল তথ্য, webhook/order/payment/courier failure বা বড় customer impact | Core workflow শক্ত করা |
| **P2 — Medium** | গতি, খরচ, UX, analytics ও maintainability | P0/P1 স্থিতিশীল হলে |
| **P3 — Continuous** | নিয়মিত tuning ও regression prevention | প্রতিটি release-এর সঙ্গে চলবে |

---

## 4. Upgrade Workstream A — Data Integrity ও Database Reliability

**প্রভাবিত মডিউল:** M1, M2, M3, M7, M9, M12, M13, M15  
**অগ্রাধিকার:** P0

### A1. Tenant isolation আরও শক্ত করা

- প্রতিটি database read/write-এ authenticated `uid` থেকে অনুমোদিত `shopId` সার্ভার-সাইডে যাচাই করতে হবে। Client পাঠানো `shopId` একা বিশ্বাস করা যাবে না।
- Firestore document path, query filter ও Storage path—সব জায়গায় shop ownership যাচাই বাধ্যতামূলক করতে হবে।
- Admin ও server-only collection (`items_private`, credentials, `fraud_signals`, `fraud_events`) client SDK থেকে পড়া/লেখা সম্পূর্ণ বন্ধ রাখতে হবে।
- Cross-shop access test তৈরি করতে হবে: Shop A-এর user দিয়ে Shop B-এর item, order, customer, message, invoice বা file access করার চেষ্টা।
- `items_private.cost_price` যেন AI context, search result, trace, analytics, export বা error payload-এ না আসে—প্রতিটি পথ পরীক্ষা করতে হবে।

**Done criteria:** অনুমোদনহীন cross-shop read/write-এর সব automated test fail-closed হবে; production incident-এ cross-tenant data leak শূন্য।

### A2. গুরুত্বপূর্ণ write-এ transaction ও idempotency

বিশেষভাবে নিচের কাজগুলো Firestore transaction অথবা সমতুল্য atomic operation দিয়ে করতে হবে:

- Order confirmation-এর সময় stock decrement।
- Cancel/return হলে stock restore—একই event একাধিকবার এলে একবারই কার্যকর হবে।
- Payment webhook থেকে credit যোগ।
- Daily usage counter এবং extra-pack credit deduction।
- Courier booking reference সংরক্ষণ।
- Fraud event গণনা।

প্রতিটি external event-এর স্থায়ী ID সংরক্ষণ করতে হবে। একই event দ্বিতীয়বার এলে নতুন side effect না করে আগের ফলাফল ফেরত দিতে হবে।

**Done criteria:** একই order/payment/courier webhook 5–10 বার replay করলেও stock, credit, order বা courier booking একবারের বেশি পরিবর্তিত হবে না।

### A3. Data validation ও schema discipline

- Client validation-এর পাশাপাশি Cloud Function/API-তে server-side schema validation বাধ্যতামূলক।
- `price`, `stock`, `quantity`, `discount`, `delivery_charge`, `COD amount`, phone ও order status-এর জন্য নির্দিষ্ট type/range validation করতে হবে।
- Order status transition allowlist করতে হবে; উদাহরণ: `draft → needs_review → pending → confirmed → booked → in_transit → delivered/cancelled/returned`। অবৈধ transition reject হবে।
- Firestore document-এ `created_at`, `updated_at`, `schema_version`, `created_by`/`updated_by` প্রয়োজন অনুযায়ী রাখা।
- পুরোনো document structure বদলাতে হলে backward-compatible migration করতে হবে; এক ধাপে production data rewrite নয়।
- Empty/null/unknown value-এর আচরণ প্রতিটি critical field-এ নির্ধারণ করতে হবে।

### A4. Pagination, query ও index

- সব বড় list server-side pagination ব্যবহার করবে; unlimited collection read বন্ধ।
- `orders`, `messages`, `customers`, `items` ও `content_history`-এর query pattern অনুযায়ী composite index তৈরি ও document করতে হবে।
- Search result ও dashboard summary-তে প্রয়োজনের বেশি field পড়া বন্ধ করতে হবে।
- Real-time listener শুধু সেই screen ও range-এ ব্যবহার করতে হবে যেখানে তা সত্যিই প্রয়োজন। Screen বন্ধ হলে listener dispose হবে।
- বড় CSV import/export-কে background job ও chunk-এ চালাতে হবে; এক request-এ বড় batch নয়।

**Done criteria:** বড় dataset-এ pagination ঠিক থাকবে, timeout ও memory spike থাকবে না, এবং প্রতিটি critical query-এর খরচ/latency পরিমাপ করা যাবে।

---

## 5. Upgrade Workstream B — AI Sales Agent-এর Accuracy ও Guardrails

**প্রভাবিত মডিউল:** M2, M3, M5, M6, M10, M11  
**অগ্রাধিকার:** P0/P1

এটি Build AI-এর সবচেয়ে গুরুত্বপূর্ণ অংশ। লক্ষ্য শুধু ভালো ভাষায় উত্তর তৈরি নয়; সঠিক ব্যবসায়িক তথ্য, নিরাপদ সিদ্ধান্ত এবং ভুল হলে সঠিকভাবে থেমে যাওয়া।

### B1. Inventory-কে একমাত্র source of truth করা

- পণ্যের নাম, variant, price, stock, availability ও attributes কেবল `search_items`/অনুমোদিত inventory tool থেকে নিতে হবে।
- Prompt বা conversation history-তে থাকা পুরোনো দাম/স্টক বর্তমান তথ্য হিসেবে ব্যবহার করা যাবে না।
- Search result-এ `updated_at`/freshness তথ্য রাখতে হবে। নির্দিষ্ট সময়ের বেশি পুরোনো stock হলে পুনরায় যাচাই করতে হবে।
- একই পণ্যের একাধিক variant থাকলে size/color/variant নিশ্চিত না করে চূড়ান্ত দাম বা stock বলা যাবে না।
- Inventory-তে পণ্য না পেলে similar result-কে নিশ্চিত match হিসেবে দেখানো যাবে না।
- Tool response-এ item ID, variant ID ও source timestamp রাখলে উত্তর পাঠানোর আগে সেগুলো যাচাই করতে হবে।

### B2. AI tool-গুলোর contract শক্ত করা

প্রতিটি tool-এর জন্য নির্দিষ্ট input/output schema, permission ও failure behavior রাখতে হবে:

- `search_items`
- `get_knowledge`
- `update_order_draft`
- `submit_order`
- `ask_owner`
- `check_phone_risk`

প্রতিটি tool-এ:

- Invalid input reject করতে হবে।
- Tool failure হলে AI-কে অনুমান করতে দেওয়া যাবে না।
- Empty result, stale result, permission denial এবং timeout আলাদা করে ফেরত দিতে হবে।
- Tool call-এর trace ID রাখতে হবে, কিন্তু trace-এ sensitive data mask করতে হবে।
- একই conversation turn-এ duplicate `submit_order` আটকাতে idempotency key ব্যবহার করতে হবে।

### B3. Output guard-কে deterministic করা

শুধু দ্বিতীয়বার LLM-কে জিজ্ঞেস করে ভুল ঠেকানোর ওপর নির্ভর করা যাবে না। Programmatic validation যোগ করতে হবে:

- উত্তরে উল্লেখ করা price/stock tool result-এর সঙ্গে মেলে কি না—structured response বা extracted value দিয়ে যাচাই।
- Cost price, অন্য shop-এর তথ্য, internal ID, secret বা restricted field আছে কি না যাচাই।
- Shop reply language-এর সঙ্গে ভাষা মেলে কি না যাচাই।
- Unsupported delivery promise, discount promise, guarantee বা return policy তৈরি হয়েছে কি না যাচাই।
- Order summary-তে quantity × unit price + delivery − approved discount-এর হিসাব পুনরায় সার্ভারে যাচাই।
- Output validation ব্যর্থ হলে নিরাপদ fallback: সংক্ষিপ্ত clarification অথবা `ask_owner`; ভুল উত্তর পাঠানো নয়।

### B4. Confidence-based behavior

- High confidence: সঠিক item/variant নিশ্চিত হলে তথ্য দেওয়া।
- Medium confidence: 2–3টি সম্ভাব্য পণ্য দেখিয়ে customer-কে বেছে নিতে বলা।
- Low confidence: ছবি/বর্ণনা আবার চাওয়া অথবা মালিকের কাছে পাঠানো।
- Voice transcript-এর confidence কম হলে নাম, ফোন, ঠিকানা, সংখ্যা ও পণ্যের variant customer-কে confirm করানো।
- Confidence threshold আন্দাজে নির্ধারণ নয়; labeled test set দিয়ে calibrate করতে হবে।

### B5. Prompt injection ও data leakage defense

- Customer message, image text, voice transcript, imported FAQ ও product description—সব untrusted input হিসেবে বিবেচনা করতে হবে।
- কোনো customer instruction যেন system policy, tool permission বা shop boundary বদলাতে না পারে।
- AI-কে raw database query বা unrestricted function access দেওয়া যাবে না; allowlisted tool-এর মাধ্যমেই কাজ হবে।
- Tool response থেকে prompt-এ কেবল প্রয়োজনীয় field পাঠাতে হবে।
- Cross-shop data, cost price, credential ও internal configuration নিয়ে adversarial test রাখতে হবে।

### B6. Owner learning loop-এ approval control

- Owner-এর উত্তর Knowledge Base-এ save হওয়ার আগে preview/edit/approve workflow নিশ্চিত করতে হবে।
- একই প্রশ্নের একাধিক conflicting answer থাকলে সর্বশেষ উত্তর অন্ধভাবে overwrite নয়; conflict review করতে হবে।
- Learned answer-এর source, approver, created_at ও last_reviewed_at রাখতে হবে।
- পুরোনো বা মেয়াদোত্তীর্ণ policy answer (যেমন delivery charge বা return policy) পুনরায় review-এর জন্য চিহ্নিত করতে হবে।
- ভুল শেখা entry disable/delete করলে তা পরবর্তী retrieval থেকে দ্রুত বাদ পড়তে হবে।

### B7. Evaluation suite বড় ও নিয়মিত করা

মূল পরিকল্পনার 100+ কথোপকথনের eval-কে production hardening-এর জন্য বাড়াতে হবে:

- বাংলা, English, Banglish ও mixed language।
- Price/stock/variant/availability এবং stale inventory।
- Product image match—similar color, shape, multiple products, poor quality image।
- Voice transcript—সংখ্যা, phone, address, noisy audio ও code-switching।
- Order create/update/duplicate/cancel এবং delivery charge হিসাব।
- Owner loop, conflicting knowledge এবং expired messaging window।
- Prompt injection, cross-shop request, cost-price request ও abusive customer।
- Out-of-scope প্রশ্ন এবং unsupported claims।

প্রতিটি release-এ পুরোনো eval regression হিসেবে চালাতে হবে। Production থেকে অনুমোদিত ও privacy-safe sample নিয়ে নতুন case যোগ করতে হবে।

**Proposed release gate:** Cost-price/data leak = 0; ভুল price/stock = 0; duplicate order = 0; critical order calculation error = 0। অন্য quality metric baseline থেকে খারাপ হলে release আটকে থাকবে।

---

## 6. Upgrade Workstream C — Webhook, Queue ও Channel Reliability

**প্রভাবিত মডিউল:** M3, M4, M5, M14  
**অগ্রাধিকার:** P0/P1

### C1. Webhook intake শক্ত করা

- Signature verification সম্পন্ন না হলে event reject করতে হবে।
- Webhook handler-এর কাজ হবে validate, deduplicate, durable queue-তে enqueue এবং দ্রুত acknowledgement; AI processing webhook request-এর মধ্যে চালানো যাবে না।
- Provider event ID, channel ID, conversation ID ও received timestamp সংরক্ষণ করতে হবে।
- একই event বারবার এলে duplicate processing বন্ধ রাখতে হবে।
- Invalid payload, unsupported event ও provider retry আলাদা করে log করতে হবে; log-এ message body/PII না রাখা।

### C2. Conversation ordering ও concurrency

- একই conversation-এর message serially process করতে হবে; এক customer-এর পরপর message উল্টো ক্রমে উত্তর পাবে না।
- ভিন্ন conversation parallel process করা যাবে, তবে global concurrency provider quota ও backend capacity মেনে সীমাবদ্ধ থাকবে।
- Debounce/batching window configurable হবে; দীর্ঘ অপেক্ষা তৈরি করছে কি না metrics দিয়ে মাপতে হবে।
- একই conversation-এ worker timeout বা retry হলে state lock/lease expiry দিয়ে stuck conversation পুনরুদ্ধার করতে হবে।

### C3. Retry, dead-letter ও replay

- Transient error (network timeout, provider 5xx, rate limit) exponential backoff ও jitter দিয়ে retry করতে হবে।
- Permanent error (invalid token, malformed event, permission revoked) অকারণে retry নয়; owner/admin-কে actionable status দিতে হবে।
- Retry limit শেষ হলে event dead-letter state-এ যাবে।
- Admin/Ops থেকে event inspect ও controlled replay করার ব্যবস্থা থাকতে পারে, তবে replay idempotent হতে হবে এবং PII mask করা থাকবে।
- Queue backlog, oldest task age, retry count ও dead-letter count monitor করতে হবে।

### C4. Pause, schedule, silence ও disconnect race condition

- Worker processing শুরুর ঠিক আগে এবং message send করার ঠিক আগে channel state পুনরায় যাচাই করতে হবে।
- Owner pause/disconnect করলে চলমান job যেন পরবর্তী send না করে।
- Schedule timezone অবশ্যই shop timezone (`Asia/Dhaka` default) অনুযায়ী evaluate হবে।
- Owner নিজে reply করলে silence window atomically update করতে হবে।
- Disconnect হলে token revoke/delete, webhook subscription removal, queue cleanup/stop এবং future send prevention—সব ধাপের ফলাফল record করতে হবে।
- Meta delivery window/permission/price policy configuration-এ version ও verified date রাখতে হবে; current official policy না যাচাই করে কোনো hardcoded assumption চালু করা যাবে না।

**Done criteria:** Duplicate webhook-এ duplicate reply/order হবে না; pause/disconnect-এর পর নতুন AI reply যাবে না; retry-তে event হারাবে না বা দ্বিগুণ side effect হবে না।

---

## 7. Upgrade Workstream D — Order, Stock ও Customer Workflow

**প্রভাবিত মডিউল:** M3, M7, M12  
**অগ্রাধিকার:** P0/P1

### D1. Order lifecycle validation

- Order status পরিবর্তন server-side state machine দিয়ে নিয়ন্ত্রণ করতে হবে।
- একই order-এ একাধিক owner action একসঙ্গে এলে conflict detection করতে হবে।
- AI, manual entry ও webhook—সব source একই validation path ব্যবহার করবে।
- `needs_review`-এর কারণ structured code হিসেবে রাখতে হবে (যেমন `phone_invalid`, `risk_flag`, `advance_payment_claim`, `duplicate_order`, `stock_changed`)।
- Approve/Reject/customer clarification-এর actor ও timestamp audit log-এ রাখতে হবে।

### D2. Stock correctness

- Order confirmed হলে stock decrement atomic হতে হবে।
- একই order আবার confirm হলেও দ্বিতীয়বার stock কমবে না।
- Cancel/return-এ stock restore একবারই হবে এবং কোন return condition-এ stock বিক্রিযোগ্য হিসেবে ফেরত যাবে তা নির্ধারিত থাকবে।
- CSV/API sync এবং manual edit একই সময়ে stock বদলালে conflict policy নির্ধারণ করতে হবে।
- External sync-এর জন্য `external_id`, source priority ও `updated_at` ব্যবহার করে stale update যেন নতুন data overwrite না করে।
- Out-of-stock অবস্থায় AI যেন আগের conversation context থেকে stock আছে না বলে।

### D3. Order review UX ও data safety

- `needs_review` order-এর কারণ স্পষ্ট দেখাতে হবে।
- Approve করার আগে product, variant, quantity, customer contact, delivery charge ও COD amount এক screen-এ যাচাই করা যাবে।
- Reject বা edit করলে কারণ/পরিবর্তনের history রাখতে হবে।
- Customer-এর phone normalize করলেও original input masked/controlled audit প্রয়োজনে রাখা হবে; অপ্রয়োজনীয় duplicate copy নয়।
- Duplicate order detection false positive করলে মালিক যেন সহজে আলাদা order হিসেবে রাখতে পারেন।

### D4. Invoice accuracy

- Invoice server-side canonical order data থেকে generate হবে।
- Invoice number unique হবে এবং regenerate করলে duplicate financial record তৈরি হবে না।
- PDF-এর total ও order detail database-এর সঙ্গে মিলতে হবে।
- Invoice share URL access-controlled ও expiry-aware হবে; public guessable URL নয়।
- বাংলা/English font rendering, page overflow, long address এবং mobile PDF preview পরীক্ষা করতে হবে।

---

## 8. Upgrade Workstream E — Courier Integration Reliability

**প্রভাবিত মডিউল:** M7, M8, M12, M15  
**অগ্রাধিকার:** P1

### E1. Adapter contract standardize

Steadfast, Pathao, RedX, Paperfly ও CarryBee—সব adapter-কে একই normalized internal status ও error format দিতে হবে। Provider-specific response সরাসরি UI-তে ছড়ানো যাবে না।

### E2. Duplicate booking prevention

- Booking request-এর আগে order lock/idempotency key ব্যবহার করতে হবে।
- Provider success হলেও response হারিয়ে গেলে অন্ধভাবে দ্বিতীয় booking নয়; consignment/reference দিয়ে reconciliation করতে হবে।
- প্রতিটি booking attempt-এর status (`started`, `succeeded`, `failed`, `unknown`) ও provider response code mask করে সংরক্ষণ করতে হবে।
- COD amount server-side order total থেকে পুনরায় হিসাব করতে হবে; client value বিশ্বাস নয়।

### E3. Tracking ও status consistency

- Webhook থাকলে signature ও event dedupe করতে হবে। Polling হলে শুধু active parcel poll করতে হবে এবং exponential backoff/appropriate interval ব্যবহার করতে হবে।
- পুরোনো tracking event এসে নতুন status overwrite করতে পারবে না; provider timestamp/valid transition যাচাই করতে হবে।
- Courier status ও internal order status-এর mapping documented হবে।
- Provider API down হলে order status অজানা/সর্বশেষ যাচাইকৃত অবস্থায় থাকবে; মিথ্যা delivered/returned status নয়।

### E4. Credential ও token operations

- Credential server-side encrypted থাকবে; client/log/analytics-এ plaintext যাবে না।
- Pathao OAuth refresh একাধিক worker একসঙ্গে চালালে refresh race ঠেকাতে lock/lease ব্যবহার করতে হবে।
- Credential rotate করার পর health check চালিয়ে connection status আপডেট করতে হবে।
- Disconnect/delete হলে credential reference, token ও cached auth state পরিষ্কার করতে হবে।

**Done criteria:** সব পাঁচ provider-এর জন্য sandbox/test workflow, duplicate booking test, expired token test, timeout test, status mapping test এবং manual fallback documented থাকবে।

---

## 9. Upgrade Workstream F — Billing, Usage ও Credit Ledger

**প্রভাবিত মডিউল:** M3, M5, M13, M15  
**অগ্রাধিকার:** P0

### F1. Ledger-কে canonical record করা

- Credit balance শুধু একটি mutable number হিসেবে নয়; প্রতিটি grant, consume, refund, expiry ও adjustment ledger event হিসেবে রাখতে হবে।
- প্রতিটি ledger entry-তে unique event ID, source, amount, reason, timestamp ও reference থাকবে।
- Balance ledger থেকে পুনর্গঠন/মিলিয়ে দেখার job থাকতে হবে।
- Plan allowance এবং purchased pack credit আলাদা bucket হিসেবে হিসাব হবে; consumption order (প্রথমে plan daily allowance, তারপর pack) server-side enforce হবে।

### F2. Payment webhook security

- Gateway signature verification বাধ্যতামূলক।
- Payment status কেবল gateway-verified server event থেকে পরিবর্তন হবে; client redirect/success page-কে payment confirmation ধরা যাবে না।
- একই payment webhook বহুবার এলে credit একবারই যোগ হবে।
- `pending`, `successful`, `failed`, `refunded`, `chargeback/disputed` state transition নির্ধারণ করতে হবে।
- Amount, currency, merchant/order reference ও shop ID gateway record-এর সঙ্গে মিলিয়ে নিতে হবে।
- Payment এবং credit ledger update atomic/idempotent flow-তে করতে হবে।

### F3. Usage metering correctness

- AI reply count হবে সফলভাবে পাঠানো eligible reply-এর ওপর; failed generation বা failed send কীভাবে count হবে তা স্পষ্টভাবে config-এ লিখতে হবে।
- Messenger/WhatsApp platform billing metric এবং Build AI plan usage আলাদা রাখতে হবে।
- Timezone-aware reset (`Asia/Dhaka`) এবং daylight/time conversion edge case test করতে হবে।
- Concurrent conversation-এ শেষ credit একসঙ্গে consume হওয়ার race ঠেকাতে transaction/atomic decrement ব্যবহার করতে হবে।
- Payment/credit যোগের পর `ai_state` পুনরায় চালু হবে, তবে channel disconnected/paused হলে জোর করে চালু হবে না।

### F4. Reconciliation ও customer-visible clarity

- দৈনিক job: gateway successful payment বনাম credit ledger বনাম plan state মিলিয়ে discrepancy report।
- Usage dashboard ও website billing page একই canonical backend value দেখাবে।
- Admin manual credit adjustment-এ reason বাধ্যতামূলক এবং audit trail রাখতে হবে।
- Refund হলে unused credit, consumed credit ও plan period-এর আচরণ নির্ধারণ করে Terms-এ লিখতে হবে।

**Done criteria:** Payment replay-এ double credit হবে না; ledger ও displayed balance মিলবে; daily reconciliation-এ অমীমাংসিত discrepancy alert হবে।

---

## 10. Upgrade Workstream G — Security, Privacy ও Access Control

**প্রভাবিত মডিউল:** সব মডিউল; বিশেষ করে M1, M2, M4, M5, M8, M9, M13, M15  
**অগ্রাধিকার:** P0

### G1. Authentication ও session

- Firebase Auth-এর account recovery, email verification ও session revocation flow পরীক্ষা।
- Admin account-এর জন্য শক্তিশালী authentication ও সীমিত access policy প্রয়োগ।
- দীর্ঘদিন নিষ্ক্রিয় session/compromised account revoke করার প্রক্রিয়া থাকতে হবে।
- Sensitive action (courier credential change, disconnect, billing adjustment) করলে পুনরায় authentication বা উপযুক্ত confirmation বিবেচনা করতে হবে।

### G2. Secrets ও API security

- Meta token, courier credential, payment secret, LLM key—সব Secret Manager/KMS-এ থাকবে; source code, `.env` committed file, client bundle বা log-এ নয়।
- Public REST API-তে per-shop scoped API key, rotation, rate limit ও permission scope থাকতে হবে।
- API key plaintext একবার দেখানোর পর নিরাপদে সংরক্ষণ; DB-তে hash/secure reference policy ব্যবহার।
- CORS, request size, content type, rate limit ও abuse protection নির্দিষ্ট করতে হবে।
- Secret rotation-এর rehearsal করতে হবে, যাতে key বদলালে service outage না হয়।

### G3. Storage ও uploaded media

- Firebase Storage rules-এ shop ownership enforce করতে হবে।
- Customer image/voice, invoice ও product media-এর access duration এবং sharing policy নির্ধারণ করতে হবে।
- Publicly accessible permanent media URL এড়িয়ে signed/controlled access ব্যবহার করতে হবে যেখানে প্রয়োজন।
- File type, size, duration ও malformed media validation server-side করতে হবে।
- Temporary media file ও derived transcript-এর retention policy স্পষ্ট করতে হবে।

### G4. Data retention ও deletion

- Message TTL, media retention, invoice retention, order records ও fraud data-এর আলাদা retention rule লিখতে হবে।
- Shop delete করলে data, Storage object, vector index record, tokens ও scheduled job—সব পর্যায়ে deletion সম্পন্ন হচ্ছে কি না test করতে হবে।
- Backup-এর মধ্যে deletion request কীভাবে কার্যকর হবে তা privacy documentation-এ ব্যাখ্যা করতে হবে।
- Data export ও account deletion workflow-এর audit record রাখতে হবে; প্রয়োজনীয় আইনি retention থাকলে তা আলাদা করে ব্যাখ্যা করতে হবে।

### G5. Fraud network safeguards

- HMAC secret rotation ও hash-version strategy রাখতে হবে; rotation-এ আগের record lookup ভেঙে যাচ্ছে কি না যাচাই করতে হবে।
- Fraud flag-কে সতর্কতা হিসেবেই রাখতে হবে—স্বয়ংক্রিয় final judgment নয়।
- False positive, malicious seller report, duplicate event ও appeal handling test করতে হবে।
- Lookup rate limit, abuse detection ও unusual query alert যোগ করতে হবে।
- Network data থেকে seller identity বা customer identity অনুমান করা যায় কি না privacy review করতে হবে।
- Privacy Policy/Terms ও বাংলাদেশে প্রযোজ্য বিধি বিষয়ে স্থানীয় আইনজীবীর review নিতে হবে।

**Done criteria:** Security rules test pass, secret scan clean, cross-shop penetration test pass, deletion workflow verified এবং sensitive log leakage শূন্য।

---

## 11. Upgrade Workstream H — Performance, Scalability ও Cost Optimization

**প্রভাবিত মডিউল:** সব মডিউল  
**অগ্রাধিকার:** P1/P2

### H1. Performance baseline ও profiling

- App cold start, dashboard load, inbox open, order list, inventory search, AI response, invoice generation ও courier booking—প্রতিটির latency মাপতে হবে।
- Flutter DevTools এবং backend tracing দিয়ে bottleneck শনাক্ত করতে হবে; অনুমানভিত্তিক optimization নয়।
- Firestore read count, document size, listener count এবং function invocation cost মাপতে হবে।

### H2. Flutter app ও web performance

- বড় list-এ lazy rendering ও pagination নিশ্চিত করতে হবে।
- Product image thumbnail ব্যবহার; প্রয়োজন ছাড়া original-size image download নয়।
- Image cache size ও eviction policy নির্ধারণ করতে হবে।
- Unnecessary widget rebuild কমাতে Riverpod provider scope ও select/watch usage পর্যালোচনা।
- Screen-ভিত্তিক data fetch; একই data বারবার fetch না করা।
- Web build-এর bundle size, route loading ও caching strategy পরীক্ষা।
- Bengali font bundle ও rendering পরীক্ষা; প্রয়োজন ছাড়া একই font asset বারবার load নয়।
- Reduce-motion preference, ছোট screen, slow network এবং offline/reconnect behavior পরীক্ষা।

### H3. Backend latency

- Webhook intake synchronous ও lightweight রাখতে হবে।
- AI media processing, content generation, ad plan generation, CSV import/export এবং invoice PDF—দীর্ঘ কাজ background queue-তে চালাতে হবে।
- Function cold start, region latency, memory ও timeout মেপে প্রয়োজনমতো tuning।
- LLM call-এর আগে deterministic pre-check ও retrieval; অপ্রয়োজনীয় model call বাদ।
- Result cache কেবল stable/non-sensitive data-তে; price/stock-এর মতো live data stale cache থেকে দেখানো যাবে না।

### H4. AI cost controls

- প্রতি shop, প্রতি channel, প্রতি conversation ও প্রতি feature-এর token/cost হিসাব করতে হবে।
- Context-এ শেষ N message + compact summary রাখার নীতি পরীক্ষা; অপ্রাসঙ্গিক পুরোনো history বাদ।
- Model routing: সহজ FAQ/intent-এর জন্য কম খরচের model, কঠিন reasoning/ambiguous case-এ শক্তিশালী model—eval-এ সমমান প্রমাণিত হলে।
- Image/voice processing-এর size, duration ও retry cap enforce করতে হবে।
- Timeout বা repeated retry-তে LLM bill অস্বাভাবিক বাড়ছে কি না alert।
- Monthly spend budget এবং per-shop abnormal usage alert।

### H5. Capacity ও load test

- Webhook spike, simultaneous conversation, large import, month-end billing, tracking poll এবং daily reset—একসঙ্গে ঘটলে কী হয় পরীক্ষা।
- Firestore hot document/counter contention পরীক্ষা; প্রয়োজন হলে sharded counter বা aggregation strategy বিবেচনা।
- Cloud Tasks queue rate ও worker concurrency provider quota মেনে tune করতে হবে।
- Capacity threshold ছাড়ালে graceful degradation: অপ্রয়োজনীয় generator job queue হবে, কিন্তু order/price/stock integrity অক্ষুণ্ণ থাকবে।

---

## 12. Upgrade Workstream I — Monitoring, Logging ও Incident Response

**প্রভাবিত মডিউল:** M3, M4, M5, M7, M8, M13, M15  
**অগ্রাধিকার:** P0/P1

### I1. Structured logging ও trace

প্রতিটি গুরুত্বপূর্ণ workflow-তে একটি correlation ID ব্যবহার করতে হবে:

`webhook_event → queue_task → conversation_turn → tool_call → message_send → order/payment/courier action`

Log-এ রাখতে হবে:

- event/trace ID, shop ID-এর নিরাপদ internal reference, channel, function name, duration ও result code।
- retry count, provider error code ও idempotency key reference।
- প্রয়োজনীয় model/version ও token usage metadata।

Log-এ রাখা যাবে না:

- Access token, API key, payment secret।
- Full phone/address, raw customer media, unmasked transcript বা সম্পূর্ণ private message body।
- Cost price বা অন্য shop-এর sensitive data।

### I2. Alerting

নিচের অবস্থায় alert তৈরি করতে হবে:

- Webhook verification failure হঠাৎ বেড়ে যাওয়া।
- Queue backlog বা oldest task age threshold ছাড়ানো।
- AI send failure, provider 5xx বা invalid token বেড়ে যাওয়া।
- Payment-credit reconciliation mismatch।
- Courier booking unknown/failure বা tracking update আটকে যাওয়া।
- Firestore permission denied বা suspicious cross-shop access attempt।
- LLM cost/usage অস্বাভাবিক বৃদ্ধি।
- Backup job ব্যর্থ হওয়া।

Alert actionable হতে হবে: কোন service, কোন environment, কতটা impact এবং প্রথমে কী পরীক্ষা করতে হবে তা লেখা থাকবে।

### I3. Admin/Ops visibility

বর্তমান Admin/Ops module-কে শক্ত করে নিচের তথ্য দেখা যাবে:

- Channel health: connected, paused, token expired, permission issue।
- Queue health: pending, retrying, dead-letter ও oldest age।
- AI health: latency, tool failure, output guard rejection ও provider cost।
- Billing health: payment success, ledger mismatch ও credit state।
- Courier health: provider availability, booking error ও tracking delay।
- Shop-level usage/cost—sensitive customer content ছাড়া।

এগুলো বিদ্যমান Admin/Ops-এর operational view; আলাদা customer-facing feature হিসেবে নয়।

### I4. Incident runbook

`docs/runbooks/`-এ অন্তত এই runbook লিখতে হবে:

- Meta webhook outage / token invalid।
- Queue backlog / stuck conversation।
- AI wrong price or stock response।
- Duplicate order / stock mismatch।
- Payment received but credit not added।
- Duplicate or unknown courier booking।
- Data access/security incident।
- Accidental bad deploy / rollback।

প্রতিটি runbook-এ detection, immediate containment, diagnosis, recovery, data reconciliation ও post-incident review থাকবে।

---

## 13. Upgrade Workstream J — Content Generator ও Ad Plan-এর Output Quality

**প্রভাবিত মডিউল:** M10, M11, M15  
**অগ্রাধিকার:** P2

এগুলো নতুন করে বানানো নয়; বিদ্যমান generator-এর তথ্য ও output quality বাড়ানো।

### J1. Content Generator

- Inventory-তে না থাকা product feature, material, warranty, result বা discount বানিয়ে লেখা বন্ধ করতে হবে।
- Image analysis থেকে পাওয়া অনিশ্চিত attribute-কে fact হিসেবে না দেখিয়ে user confirmation নিতে হবে।
- একই product-এর জন্য Short Post/Full Post/Hook/Comment-এ তথ্য consistent রাখতে হবে।
- বাংলা ভাষার বানান, natural phrasing, Banglish input এবং English output আলাদাভাবে evaluate করতে হবে।
- Season calendar-এর date ও event admin review ছাড়া production prompt-এ ঢোকানো যাবে না।
- Brand-style prompt যেন কোনো brand-এর বিভ্রান্তিকর impersonation না করে; generic tone/structure নির্দেশনায় সীমাবদ্ধ রাখতে হবে।
- Content history-তে model version, prompt version ও generation timestamp রাখা, যাতে output regression trace করা যায়।

### J2. Ad Plan Generator

- CPM/CPC/CTR/cost-per-message benchmark-এ source, date range, sample size ও uncertainty label রাখতে হবে।
- প্রমাণ ছাড়া benchmark-কে guaranteed result হিসেবে দেখানো যাবে না।
- Budget split-এর যোগফল মোট budget-এর সমান কি না server-side verify করতে হবে।
- Ad policy knowledge pack-এর version, verified date ও source link রাখতে হবে।
- পুরোনো policy/benchmark দিয়ে plan তৈরি হলে warning দেখাতে হবে।
- Generated recommendation ও factual benchmark আলাদা করে উপস্থাপন করতে হবে।
- History থেকে re-open করলে পুরোনো plan immutable snapshot হিসেবে থাকবে; নতুন data দিয়ে বদলে যাবে না।

**Done criteria:** Generator-এর output grounded, reproducible এবং policy/benchmark freshness দৃশ্যমান হবে।

---

## 14. Upgrade Workstream K — UI/UX Polish ও Error Recovery

**প্রভাবিত মডিউল:** M1, M2, M4, M5, M7, M8, M10, M11, M12, M13, M14  
**অগ্রাধিকার:** P2

- UI-এর বর্তমান সাদা-কালো, minimal, English design system অক্ষুণ্ণ রাখতে হবে।
- প্রতিটি loading state-এ ব্যবহারকারী বুঝবে কাজ চলছে; দীর্ঘ কাজ হলে progress/status দেখাতে হবে।
- Error message-এ শুধু “Something went wrong” নয়; user কী করতে পারবেন তা বলা। Internal stack trace কখনো client-এ নয়।
- Network বিচ্ছিন্ন হলে form input হারাবে না—কিন্তু server confirmation ছাড়া order/payment success দেখানো যাবে না।
- Retry button duplicate action ঘটাবে না; action idempotent হতে হবে।
- Destructive action (disconnect, delete, reject, refund বা credential replace) স্পষ্ট confirmation ও ফলাফল দেখাবে।
- Status badge ও message-এর অর্থ সব screen-এ একই হবে।
- Empty state, permission error, expired token, limit reached এবং paused state-এর আলাদা explanation থাকবে।
- বাংলা product/customer content দীর্ঘ হলে UI overflow, line wrapping ও PDF layout পরীক্ষা।
- Accessibility: keyboard navigation (Web), screen reader labels, contrast, text scaling এবং focus order পরীক্ষা।

---

## 15. মডিউলভিত্তিক Strengthening Matrix

| বিদ্যমান মডিউল | নতুন feature নয়—যে অংশ শক্ত হবে | অগ্রাধিকার |
|---|---|---|
| M1 Account & Onboarding | Auth/session, ownership, validation, recovery ও onboarding data integrity | P0/P1 |
| M2 Business Data | Inventory sync conflict, CSV validation, embedding freshness, knowledge approval, API security | P0/P1 |
| M3 AI Engine | Tool contracts, output guard, eval, order idempotency, cost controls, trace | P0 |
| M4 Messenger | Webhook, token health, echo/silence, pause/disconnect race, retry | P0/P1 |
| M5 WhatsApp | Window/policy config, usage metering, token/permission status, duplicate event handling | P0/P1 |
| M6 Multimodal | Image confidence, voice transcript validation, media limits, temporary file cleanup | P1 |
| M7 Orders & Invoices | State machine, stock atomicity, duplicate prevention, invoice consistency | P0 |
| M8 Couriers | Adapter consistency, token refresh, booking idempotency, tracking reconciliation | P1 |
| M9 Fraud Network | HMAC lifecycle, dedupe, rate limit, false-positive review, privacy controls | P0/P1 |
| M10 Content Generator | Fact grounding, language quality, prompt version, season/brand style validation | P2 |
| M11 Ad Plan Generator | Benchmark provenance/freshness, budget math, policy versioning, reproducibility | P2 |
| M12 Customers & Analytics | Metric correctness, pagination, notification dedupe, customer data access control | P1/P2 |
| M13 Plans, Limits & Credits | Ledger, webhook idempotency, concurrency-safe metering, reconciliation | P0 |
| M14 Channel Controls & Privacy | Pause/schedule/silence race, disconnect completeness, retention/deletion | P0/P1 |
| M15 Admin & Ops | RBAC, masked trace, system health, audit trail, incident tools | P0/P1 |

---

## 16. বাস্তবায়নের প্রস্তাবিত Release Plan

প্রতিটি release production-ready হতে হবে। নির্দিষ্ট সময়ের চেয়ে dependency ও exit criteria-কে অগ্রাধিকার দিতে হবে।

### Release 0 — Production Audit ও Baseline

**কাজ:** Section 2-এর audit, service map, risk register, latency/cost/error baseline।  
**শেষ হবে যখন:** কোন অংশ live/partial, কোন ঝুঁকি Critical এবং কোন metric এখনকার baseline—সব লিখিত ও যাচাই করা।

### Release 1 — Critical Data & Security Fixes

**কাজ:** Tenant isolation, Firestore/Storage rules, server-side validation, secret scan, backup/restore test, audit log, sensitive log masking।  
**শেষ হবে যখন:** Cross-shop tests pass, private data client থেকে inaccessible, backup restore verified এবং security-critical issue বন্ধ।

### Release 2 — Order, Stock & Billing Integrity

**কাজ:** Transaction, idempotency, order state machine, stock update, credit ledger, payment webhook verification, reconciliation।  
**শেষ হবে যখন:** Duplicate event-এ duplicate order/stock movement/credit হবে না এবং order total ও balance reconcile হবে।

### Release 3 — AI Accuracy & Channel Reliability

**কাজ:** Tool contract, deterministic output guard, expanded eval, webhook/queue retry, dead-letter/replay, pause/disconnect race fixes।  
**শেষ হবে যখন:** Critical AI eval gate pass, duplicate webhook-এ duplicate reply/order নেই, queue retry ও recovery test pass।

### Release 4 — Courier & Multimodal Hardening

**কাজ:** পাঁচ courier adapter-এর failure handling, duplicate booking prevention, tracking reconciliation, voice/image confidence ও media cleanup।  
**শেষ হবে যখন:** সব provider-এর sandbox/controlled test pass এবং uncertain media input নিরাপদভাবে clarification/owner loop-এ যায়।

### Release 5 — Performance & Cost Optimization

**কাজ:** Flutter profiling, query optimization, pagination, cache review, LLM model routing, token/cost budget, load test।  
**শেষ হবে যখন:** baseline-এর তুলনায় measurable improvement এবং agreed latency/cost target অর্জিত।

### Release 6 — Operational Readiness & UX Polish

**কাজ:** Alerts, runbooks, Admin/Ops visibility, error recovery, accessibility, release/rollback rehearsal।  
**শেষ হবে যখন:** test incident ধরে team/system detect, diagnose, contain ও recover করতে পারে; critical workflow-এ user-friendly recovery আছে।

---

## 17. Quality Gates ও Proposed Success Metrics

নিচের সংখ্যাগুলো **প্রস্তাবিত engineering target**, বর্তমান performance-এর দাবি নয়। Release 0 baseline নেওয়ার পর target বাস্তব traffic ও provider limit অনুযায়ী চূড়ান্ত করতে হবে।

| ক্ষেত্র | Proposed target | কীভাবে মাপা হবে |
|---|---|---|
| Cross-shop data access | Unauthorized access = 0 | Rules/API security tests ও penetration tests |
| Cost-price leakage | 0 | Automated adversarial eval + log scan |
| AI price/stock mismatch | Critical eval-এ 0 | Ground-truth inventory eval |
| Duplicate order | 0 | Webhook/retry/concurrency replay tests |
| Duplicate payment credit | 0 | Payment webhook replay + ledger reconciliation |
| Stock movement mismatch | 0 unresolved critical mismatch | Order/stock reconciliation job |
| Webhook acceptance | 99.9%+ durable enqueue target | Webhook success metric |
| Queue recovery | Retryable task হারাবে না | Queue age, retry ও dead-letter monitoring |
| AI response latency | Baseline থেকে উন্নতি; P95 target Release 0-তে নির্ধারণ | End-to-end trace |
| App performance | প্রধান screen-এর P95 baseline থেকে উন্নতি | Flutter/Web performance monitoring |
| Monthly AI cost | Per-shop budget-এর মধ্যে | Model/token cost dashboard |
| Payment reconciliation | প্রতিদিন সব successful payment accounted | Gateway বনাম ledger report |
| Courier booking | Duplicate booking = 0 | Idempotency/reconciliation tests |
| Backup recovery | নিয়মিত restore drill সফল | Restore test report |

### Release blocker

নিচের যেকোনো একটি ঘটলে release production-এ যাবে না:

- Cross-tenant access বা secret leakage।
- ভুল price/stock বা cost-price leak-এর critical reproducible case।
- Duplicate order, stock decrement বা payment credit।
- Payment success হলেও credit হারানো এবং reconciliation fallback না থাকা।
- Pause/disconnect করার পর AI message পাঠানো।
- Backup থেকে restore করা যাচ্ছে না।
- Critical regression test fail।

---

## 18. Testing Strategy

### Automated tests

- Unit: pricing calculation, order state transition, phone normalization, limit calculation, credit ledger, courier status mapping।
- Integration: Firestore transaction, Cloud Tasks retry, webhook signature, payment event, courier token refresh।
- Security: shop isolation, private collection access, prompt injection, secret scanning, API rate limit।
- AI evaluation: বাংলা/English/Banglish, factual grounding, tool correctness, order behavior, image/voice confidence।
- UI: critical flow, loading/error/empty state, small viewport, keyboard/accessibility ও PDF rendering।

### Failure-injection tests

- LLM provider timeout/429/5xx।
- Meta webhook duplicate/out-of-order এবং send failure।
- Firestore transient failure।
- Payment webhook duplicate/delayed/missing।
- Courier API timeout—provider side-এ booking হয়েছে কিন্তু response হারিয়েছে।
- Token expiry during job।
- Worker crash after DB write but before message send।
- Pause/disconnect during active processing।

### Regression rule

যে production bug একবার পাওয়া যাবে, সেটির জন্য regression test যোগ করতে হবে। একই bug শুধু manual fix করে release শেষ করা যাবে না।

---

## 19. Deployment, Backup ও Rollback Policy

- Production-এর আগে staging-এ একই configuration shape দিয়ে end-to-end test করতে হবে; production secret staging-এ ব্যবহার নয়।
- Database/schema পরিবর্তনে backward-compatible deployment করতে হবে: আগে reader compatible, তারপর writer change, শেষে পুরোনো field cleanup।
- Cloud Functions ও web deployment versioned release হিসেবে রাখতে হবে।
- Feature flag/config দিয়ে risky behavior ধাপে চালু করতে হবে; config change audit log-এ থাকবে।
- Critical release-এর আগে Firestore export/backup status যাচাই করতে হবে।
- নিয়মিত restore drill করে বাস্তবে data recovery time ও data loss window পরিমাপ করতে হবে।
- Rollback শুধু code rollback নয়; schema/config/payment side effect কীভাবে ফিরবে তা release note-এ লিখতে হবে।
- Deployment শেষে smoke test: login, inventory read, AI test conversation, order create, invoice generate, billing status, channel health।

---

## 20. Documentation & Ownership

প্রতিটি release-এর সঙ্গে নিচের নথি আপডেট করতে হবে:

- `docs/architecture/` — বাস্তব architecture ও data flow।
- `docs/security/` — permission matrix, secret rotation, retention/deletion।
- `docs/runbooks/` — incident response।
- `docs/testing/` — automated test ও AI eval coverage।
- `docs/releases/` — কী বদলেছে, migration, rollback ও known issue।
- `docs/metrics/` — baseline, SLO/target ও trend।

প্রতিটি কাজের ticket-এ থাকতে হবে: problem, user/business impact, affected module, root cause, proposed fix, test plan, rollback plan এবং acceptance criteria।

---

## 21. প্রথমে যে 15টি কাজ করা উচিত

নিচের তালিকাটি প্রাথমিক অগ্রাধিকার। Audit-এ বাস্তব ঝুঁকি ভিন্ন পাওয়া গেলে ক্রম পরিবর্তন করা যাবে।

1. Firestore ও Storage-এর tenant isolation test চালানো।
2. `items_private`, credentials এবং fraud data client-side inaccessible নিশ্চিত করা।
3. Order confirmation, stock decrement ও restore-এ idempotent transaction নিশ্চিত করা।
4. Payment webhook signature verification ও duplicate-credit prevention পরীক্ষা।
5. Credit ledger ও displayed balance reconcile করা।
6. Webhook duplicate/out-of-order event replay test চালানো।
7. Cloud Tasks stuck task, retry ও dead-letter recovery পরীক্ষা।
8. AI-কে stale/unknown inventory থেকে দাম-স্টক বলতে না দেওয়ার test যোগ করা।
9. AI output guard-এ deterministic price/stock/order-total validation যোগ করা।
10. Prompt injection ও cross-shop data leakage eval চালানো।
11. Pause/disconnect-এর সময় active job send বন্ধ হচ্ছে কি না পরীক্ষা।
12. Courier timeout-এর পরে duplicate booking ঠেকানোর flow পরীক্ষা।
13. Production logging থেকে phone, address, token ও raw media সরানো/mask করা।
14. Backup থেকে restore drill করা।
15. Production baseline নিয়ে latency, error rate, AI cost ও queue delay dashboard তৈরি/হালনাগাদ করা।

---

## 22. Final Definition of Done

Build AI-এর strengthening কাজ সম্পন্ন বলা যাবে যখন:

- বিদ্যমান M1–M15 functionality regression ছাড়া কাজ করে।
- Core data operation transaction ও idempotency-guarded।
- AI price/stock/order answer tested source data থেকে আসে এবং uncertainty হলে থামে।
- Webhook, queue, payment ও courier failure recover করা যায়; duplicate side effect হয় না।
- Shop isolation, credential security, privacy retention ও deletion verified।
- App/backend performance ও AI cost পরিমাপযোগ্য এবং baseline-এর তুলনায় উন্নত।
- Alert, runbook, backup/restore ও rollback বাস্তবে tested।
- নতুন customer-facing feature যোগ না করেও existing workflow-এর reliability ও user experience উন্নত হয়েছে।

**মূল নীতি:** Build AI-কে আরও বড় করার আগে, বর্তমানে যা আছে সেটাকে এমনভাবে শক্ত করতে হবে যেন ভুল ডেটা, duplicate action, অপ্রত্যাশিত downtime, নিরাপত্তার দুর্বলতা বা অপ্রয়োজনীয় AI খরচের কারণে ব্যবসার ক্ষতি না হয়।
