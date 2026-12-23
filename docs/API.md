# EZ Sales AI public API

For a shop owner's own website or tools. It creates and updates items and stock. It never returns
cost prices or any other shop's data.

Base URL (replace the project reference):

```
https://<project-ref>.supabase.co/functions/v1/public-api/v1
```

The app shows the exact URL under Inventory, API access.

## Authentication

Create a key in the app: Inventory, API access, Create key. Copy it right away, it is shown once.
Only a hash is stored, so a lost key cannot be recovered: revoke it and create a new one.

Send it on every request:

```
Authorization: Bearer bai_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

`x-api-key: <key>` also works. A key belongs to one shop. Revoking a key stops it immediately.

## Items

Items are matched by `external_id`: your own product code (SKU or database id).

### Create or update items

`PUT /v1/items`, up to 200 items per call.

```json
{
  "items": [
    {
      "external_id": "SKU-1001",
      "name": "Cotton Panjabi",
      "type": "product",
      "category": "Fashion",
      "description": "Soft cotton, Eid collection",
      "price": 1250,
      "cost_price": 800,
      "stock": 12,
      "is_active": true,
      "attributes": { "color": "White" },
      "variants": [{ "name": "M", "stock": 5 }, { "name": "L", "stock": 7 }]
    }
  ]
}
```

- `external_id` and `name` are required in every row.
- Other fields are optional. On an update, a field you leave out stays as it is.
- `type` is `product` or `service`. `price` and `cost_price` are numbers, 0 or more.
- `stock` is a whole number, 0 or more. `null` means "do not track stock".
- `cost_price` is private: only you see it in the app, and the AI never gets it.
- Images are added in the app (not through the API yet).

Response:

```json
{ "created": 1, "updated": 0, "errors": [] }
```

`errors` lists rows that failed, as `{ "row": 3, "message": "..." }` (row is the position in your
request, starting at 1). The other rows are still saved.

### Update stock or price only

`PATCH /v1/items/stock`

```json
{ "updates": [{ "external_id": "SKU-1001", "stock": 9 }, { "external_id": "SKU-1002", "stock": 0, "price": 499 }] }
```

A single update also works: `{ "external_id": "SKU-1001", "stock": 9 }`. Each update needs
`external_id` and at least one of `stock` or `price`.

Response: `{ "updated": 2, "errors": [] }`. An unknown `external_id` is reported in `errors`.

### Inbound webhook

`POST /v1/webhooks/stock` takes the same body as `PATCH /v1/items/stock`. Point your website's
"stock changed" webhook at it and add the `Authorization` header.

### List items

`GET /v1/items?limit=50&offset=0` (limit up to 200). Returns `external_id`, `name`, `type`,
`category`, `description`, `price`, `stock`, `is_active`, `source`, `updated_at`.

## Example

```
curl -X PATCH "https://<project-ref>.supabase.co/functions/v1/public-api/v1/items/stock" \
  -H "Authorization: Bearer bai_live_..." \
  -H "Content-Type: application/json" \
  -d '{"updates":[{"external_id":"SKU-1001","stock":9}]}'
```

## Errors

| Status | Meaning |
|---|---|
| 400 | The body is not valid. The message says which field. |
| 401 | Missing, wrong or revoked key. |
| 404 | Unknown route or method. |
| 413 | The body is larger than 1 MB. |
| 429 | Too many requests. Wait the number of seconds in the `Retry-After` header. |
| 500 | Something failed on our side. Try again. |

## Limits

- 200 items or updates per call.
- Names up to 200 characters.
- 120 requests a minute per API key, and 300 a minute per network address. Above that the answer is 429 with a `Retry-After` header (seconds). Send fewer, larger calls (up to 200 items each) instead of many small ones.
- Request body up to 1 MB.

## Embeddings (semantic search)

When an item or knowledge entry changes, it is marked "pending". The `embed-items` function turns
the text into a 1024-number vector so the AI can find items by meaning, not only by exact words
(important for Bengali and Banglish).

- Turn it on by setting the function secrets `EMBEDDING_API_KEY` (required),
  `EMBEDDING_BASE_URL` (default `https://api.openai.com/v1`) and `EMBEDDING_MODEL`
  (default `text-embedding-3-small`). Use the "Deploy functions" workflow with the matching GitHub secrets.
- The provider must offer an OpenAI-compatible `/embeddings` endpoint that can return 1024 numbers.
- Without a key nothing breaks: items stay "pending" and search still works by name.
- The app calls the function after saving. To also catch CSV imports and API changes, run
  `supabase/optional/embed_cron.sql` once (runs every 2 minutes).
- The final embedding model is chosen in Phase 2 by testing on real Bengali conversations.

## Messenger functions (Phase 3)

These are called by Meta, the app or the database cron, not by a customer's website. Details and setup:
`docs/META_SETUP.md` and `docs/phases/PHASE-3.md`.

| Function | Called by | Login needed | Purpose |
|---|---|---|---|
| `messenger-webhook` | Meta | No (checks Meta's signature) | `GET` answers Meta's address check. `POST` receives messages, echoes and postbacks. |
| `facebook-callback` | Facebook (browser redirect) | No (checks a secret `state`) | Finishes the owner's Facebook login and redirects to `APP_URL/fb-connected.html`. |
| `channels` | The app | Owner login | `facebook_start`, `facebook_status`, `connect_page`, `update_settings`, `disconnect`, `block`, `unblock`. |
| `channel-worker` | The database cron | Service role key | Answers left-over messages, sends reminders, cleans up. |
| `meta-data-deletion` | Meta | No (checks Meta's signed request) | Data deletion and deauthorize callbacks. |
