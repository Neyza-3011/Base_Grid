# Stripe checkout and subscription release gate

**Status: `BLOCKED` — do not claim online payment activation is implemented.**  
**Review baseline:** `main` after corrective PR #425, 27 December 2026.

## Direct code evidence

- `frontend/src/routes/billing.tsx` explicitly states checkout is not configured and this page cannot start payments or activate a plan.
- `frontend/src/routes/guida.tsx` likewise warns that online subscription checkout is not configured.
- The mounted API route groups in `server/app.ts` include auth, users, company, admin, reports, customers/locations, assets and interventions; no billing or Stripe webhook router is mounted there.
- The root `package.json` dependency list does not include the Stripe SDK.
- `stripeSubscriptionStatus` is a persisted company field, not evidence of a verified payment or subscription. The company settings route does not provide a payment-provider integration that can authoritatively activate a paid plan.
- This is a focused source review, not proof of live provider configuration or a guarantee that every possible Stripe reference has been found.

## Required implementation before commercial payment activation

### Checkout and subscription lifecycle

- [ ] Define supported plans, prices, currencies, tax treatment and subscription lifecycle before connecting a live provider.
- [ ] Implement server-side checkout-session creation. Tenant and user must come from authenticated server-side identity; the client must not choose an arbitrary tenant or price identifier.
- [ ] Keep provider secret keys exclusively in the server environment and use test-mode credentials first. Never commit secrets or return them to the browser.
- [ ] Verify webhook signatures against the raw request body; validate events strictly and process them idempotently.
- [ ] Make subscription state server-authoritative. A browser redirect or client-supplied status must never activate paid access.
- [ ] Handle duplicate/out-of-order events, failed payments, cancellation, refunds, retries and subscription changes without granting unintended access.
- [ ] Bind provider customer/subscription identifiers to exactly one company and test cross-tenant attempts, replay and duplicate events.
- [ ] Enforce plan entitlements server-side on every relevant operation; the billing screen alone is not an authorization boundary.

### Tests and release evidence

- [ ] Unit tests for valid/invalid signatures, unsupported events and malformed payloads.
- [ ] Integration tests for idempotency, duplicate events, concurrent event processing and tenant ownership.
- [ ] Tests proving failed, unsigned or replayed events cannot activate a plan or change tenant entitlements.
- [ ] Test-mode checkout from UI through webhook processing to persisted subscription state.
- [ ] Verify cancellation and failed-payment behavior, then confirm the account returns to the intended restricted state.
- [ ] Document reconciliation, support, refund/cancellation handling and incident response.
- [ ] Obtain explicit authorization before configuring external Stripe products, keys, webhooks, live mode or production billing.

## Current release decision

Do not claim BaseGrid accepts online payments, automatically activates subscriptions, or has verified Stripe webhook processing. Keep the commercial checkout gate `BLOCKED` until implementation, tests, provider configuration and test-mode end-to-end evidence are reviewed on the release candidate.

This document does not configure Stripe, modify secrets, create products/prices, register webhooks or initiate payments.
