# Phase 1 - Business Data

Status: code written. The Dart code has not been compiled or tested, and the SQL has not been run (no Flutter SDK or database was available). The TypeScript functions were type-checked and their 15 unit tests pass.

## What was built

**App**
- Onboarding after the first sign-in, and Edit shop profile in Settings.
- Inventory tab with two parts: Items and Knowledge.
- Items: search, add, edit, delete; product or service; price, optional cost price, stock or "not tracked", variants, visibility, up to 5 images.
- CSV import (file or pasted text, column mapping, preview, batch import) and CSV export (clipboard).
- Knowledge: questions and answers the AI will use.
- API access: create and revoke keys for the public API.

**Database** (`supabase/migrations/20261117000000_business_data.sql`)
- `items`, `items_private` (cost price), `knowledge`, `shop_api_keys`.
- Functions: `import_items`, `update_stock`, `search_items`, `search_knowledge`.
- Row Level Security on every table, and column-level grants so the app cannot write embeddings, plan or AI state.
- Items and knowledge entries become "pending" when their searchable text changes. Price and stock changes do not.

**Edge Functions** (`supabase/functions`)
- `public-api`: API-key authenticated items and stock endpoints (see `docs/API.md`).
- `embed-items`: fills embeddings for pending rows, through any OpenAI-compatible provider, 1024 numbers each. Skips quietly when no key is set.

## How it fits together

1. The owner adds items in the app, by CSV, or through the API. All three end up in the same `items` table with a `source` of `app`, `csv` or `api`.
2. A saved item is "pending". The app then calls `embed-items`; a cron job can also call it every 2 minutes.
3. Search works by name immediately and by meaning once embeddings exist.
4. The AI (Phase 2) will search with `search_items` and `search_knowledge`. They never return cost prices.

## Security notes

- Cost price lives in `items_private`. The app lets the owner read and write it. The AI worker must never query that table.
- The API key is generated on the device and only its SHA-256 hash is stored. The full key is shown once.
- The public API uses the `service_role` key inside the function, always scoped to the shop that owns the API key. That key is never in the app or in any build secret.
- `import_items` and `update_stock` run as the signed-in owner (so Row Level Security applies) when called from the app.

## How to run it

See `README.md` section 2 (setup) and `docs/API.md`.
Order: Deploy database, Deploy functions, then build the app.

## Not verified

- `flutter analyze`, `flutter test` (never run).
- Both SQL migrations on a real database.
- The Edge Functions on Supabase (they type-check and the pure logic is tested, but they have not been deployed).
- Image upload and signed links, file picking on Android and Web.
- The embedding provider call against a real provider.

## Left for later

- Automated tests for the database policies.
- API rate limiting.
- CSV export as a real file download.
- Variants and images in CSV.
- Automatic stock changes from orders (Phase 4).
