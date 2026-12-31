# Vercel Speed Insights — activation and verification

## Scope and current state

BaseGrid uses the official `@vercel/speed-insights` React integration in the frontend root route. Performance route labels are restricted to a static allow-list; dynamic and unknown paths are collapsed to `/other`. Before sending, the event URL is also reduced to the origin plus that safe route, removing query strings and fragments. Password-reset, email-verification, invitation, admin, and billing routes are dropped entirely. This prevents tokens and customer identifiers from being transmitted in the full URL.

Adding the component to source is not proof that the Vercel project is enabled or that production events are arriving. Record the deployed commit and verify the live result after the PR is merged and a controlled deployment is authorized.

## Activation checklist

1. Open the Vercel dashboard and select project `base-grid-frontend`.
2. Open **Speed Insights** and enable it for the project if it is not already enabled. Do not enable Web Analytics as a substitute; it is a separate product.
3. Merge the reviewed source PR only after the required GitHub CI checks pass.
4. Deploy the exact reviewed commit through the authorized release workflow; do not trigger a production deploy solely to validate this documentation.
5. Open `https://basegrid.it` and navigate through the landing page and a few non-sensitive application routes.
6. In browser DevTools, verify the Speed Insights script and event requests are loaded from Vercel-provided first-party paths. Do not record authentication tokens, customer IDs, or request payloads in screenshots or tickets.
7. In Vercel **Speed Insights**, select the production environment and confirm events arrive after real visits. Initial dashboards may remain empty until traffic is received.
8. Record the commit SHA, deployment URL, timestamp, observed event status, and any errors. A green build alone is not evidence that metrics are flowing.

## Acceptance criteria

- Google Tag Manager / Google Analytics scripts are absent from the shipped frontend bundle and network requests.
- The Vercel Speed Insights component is present in the production build.
- Dynamic paths are represented as `/other`; the transmitted URL is sanitized to origin + allow-listed route, without query strings or fragments.
- Password-reset, email-verification, invitation, admin, and billing events are dropped.
- Production events are visible in the Vercel dashboard after a verified deployment and real visits.
- No production deployment or paid add-on is initiated without explicit authorization.

## Rollback

If Speed Insights causes runtime errors or collects an unexpected route label, remove the component from the root route in a dedicated PR, pass CI, and use the controlled rollback/deploy process. Do not edit production source directly.

## Official reference

- [Vercel Speed Insights quickstart](https://vercel.com/docs/speed-insights/quickstart)
- [Speed Insights configuration](https://vercel.com/docs/speed-insights/package)
- [Limits and pricing](https://vercel.com/docs/speed-insights/limits-and-pricing)
