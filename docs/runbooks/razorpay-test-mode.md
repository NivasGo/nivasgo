# Razorpay test mode on QA

QA takes real Razorpay **test-mode** payments (no real money) through the same code as production: orders, checkout,
signed webhooks, Route transfers to the owner's linked account, refunds. Keys are `rzp_test_…` only; the
`razorpay-keys` task refuses anything else. Live keys are a go-live step (go-live-config.md).

## 1. Keys and webhook secret (once)

The key id and secret are in `.local\Razorpay_keys.txt`, the webhook secret in `.local\Razorpay_webhook_secret.txt`
(both git-ignored, never printed). Into the `infra` environment as secrets, then into SSM, then removed again:

```bash
gh secret set RAZORPAY_KEY_ID --env infra        # value piped from the file, never echoed
gh secret set RAZORPAY_KEY_SECRET --env infra
gh secret set RAZORPAY_WEBHOOK_SECRET --env infra
gh workflow run infra.yml -f task=razorpay-keys  # -> /nivasgo/qa/RAZORPAY_*
gh secret delete RAZORPAY_KEY_ID --env infra     # and the other two
gh workflow run infra.yml -f task=apply-qa       # PAYMENTS_PROVIDER=razorpay
gh workflow run deploy-qa.yml                    # the box reads the new values
```

Order matters: QA refuses to start with `PAYMENTS_PROVIDER=razorpay` until all three values are in SSM.

## 2. Webhook (Razorpay Dashboard, test mode)

Account & Settings → Webhooks → Add New Webhook:

- URL `https://qa.nivasgo.com/api/webhooks/razorpay`
- Secret: the value in `.local\Razorpay_webhook_secret.txt`
- Events: `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`,
  `payment.dispute.created`, `payment.dispute.won`, `payment.dispute.lost`, `payment.dispute.closed`
  (AutoPay will add the `token.*` events when it is built)

## 3. Route (on request)

Route is switched on by Razorpay, not in the dashboard by us: until then `POST /v2/accounts` answers 403 "Access is
forbidden" (checked 2026-12-20). Ask Razorpay support to enable Route on the account (test and live). Then create the
demo owner's linked test account (Dashboard → Route → Accounts → Add account, or the API) and give its `acc_…` id to
the proof below.

## 4. The proof

```bash
gh workflow run infra.yml -f task=qa-razorpay-proof -f route_account=acc_XXXX   # route_account empty until Route is on
```

On the box (`apps/api/scripts/qa_razorpay_proof.py`): two ₹100 rent orders for a demo stay, made with the app's
`create_order`. On the runner (`scripts/qa/razorpay-test-checkout.mjs`): Razorpay's own checkout pays one through the
test bank page (Success) and fails the other (Failure). Back on the box, PASS/FAIL for: paid by a signed webhook, one
ledger row, receipt, the Route transfer, a duplicate delivery (same event id → `duplicate`), a replay under a new event
id (`ignored`), two webhooks for one payment at the same moment (both 200, `/health` answers in under 5 s, still one
ledger row), the failed payment (no ledger row), and a full refund (processed, order refunded, reversal row).

It also pays a booking amount for a fresh proof booking (demo tenant +91 90000 19997; earlier proof bookings are
cancelled first): booking confirmed and the transfer row has its hold-until date. The hold itself on Razorpay (the
Route transfer with `on_hold`) is proved only when `route_account` is given.

## Owner transfers the gateway refuses

The worker sends due owner transfers every minute. A refused send (for example `http_400` for a Route account that
isn't linked or activated) is retried after 2, 4, 8 … 128 minutes; after 8 failed calls (fee look-ups count too) the transfer is
stopped (migration 091), the worker logs `ops_event gateway_transfer_stopped` and the CloudWatch alarm
`nivasgo-<env>-gateway-transfer-stopped` emails the alerts topic. Admin finance summary shows `transfers_retrying` and
`transfers_stopped`. Fix the cause, then `POST /v1/admin/finance/transfers/retry-stopped` (permission
`finance.reconcile`, audited) gives each stopped transfer a fresh set of tries. `infra.yml` task `qa-diagnose` lists
the last 24 hours of gateway failures by call and code.
A stopped transfer is never looked up again: if its last call timed out it may have reached the gateway, so check
the dashboard for its transfer ref (`tr_…`) before resuming. Resume restarts every stopped transfer at once.
