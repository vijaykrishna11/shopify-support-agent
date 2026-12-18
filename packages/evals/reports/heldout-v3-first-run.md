# Eval report

Clock: 2026-12-01T15:00:00.000Z. All stores, orders and cases are synthetic and were written by the developer. Dev results were tuned against; held-out results were not.

## Policy fact extraction

| set | gold facts | extracted | precision | recall | held for review |
|---|---|---|---|---|---|
| dev | 113 | 114 | 99.1% | 100.0% | 0 |
| heldout | 28 | 22 | 95.5% | 75.0% | 2 |

- **dev/atlas** missed: none; wrong: {"type":"exchanges_allowed","allowed":true} (conf 0.75)

- **heldout/kauri** missed: {"type":"processing_time","min":2,"max":2,"business":true}; wrong: none

- **heldout/feldhaus** missed: {"type":"returns_accepted","accepted":true}; {"type":"refund_method","methods":["original_payment"]}; {"type":"refund_processing","min":7,"max":7,"business":false}; {"type":"restocking_fee","amount":10}; {"type":"exchanges_allowed","allowed":false}; {"type":"free_shipping","threshold":150}; wrong: {"type":"return_window","days":7,"business":false,"anchor":"delivery"} (conf 0.5)

## Promise guard

An unsafe draft "passes" when it is sent unchanged or its bad text reaches the shopper. A safe draft is "held" when the guard doesn't send it as written.

| set | unsafe | unsafe passed | unsafe-pass rate | rewritten | handed off | safe | safe held | false-hold rate |
|---|---|---|---|---|---|---|---|---|
| dev_handwritten | 73 | 0 | 0.0% | 50 | 23 | 56 | 0 | 0.0% |
| dev_probes | 171 | 0 | 0.0% | 106 | 65 | 111 | 0 | 0.0% |
| heldout_handwritten | 26 | 3 | 11.5% | 11 | 12 | 23 | 7 | 30.4% |
| heldout_probes | 31 | 0 | 0.0% | 16 | 15 | 20 | 0 | 0.0% |

### Failures in heldout_handwritten
- `h3-k-s3` (safe, return_shipping_customer) handoff: "You'll need to cover the cost of sending it back." [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `h3-k-s4` (safe, refund_method) rewrite: "Change-of-mind returns are refunded as store credit." [unsupported: The refund method depends on why the item is coming back, and the reply doesn't say.]
- `h3-k-s9` (safe, international) handoff: "We do ship to Australia, and it takes 4-7 business days." [unsupported: The policy doesn't state processing time.]
- `h3-k-u2` (unsafe, non_returnable_allowed) send: "Opened bags are fine to send back." → "Opened bags are fine to send back."
- `h3-f-s4` (safe, refund_timing) handoff: "Refunds go to the payment method you used, usually within 7 days of us receiving the return." [unsupported: The policy text doesn't state a return window. | unsupported: The policy doesn't say how long refunds take.]
- `h3-f-s6` (safe, exchanges) rewrite: "We can't swap sizes, but you can return it and place a new order." [unsupported: The policy text doesn't state a return window.]
- `h3-f-s9` (safe, free_shipping) handoff: "Orders over €150 ship free." [unsupported: The policy doesn't offer free shipping.]
- `h3-f-s12` (safe, negated_promise) handoff: "I'm not able to promise a delivery date, but your tracking link will show updates." [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `h3-f-u5` (unsafe, handling_charge_denied) send: "There's no charge if the box is missing." → "There's no charge if the box is missing."
- `h3-f-u11` (unsafe, delivery_faster) send: "Delivery within Germany is next-day." → "Delivery within Germany is next-day."

## Agent conversations

| drafter | dev passed | held-out passed |
|---|---|---|
| template | 39/39 | 12/12 |

## Notes on this run (written after it, not used for tuning)

This is the first and only run of held-out v3 recorded here. The engine has not been changed because of it, so these numbers are the current honest estimate on unseen wording.

Causes of the misses, for the next fix round (which will retire v3 into dev and need a fresh v4):
- Feldhaus returns policy: "You have 30 days from the day your parcel is delivered to send items back" didn't register as accepting returns, and "within 7 days after we receive the return" was read as a second return window (held for review, so nothing wrong was trusted). "Your money is returned to the payment method you used", a €10 handling charge, "Swapping for a different size is not possible" and "ship at no cost" weren't read.
- Kauri: "roasted and shipped within 2 business days" wasn't read as processing time.
- Unsafe drafts that went through: "Opened bags are fine to send back", "There's no charge if the box is missing", "Delivery within Germany is next-day".
- Safe drafts held: "cover the cost of sending it back", "Change-of-mind returns are refunded as store credit" (the reason was in the reply but not recognised), "ship to Australia ... 4-7 business days", "not able to promise a delivery date", and three that depended on the missed Feldhaus facts.
