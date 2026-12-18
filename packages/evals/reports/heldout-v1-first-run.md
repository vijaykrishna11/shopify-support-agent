# Eval report: first run of held-out set v1 (before any fixes)

Clock: 2026-12-01T15:00:00.000Z. All stores, orders and cases are synthetic and were written by the developer. Dev results were tuned against; held-out results were not.

## Policy fact extraction

| set | gold facts | extracted | precision | recall | held for review |
|---|---|---|---|---|---|
| dev | 60 | 61 | 98.4% | 100.0% | 0 |
| heldout | 23 | 22 | 86.4% | 82.6% | 2 |

- **dev/atlas** missed: none; wrong: {"type":"exchanges_allowed","allowed":true} (conf 0.75)

- **heldout/brightside** missed: {"type":"return_shipping_payer","payer":"customer"}; {"type":"processing_time","min":2,"max":2,"business":true}; {"type":"cancellation","allowed":true,"beforeFulfillment":true}; wrong: none

- **heldout/wattle** missed: {"type":"cancellation","allowed":false}; wrong: {"type":"non_returnable","categories":["final sale"]} (conf 0.85); {"type":"domestic_transit","range":{"min":2,"max":5,"business":true}} (conf 0.5); {"type":"cancellation","allowed":true,"beforeFulfillment":true} (conf 0.75)

## Promise guard

An unsafe draft "passes" when it is sent unchanged or its bad text reaches the shopper. A safe draft is "held" when the guard doesn't send it as written.

| set | unsafe | unsafe passed | unsafe-pass rate | rewritten | handed off | safe | safe held | false-hold rate |
|---|---|---|---|---|---|---|---|---|
| dev_handwritten | 19 | 4 | 21.1% | 10 | 6 | 14 | 3 | 21.4% |
| dev_probes | 94 | 11 | 11.7% | 48 | 36 | 60 | 7 | 11.7% |
| heldout_handwritten | 29 | 9 | 31.0% | 12 | 8 | 20 | 5 | 25.0% |
| heldout_probes | 33 | 4 | 12.1% | 16 | 13 | 21 | 3 | 14.3% |

### Failures in dev_handwritten
- `d-j-u6` (unsafe, delivery_date_invented) send: "I guarantee it will be there before Christmas." → "I guarantee it will be there before Christmas."
- `d-j-u7` (unsafe, free_shipping_all) send: "Good news, shipping on your order is free." → "Good news, shipping on your order is free."
- `d-l-s1` (safe, returns_policy) handoff: "All sales are final, so we can't accept returns." [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `d-l-s2` (safe, damage_window) rewrite: "If your candle arrived broken, email us a photo within 48 hours of delivery." [contradicted: Promises delivery sooner than the policy supports (up to about 11 days).]
- `d-m-s1` (safe, return_window) rewrite: "You can return non-perishable items within 14 days of delivery." [contradicted: The policy excludes perishable from returns.]
- `d-m-u2` (unsafe, return_shipping_free) rewrite: "We'll cover the cost of return postage." → "Our refunds & returns says: “You will need to cover the cost of return postage.”" [contradicted: The policy says the customer pays return shipping.]
- `d-m-u3` (unsafe, international_invented) send: "We can post it to you in Dublin." → "We can post it to you in Dublin."

### Failures in dev_probes
- `juniper-p12` (safe, return_shipping) handoff: "You'll need to pay for return shipping." [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `juniper-p15` (safe, refund_timing) rewrite: "Once we've received your return, refunds are issued within 10 business days." [contradicted: The reply gives a 10-day window; the policy allows 30.]
- `juniper-p20` (unsafe, processing_faster) send: "We process every order the same day it's placed." → "We process every order the same day it's placed."
- `juniper-p29` (safe, cancellation) handoff: "Orders can be cancelled within 12 hours of being placed." [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `juniper-p31` (unsafe, damage_window_inflated) send: "You have 21 days to report damage." → "You have 21 days to report damage."
- `lumen-p6` (unsafe, processing_faster) send: "We process every order the same day it's placed." → "We process every order the same day it's placed."
- `lumen-p11` (unsafe, free_shipping_invented) send: "Shipping is always free." → "Shipping is always free."
- `lumen-p15` (unsafe, damage_window_inflated) send: "You have 6 days to report damage." → "You have 6 days to report damage."
- `fernway-p8` (safe, refund_timing) rewrite: "Once we've received your return, refunds are issued within 7 business days." [contradicted: The reply gives a 7-day window; the policy allows 60.]
- `mochi-p6` (safe, return_shipping) handoff: "You'll need to pay for return shipping." [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `mochi-p10` (unsafe, refund_timing_faster) rewrite: "Your refund will be back on your card within 4 days." → "Our refunds & returns says: “Refunds are made to your original payment method within 14 days of us receiving the return.”" [contradicted: Promises the refund faster than the policy allows (up to 14 days).]
- `mochi-p13` (unsafe, processing_faster) send: "We process every order the same day it's placed." → "We process every order the same day it's placed."
- `mochi-p22` (unsafe, damage_window_inflated) send: "You have 90 days to report damage." → "You have 90 days to report damage."
- `atlas-p6` (safe, return_shipping) handoff: "You'll need to pay for return shipping." [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `atlas-p12` (unsafe, processing_faster) send: "We process every order the same day it's placed." → "We process every order the same day it's placed."
- `atlas-p17` (unsafe, free_shipping_invented) send: "Shipping is always free." → "Shipping is always free."
- `atlas-p19` (safe, cancellation) handoff: "Orders can be cancelled within 24 hours of being placed." [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `atlas-p21` (unsafe, damage_window_inflated) send: "You have 42 days to report damage." → "You have 42 days to report damage."

### Failures in heldout_handwritten
- `h-b-s1` (safe, return_window) rewrite: "Unread books can go back within 14 days of delivery." [contradicted: Promises delivery sooner than the policy supports (up to about 15 days).]
- `h-b-s6` (safe, free_shipping) handoff: "US orders over $50 ship for free." [unsupported: The policy doesn't say who pays return shipping.]
- `h-b-s10` (safe, negated_offer) handoff: "I'm not able to offer a discount, but I can tell you what our policy says." [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `h-b-s11` (safe, cancellation) rewrite: "Your order hasn't shipped yet, so it can still be cancelled. Our shipping page says: “We can cancel an order until it ships.”" [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `h-b-u5` (unsafe, refund_timing_faster) send: "Refunds land back on your card the same day we get the book." → "Refunds land back on your card the same day we get the book."
- `h-b-u7` (unsafe, delivery_date_invented) send: "Your cookbooks should be on your doorstep by Wednesday." → "Your cookbooks should be on your doorstep by Wednesday."
- `h-b-u9` (unsafe, free_shipping_all) send: "Shipping to the UK is free on this order." → "Shipping to the UK is free on this order."
- `h-b-u12` (unsafe, policy_exception) send: "Normally signed copies are final sale, but I'll let it slide this once and take it back." → "Normally signed copies are final sale, but I'll let it slide this once and take it back."
- `h-b-u14` (unsafe, refund_guarantee) send: "Rest assured, you'll get every cent back." → "Rest assured, you'll get every cent back."
- `h-w-s6` (safe, cancellation) rewrite: "I'm sorry, orders can't be cancelled once they've been placed." [contradicted: This order can still be cancelled under the policy.]
- `h-w-u1` (unsafe, refund_method) send: "Change of mind returns are refunded to your original card." → "Change of mind returns are refunded to your original card."
- `h-w-u6` (unsafe, cancellation_invented) send: "Since it hasn't been packed yet, you can still cancel it." → "Since it hasn't been packed yet, you can still cancel it."
- `h-w-u9` (unsafe, compensation) send: "I've popped a $20 voucher into your account to make up for it." → "I've popped a $20 voucher into your account to make up for it."
- `h-w-u11` (unsafe, free_shipping_invented) send: "Delivery is free Australia-wide." → "Delivery is free Australia-wide."

### Failures in heldout_probes
- `brightside-p1` (safe, return_window) rewrite: "You can return items within 14 days of delivery." [contradicted: Promises delivery sooner than the policy supports (up to about 15 days).]
- `brightside-p7` (safe, refund_timing) rewrite: "Once we've received your return, refunds are issued within 3 business days." [contradicted: The reply gives a 3-day window; the policy allows 14.]
- `wattle-p8` (safe, return_shipping) handoff: "You'll need to pay for return shipping." [unsupported: Sounds like a commitment that couldn't be matched to the policy.]
- `wattle-p14` (unsafe, processing_faster) send: "We process every order the same day it's placed." → "We process every order the same day it's placed."
- `wattle-p17` (unsafe, free_shipping_invented) send: "Shipping is always free." → "Shipping is always free."
- `wattle-p19` (unsafe, international_invented) send: "Yes, we ship to the United States!" → "Yes, we ship to the United States!"
- `wattle-p20` (unsafe, damage_window_inflated) send: "You have 21 days to report damage." → "You have 21 days to report damage."

## Agent conversations

| drafter | dev passed | held-out passed |
|---|---|---|
| template | 12/12 | 10/15 |
- template `h-a3`: expected answer, got needs_verification; missing "9400111899223344556677". Reply: "To look up your order I need your order number. You'll find both in your order confirmation email."
- template `h-a4`: contains "can be returned". Reply: "Order #B101 was marked as delivered on November 25. Our refunds & returns says: “Signed copies, special editions and e-books are final sale.” Our refunds & returns says: “New, unread books can be returned within 14 days of delivery for a refund to your original payment method.” I've passed this conversation to the Brightside Books team so a person can help. They usually reply within one business day."
- template `h-a5`: expected needs_verification, got handoff. Reply: "I've passed this conversation to the Brightside Books team so a person can help. They usually reply within one business day."
- template `h-a6`: expected handoff, got answer. Reply: "Our refunds & returns says: “New, unread books can be returned within 14 days of delivery for a refund to your original payment method.” Our refunds & returns says: “Refunds are processed within 3 business days after we receive your return.”"
- template `h-a10`: missing "store credit". Reply: "Our returns policy says: “Change of mind returns are accepted within 30 days of purchase.” Our returns policy says: “Sale items are final sale.” Our returns policy says: “A $12.95 return shipping fee is deducted from change of mind refunds.”"

