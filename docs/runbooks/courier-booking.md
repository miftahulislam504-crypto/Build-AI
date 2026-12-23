# কুরিয়ার বুকিং: "পার্সেল থাকতে পারে", status মানচিত্র ও হাতে করার উপায় (S4, R-27 থেকে R-31)

কুরিয়ারের API আসল account-এ এখনো চালানো হয়নি (`docs/phases/PHASE-7.md`)। নিচের সব নিয়ম fake উত্তরের test-এ যাচাই করা। আসল account-এ যাচাই করতে `tools/courier_check.ts` (শেষ অংশ)।

## ১. বুকিংয়ের প্রতিটি চেষ্টা লেখা থাকে

`courier_booking_attempts` (শুধু server দেখে, অ্যাপ নয়)। কুরিয়ারকে ডাকার **আগে** একটি সারি `started` হয়ে লেখা হয়। উত্তর এলে:

| অবস্থা | মানে | অর্ডারের কী হয় |
|---|---|---|
| `succeeded` | পার্সেল তৈরি, অর্ডারে সেভ | `booked` |
| `failed` | কুরিয়ার পরিষ্কার "না" বলেছে (ভুল তথ্য, ভুল login, `503`, `429`) | অর্ডার সঙ্গে সঙ্গে মুক্ত, আবার বুক করা যায় |
| `unknown` | উত্তর আসেনি বা পরিষ্কার নয় (timeout, `500`, `502`, `504`, পড়া যায়নি, পার্সেল হয়েছে কিন্তু এখানে সেভ হয়নি) | অর্ডার ৫ মিনিট লক; তারপর নিচের নিয়মে |
| `started` যা শেষ হয়নি | function মাঝপথে মরেছে | ৫ মিনিট পর `unknown` ধরা হয় |

সারিতে শুধু কুরিয়ার, reference (`BAI-12`), পাঠানো COD ও ওজন, ত্রুটির ধরন, HTTP code ও আমাদের লেখা ছোট নোট থাকে। কুরিয়ারের উত্তরের লেখা, login বা গ্রাহকের তথ্য নয়।

## ২. `unknown` হলে মালিক কী দেখেন ও কী করেন

৫ মিনিট পর মালিক আবার Book চাপলে সরাসরি আবার বুক হয় **না**।

**Steadfast:** আমাদের reference দিয়ে Steadfast-কে জিজ্ঞেস করা হয় (`status_by_invoice`)।
- পার্সেল আছে: অর্ডারে সেভ হয় (আগের চেষ্টার COD ও ওজনসহ), নতুন বুকিং হয় না। tracking code হিসেবে `BAI-12` দেখায়; আসল code Steadfast panel-এ।
- Steadfast পরিষ্কার JSON-এ "নেই" বলেছে (`404`): একই reference দিয়ে আবার বুক হয়।
- উত্তর পরিষ্কার নয় (`503`, gateway-র `404` পাতা, নেটওয়ার্ক): নিচের হাতে-যাচাই।

**বাকি চার কুরিয়ার (এবং Steadfast যখন উত্তর দিতে পারে না):** অ্যাপ ইংরেজিতে এই অর্থের লেখা দেখায় (আগের বার কুরিয়ার উত্তর দেয়নি, পার্সেল থাকতে পারে; panel-এ `BAI-12` খুঁজুন; থাকলে ব্যবহার করুন, আবার বুক করতে চাইলে আগে panel-এ cancel করুন; না থাকলে আবার Book চাপুন)। নিয়ম:
1. কুরিয়ারের panel খুলে `BAI-<অর্ডার নম্বর>` খুঁজুন। আমরা এটি পাঠাই: RedX-এ `merchant_invoice_id`, Pathao ও CarryBee-তে `merchant_order_id`, Steadfast-এ `invoice`, Paperfly-তে order reference হিসেবে। panel-এ এগুলোর নাম অন্য হতে পারে (panel আমরা দেখিনি)।
2. **পার্সেল আছে:** panel-এ cancel করুন, তারপর অ্যাপে আবার বুক করুন। অথবা পার্সেল রেখে দিন, অর্ডারে হাতে status দিন (**Mark as in transit** / **Mark as delivered**)। তাহলে অ্যাপ এই পার্সেল ট্র্যাক করবে না।
3. **পার্সেল নেই:** অ্যাপে আবার Book চাপুন। প্রথম চাপে শুধু ব্যাখ্যা আসে (ভুল করে দুবার চাপা ঠেকাতে)। **১০ সেকেন্ড থেকে ১৫ মিনিটের মধ্যে** দ্বিতীয়বার চাপলে বুক হয়। ১৫ মিনিট পার হলে আবার প্রথম চাপ থেকে।

নতুন চেষ্টা আগের reference আবার ব্যবহার করে (`BAI-12`, `-2` নয়), যাতে যে কুরিয়ার reference মেলায় সে ধরতে পারে।

**ডাটাবেসে দেখা (SQL editor):**
```sql
-- যে অর্ডারের উত্তর আসেনি
select a.order_id, o.order_no, a.provider, a.reference, a.status, a.error_kind, a.http_status, a.note, a.started_at, a.ack_at
  from public.courier_booking_attempts a join public.orders o on o.id = a.order_id
 where a.status in ('started', 'unknown') and o.courier_consignment_id is null
 order by a.started_at;
```
আটকে থাকা অর্ডারকে `ops_health()` ইতিমধ্যে `courier_booking_stuck` (critical) বলে (১০ মিনিটের বেশি `booking`)।

## ৩. COD

অ্যাপ বুকিংয়ের সময় COD সংখ্যা পাঠাতে পারে, কিন্তু server `০` থেকে **অর্ডারের মোট** পর্যন্ত পূর্ণসংখ্যাই নেয়। বেশি হলে "cash to collect cannot be more than the order total" বলে বুক হয় না, অর্ডার মুক্ত থাকে। অগ্রিম নেওয়া থাকলে কম বা `0` দেওয়া যায়।

## ৪. পার্সেলের check

প্রতি ৩০ মিনিট (`COURIER_POLL_MINUTES`) মাত্র `booked` ও `in_transit` পার্সেলের। কোনো পার্সেলের check ব্যর্থ হলে (কুরিয়ার বন্ধ, উত্তর অর্থহীন, কুরিয়ার disconnect) পরেরটি দেরিতে: ৩০, ৬০, ১২০, ২৪০ মিনিট, সর্বোচ্চ ৩৬০। একটি ভালো উত্তরে গতি আগের মতো। `orders.courier_sync_failures` সংখ্যাটি দেখায়।

কুরিয়ার বন্ধ থাকলে অর্ডারের অবস্থা বদলায় না। কখনো বানানো `delivered`/`returned` দেখানো হয় না। Paperfly ত্রুটি-কোডসহ উত্তর দিলে সেটি status নয়, ব্যর্থ check।

## ৫. Pathao login ও token

- এক account-এ একবারে একটি অনুরোধ token renew করে (`courier_lease_try`, ৩০ সেকেন্ড)। বাকিরা কয়েক সেকেন্ড অপেক্ষা করে নতুন token নেয়। ৪ সেকেন্ডে না পেলে "Pathao is signing in for another request. Try again in a minute." (বুকিংয়ের ক্ষেত্রে অর্ডার মুক্ত হয়, কারণ কুরিয়ারে কিছু যায়নি)।
- Renew-র token সেভ হয় শুধু যদি সেভ থাকা login বদলায়নি। মালিক নতুন password দিলে বা disconnect করলে চলমান অনুরোধ পুরোনো login ফিরিয়ে লেখে না।
- Pathao login-এর timeout এখন "পার্সেল থাকতে পারে" নয় (login-এ পার্সেল তৈরি হয় না)।
- Credential বদলানোর পর **Connect** আবার চাপলেই login যাচাই হয় (`connect()`): এটাই health check।
- Disconnect করলে login, token ও lease একসঙ্গে মোছে (`courier_secrets` cascade)।

## ৬. Status মানচিত্র (কুরিয়ারের শব্দ থেকে অর্ডারের অবস্থা)

কুরিয়ারের নিজের শব্দ অ্যাপে যেমন এসেছে তেমন দেখায়। শুধু নিচের শব্দ অর্ডার সরায়। **অজানা শব্দ কখনো অর্ডার সরায় না।** অর্ডার কখনো পিছনে যায় না (`delivered`-এর পর "pending" এলে বদলায় না)। `—` মানে অর্ডার একই থাকে।

**Steadfast:** `in_review`, `pending` → booked (পার্সেল ডেলিভারি পর্যন্ত booked-ই থাকে) · `delivered`, `partial_delivered` → delivered (partial চিহ্নিত) · `cancelled` → cancelled · `hold`, `*_approval_pending`, `unknown` → —

**Pathao:** `Pending`, `Pickup_Requested` → booked · `Picked`, `At_the_Sorting_HUB`, `In_Transit`, `Assigned_for_Delivery` → in_transit · `Delivered`, `Partial_Delivery` → delivered · `Return`, `Returned` → returned · `Pickup Cancelled`, `Cancelled` → cancelled · `Return_in_Progress`, `On_Hold`, `Delivery_Failed`, `Exchange`, `Paid` → —

**RedX:** `pickup-pending` → booked · `ready-for-delivery`, `delivery-in-progress` → in_transit · `delivered`, `paid` → delivered · `returned` → returned · `cancelled` → cancelled · `agent-hold`, `agent-returning`, `agent-area-change` → —

**Paperfly** (tracking-এর সারির সবচেয়ে নতুন ধাপ): কোনো ধাপ নেই → booked · `Pick`, `inTransit`, `ReceivedAtPoint`, `PickedForDelivery` → in_transit · `Delivered`, `Partial` → delivered · `Returned` → returned · `onHoldSchedule` → — · ত্রুটি-কোডসহ উত্তর → ব্যর্থ check, অবস্থা অপরিবর্তিত

**CarryBee:** `created`, `pickup_requested`, `assigned_for_pickup` → booked · `picked`, `at_sorting_hub`, `in_transit`, `at_central_warehouse`, `received_at_last_mile_hub`, `assigned_for_delivery` → in_transit · `delivered`, `partial_delivery` → delivered · `returned_to_merchant` → returned · `pickup_cancelled` → cancelled · `pickup_failed`, `delivery_on_hold`, `delivery_failed`, `returned_at_sorting`, `exchange_initiated`, `exchange_completed`, `paid` → —

এই তালিকা `couriers/conformance.test.ts`-এর সঙ্গে মেলে; কোড বদলালে test ও এই অংশ একসঙ্গে বদলান।

## ৭. কুরিয়ার API বন্ধ থাকলে হাতে করার উপায়

1. অর্ডার `confirmed`-ই থাকুক। কুরিয়ারের panel-এ নিজে পার্সেল বুক করুন।
2. অ্যাপে অর্ডারে হাতে status দিন: পার্সেল রওনা হলে **Mark as in transit**, পৌঁছালে **Mark as delivered**, ফিরলে **Mark as returned** (stock একবারই ফেরত যায়, `stock-and-credit.md`)।
3. API ফিরলে নতুন অর্ডার আবার অ্যাপ থেকে বুক করুন। হাতে বুক করা পার্সেলের অর্ডারে আবার Book চাপবেন না: দ্বিতীয় পার্সেল হবে।
4. দেখুন API সত্যিই বন্ধ কি না: `tools/courier_check.ts` (নিচে)।

## ৮. আসল account-এ পরীক্ষা: `tools/courier_check.ts`

```
COURIER_LOGIN='{"api_key":"...","secret_key":"..."}' \
  node --experimental-strip-types tools/courier_check.ts steadfast
```
ধাপ: login যাচাই ও store তালিকা (সব সময়) · `--lookup BAI-12` (শুধু Steadfast) · `--status ID` · `--book --phone ... --address ... [--store ID] [--area ID:NAME] --yes [--cancel]`। test server আছে Pathao, RedX, CarryBee-তে (`--sandbox`)। Steadfast ও Paperfly-তে test server নেই, তাই `--book` আসল পার্সেল বানায় (এজন্য `--yes` লাগে): নিজের নম্বরে বুক করে সঙ্গে সঙ্গে panel-এ cancel করুন। login কখনো ছাপা হয় না।

**প্রথমবার আসল account-এ চালালে এগুলো দেখুন:** (ক) Steadfast `--lookup` একটি বুক করা reference-এ "FOUND" ও একটি বানানো reference-এ "no such parcel" দেয় কি না (সেটাই `unknown` অবস্থা সারানোর ভিত্তি); (খ) কুরিয়ার দুইবার একই reference পেলে কী করে (দ্বিতীয়বার reject করে, নাকি দ্বিতীয় পার্সেল বানায়)। (খ)-র উত্তর জানালে বাকি কুরিয়ারেও auto-lookup বা reject-ভিত্তিক নিয়ম বসানো যাবে।

## ৯. পাঁচ কুরিয়ারের জন্য S4-এর "done" তালিকা

| শর্ত | কোথায় যাচাই |
|---|---|
| duplicate booking test | `couriers/hardening.test.ts` (timeout, 5xx, দুই চাপ, মালিকের নিশ্চিতকরণ, Steadfast lookup), `conformance.test.ts` (পাঁচটিতে প্রতিটি 5xx একবারই পাঠায়) |
| expired token test | `conformance.test.ts` (পাঁচটিতে 401), `hardening.test.ts` (Pathao renew, lease, ঘূর্ণন) |
| timeout test | `conformance.test.ts` (বুকিংয়ে ambiguous, পড়ায় নয়) |
| status mapping test | `conformance.test.ts` (উপরের সব শব্দ, অজানা শব্দ, partial) |
| sandbox/test workflow | `tools/courier_check.ts` (এখনো কোনো আসল account-এ চালানো হয়নি) |
| manual fallback | এই নথির ২ ও ৭ নম্বর অংশ |
