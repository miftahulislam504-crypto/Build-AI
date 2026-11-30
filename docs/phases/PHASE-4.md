# Phase 4 - Orders and Customers

Status: **code written, never compiled or run.** The TypeScript part is tested (218 tests pass, `tsc --strict` is clean). The Dart screens and the SQL have not been run, the same as every phase before. Read "Left for you" first.

## What was built

**Orders**

- One order list for Messenger, WhatsApp and manual orders. New orders from the AI appear live. Search by number, name or phone. Filters: All, Needs review, Pending, Confirmed, In delivery, Delivered, Cancelled or returned, with counts.
- Order screen: customer, items, totals, note, status buttons, history, call the customer, link to the customer.
- Status flow with the buttons the owner needs. The database decides what is allowed (`order_transition_allowed`); the app only shows the buttons. A CI check (`tools/check_order_flow.py`) fails if the two differ.
- `needs_review`: **Approve** (goes to Pending) or **Reject** (Cancelled), or **Message customer**. Moving an order out of review settles its question in the Inbox. The Inbox card has an **Open order** button.
- Manual orders: choose an existing customer or type one, add items from the inventory (with variant) or a custom line, change quantity and price, delivery charge, discount, note. Starts as Confirmed (takes stock) or Pending.
- Edit details of an order: name, phone, address, note, delivery charge, discount. A new phone number moves the order to the right customer.
- Message customer: the owner's words go out as written through the chat the order came from (new Edge Function `order-actions`). After 24 hours since the customer's last message nothing is sent and the owner is shown the phone number. A manual order has no chat, so the owner is told to call. After sending, the AI stays quiet in that chat for the Page's silence time.
- Invoice: PDF generated on the phone, shared (Android share sheet, Web download) or printed. Language follows the shop's reply language: Bengali, English, or both. Shop phone and address are new optional fields in the shop form.

**Stock** (the plan: confirmed reduces, cancel or return gives back)

- Stock is taken when an order becomes Confirmed (or is created Confirmed). A line uses the variant's stock when that variant has a stock number, otherwise the item's stock; an item without a stock number is not tracked.
- Not enough stock stops the confirmation with a clear message. The owner may **Confirm anyway**: stock goes to zero for the short item.
- The exact amounts taken are saved on the order (`stock_moves`), so Cancel or Return gives back exactly that, once. Cancelling an order that never took stock changes nothing.

**Customers**

- A customer is created by the first order with a phone number (one per phone number per shop). List with search, "Caution only" filter, CSV export (copied to the clipboard, like the inventory).
- Customer screen: orders, delivered, cancelled, returned, spent, order history, edit name, address and note.
- **Caution mark** with an optional reason. It is a warning for the owner and blocks nothing. One small link to the AI: a new order from a number with a caution goes to Needs review ("You marked this customer with a caution"). The `check_phone_risk` tool also reports it.
- "Blocked" shows when one of the customer's chats is blocked (block and unblock stay in the chat screen from Phase 3).

**Analytics**

- Last 7, 30 or 90 days (Asia/Dhaka days): sales, orders, share by source, cancelled, AI replies, with plain black bar charts. Quiet days are included.
- **Home** now shows what needs you (orders to review, pending orders, open questions) and today's sales, orders and AI replies.

**Notifications** (email, because the app has no Android push)

- New: email when the AI takes an order, and a different subject when one needs review. At most one email per shop every 5 minutes; orders that arrive meanwhile are listed in the next email.
- Settings has three switches: new orders, questions from the AI, daily limit reached. The "channel needs reconnect" email is always sent.

## Rules worth knowing

| Question | Answer |
|---|---|
| What counts as **sales**? | Orders that are Confirmed, Booked, In transit or Delivered. Not Pending, Needs review, Cancelled or Returned. |
| What is **Spent** on a customer? | The same rule, summed over that customer's orders. |
| Which day does an order belong to in Analytics? | The day it was created (Asia/Dhaka), not the day it was delivered. |
| Test-chat orders? | Never shown in the Orders list, Customers or Analytics, and deleted together with the test chat. If you open one from the Inbox it says so, and it cannot be confirmed (so it never takes real stock). |
| Order numbers | 1, 2, 3 per shop, in creation order. Existing orders were numbered by the migration. |
| Who can change an order? | Only database functions (`set_order_status`, `create_manual_order`, `update_order`). The app has no write access to the orders table, so totals and stock cannot be faked from the client. |

## Where this differs from the plan, and why

1. **FCM push is email.** Decided earlier (no Firebase). The three alerts above replace "new order, needs_review".
2. **The invoice is not stored.** The plan lists invoice PDFs in storage; they are rebuilt on demand from the order, which is always current. The `invoices` bucket stays unused.
3. **The invoice text is an image inside the PDF.** Bengali needs complex text shaping. Flutter's text engine does it correctly with the bundled Noto Sans Bengali; I could not confirm that the `pdf` package does, so the pages are drawn by Flutter and the PDF wraps them. Consequence: text in the invoice cannot be selected or searched. The page size is A4 only.
4. **Customers are matched by phone number, not by hash.** The HMAC hash is for the shared fraud network (Phase 8). Here the data belongs to one shop.
5. **Automatic caution (2 or more cancellations) is Phase 8.** Here the mark is set by the owner.
6. **The items of an order cannot be edited.** Contact details, note, delivery charge and discount can. To change items, cancel and add a new order. Editing lines would mean re-doing stock.
7. **Approve is not Confirm.** Following the plan's flow, Approve moves Needs review to Pending, and Confirm is a second tap (that is the moment stock is taken).

## Decisions you may want to change

- Manual orders start as **Confirmed**, because the owner took them. Pending is one tap away on the form.
- "Spent" and "sales" ignore Pending. If you would rather count everything not cancelled, it is one line in `customer_overview` and `analytics_daily`.
- A customer with a caution still gets an AI conversation; only the order waits for review.

## Left for you

1. **Deploy database** (new migration `20261120000000_orders_customers.sql`) **before** installing the new app. The app now reads columns that exist only after the migration (`contact_phone`, `address`, `notify_*`), so an old database breaks the app.
2. **Deploy functions** (new function `order-actions`; the AI worker changed too).
3. CI: send the `flutter analyze` and `flutter test` log. Nothing in Dart has ever been compiled. This phase adds about 3,500 lines of it.
4. Try on a phone, in this order:
   1. Settings, shop details: add phone and address.
   2. New order by hand with a product that has stock. Confirm it. Check that Inventory stock went down. Cancel it. Check that stock came back.
   3. Try to order more than the stock. Check the message and "Confirm anyway".
   4. A customer exists after a manual order with a phone number (the test chat never creates customers). Open that customer and mark a caution. Then, in the AI Playground, order something with the same phone number. The order is saved in the test chat (not shown in the list) and the Inbox gets an "Order to review" question; on a real chat it also shows in Orders as Needs review.
   5. On a review order: Message customer (needs a real Messenger chat), Approve, Confirm.
   6. Share an invoice with a Bengali name and address. Look at conjuncts and vowel signs (for example in a name like Sumi or a word like "ঢাকা").
   7. Web: download the invoice, and try Print.
   8. Analytics: the numbers should match the orders you made.
5. The migration has never been run on Postgres. Run it on a copy of your database first if you can.

## Known gaps

- Never run: Dart, SQL, `order-actions`. The TypeScript logic is tested with fakes.
- `pdf ^3.11.1` and `printing ^5.13.2` were chosen without network access to check current versions. If `flutter pub get` complains, change the numbers. The **Print** button on the web uses the browser print dialog; I could not check whether the `printing` package needs an extra script in `web/index.html` there. Share (download) does not.
- The order list loads the newest 300 orders; search covers those only. Customers: newest 2,000, searched on the phone.
- The order screen reloads after your own actions but does not live-update when the AI changes the same order.
- Two phone numbers for one person are two customers. There is no merge and no delete of a customer.
- No advance-payment or refund tracking. No logo or payment line on the invoice.
- Customer CSV goes to the clipboard, like the inventory export.
- The 24-hour window check in `order-actions` uses the customer's last message time; the AI worker's own check is the same rule, but they are two copies.
- The database trigger from Phase 1 that marks an item for re-embedding was replaced: a change of **variant stock** no longer triggers it (stock was never meant to).

## Files

| Area | Files |
|---|---|
| Database | `supabase/migrations/20261120000000_orders_customers.sql` |
| Server | `supabase/functions/order-actions/`, `_shared/orders/message.ts` (+ test), `_shared/ai/notify.ts` (order email, switches), `_shared/ai/order.ts` and `tools.ts` (caution), `_shared/ai/pipeline.ts` (order hook), `_shared/channels/runtime.ts` |
| App: orders | `lib/features/orders/` (domain, data, application, presentation, `invoice/`) |
| App: customers | `lib/features/customers/` |
| App: analytics | `lib/features/analytics/` |
| App: other | `home_screen.dart`, `owner_question_card.dart`, `settings_screen.dart`, `shop_form_screen.dart`, `shop.dart`, router and More menu |
| Checks | `tools/check_order_flow.py` (new CI step) |
| Tests | Dart: `order_models`, `customer_models`, `analytics_models`, `invoice`, `dhaka_time`, plus additions to `validators`, `models`, `ai_models`. TypeScript: `orders/message.test.ts`, `ai/notify.test.ts`, additions to `order.test.ts` and `pipeline.test.ts` |
