# Stripe checkout and subscription release gate

**Status: `BLOCKED` — do not sell or describe online payment activation as implemented.**  
**Review baseline:** `main` at `8f1ff36e7e8cab0b1a32c458ab19107b679e0b35` (27 December 2026).

## Direct code evidence

- `frontend/src/routes/billing.tsx` explicitly states checkout is not configured and this page cannot start payments or activate a plan.
- `frontend/src/routes/guida.tsx` also warns that online subscription checkout is not configured.
- The API route groups mounted in `server/app.ts` do not include a billing or Stripe webhook router.
- The root `package.json` dependency list does not include the Stripe SDK.
- `stripeSubscriptionStatus` is a persisted company field, not proof of payment. The company settings route only accepts a subscription-status update for the platform superadmin; this is not a payment provider integration.
- This is a focused source review of the listed files, not proof of live provider configuration or an exhaustive scan of every possible Stripe reference.

## Required implementation before commercial activation

- [ ] Define plans, prices, currencies, tax treatment and subscription lifecycle.
- [ ] Implement server-side checkout-session creation. Resolve tenant/user from authenticated server identity; do not trust a client-supplied tenant or price.
- [ ] Store provider secrets only in server environment. Start with test-mode credentials; never commit secrets or expose them to the browser.
- [ ] Verify webhook signatures against the raw request body; validate events and process them idempotently.
- [ ] Never activate paid access from a browser redirect or client-supplied subscription status.
- [ ] Handle duplicate/out-of-order webhook events, concurrent processing, failed payments, cancellation, refunds and retries.
- [ ] Bind provider customer/subscription identifiers to exactly one company and test cross-tenant attempts and replay.
- [ ] Enforce plan entitlements server-side on every relevant operation.

## Required evidence

- [ ] Tests for valid/invalid signatures, unsupported events and malformed payloads.
- [ ] Integration tests for idempotency, duplicate events, concurrent events and tenant ownership.
- [ ] Proof that failed, unsigned or replayed events cannot activate a plan or change entitlements.
- [ ] Test-mode checkout from the UI through webhook processing to persisted subscription state.
- [ ] Verified cancellation/failed-payment behavior and a support/reconciliation procedure.
- [ ] Explicit authorization before configuring external Stripe products, keys, webhooks, live mode or production billing.

## Relationship to the legal publication gate

This technical gate complements `docs/operations/p0-10-legal-publication-readiness.md`; it does not replace legal review, privacy/cookie validation, contractual terms, or confirmation of the provider configuration. Overall commercial readiness remains blocked until both the technical billing gate and the legal publication gate have evidence on the release candidate.

## Current release decision

Keep this gate `BLOCKED`. Do not claim that BaseGrid accepts online payments, automatically activates subscriptions, or has verified Stripe webhook processing. The current billing UI is informational. This document does not configure Stripe, modify secrets, create products/prices, register webhooks or initiate payments.
