# Manual deployment policy

BaseGrid intentionally keeps automatic deployments disabled while the commercial release is being validated. A Git push or pull-request merge is not authorization to change production.

## Current repository configuration

- Vercel frontend project root: `frontend/`.
- `frontend/vercel.json` sets `git.deploymentEnabled: false`, disabling automatic Git deployments for all branches.
- `render.yaml` sets `autoDeploy: false`.
- The live Render service `Base_Grid` has been read back with `autoDeploy: no` and `autoDeployTrigger: off`.
- The same live service currently reports `pullRequestPreviewsEnabled: yes`. This is separate from production auto-deploy and means PR preview deployments can still be created automatically. The Render connector available here cannot edit this service setting, so it remains an outstanding dashboard action: open the service's **Previews** tab and change **Pull Request Previews** from Automatic to Manual. In Manual mode, previews should be created only on explicit request (for example with the documented `[render preview]` title marker).

The Vercel project dashboard should also be checked under Project Settings → Git to confirm the UI toggle agrees with the repository configuration. The Vercel project API response available to the operator does not expose that Git toggle, so this document does not claim that the dashboard value was independently read back.

## Release procedure

1. Merge only an authorized pull request after all required CI checks pass.
2. Review the exact main commit, migration changes, environment-variable requirements, and release notes.
3. Obtain explicit production-deploy authorization.
4. Trigger a manual deployment from the relevant provider dashboard or an approved operator workflow.
5. Wait for the deployment to finish; check the deployed commit SHA and build logs.
6. Verify `/health`, `/ready`, critical user workflows, and application logs.
7. Record the result and retain a rollback target. A successful build alone does not establish application health.

## Speed Insights

The frontend source includes the Vercel Speed Insights component and route labels are constrained to a safe allowlist. Enabling Speed Insights in the Vercel project dashboard is a separate control from deploying the code. Do not claim production metrics are available until the feature is enabled, a deployment is explicitly authorized, and real events appear in the dashboard.

## Guardrails

- Do not set Vercel Git deployment enablement or Render `autoDeploy` to true without explicit authorization.
- Do not use a deploy hook or deployment API to bypass this policy.
- Never store deploy hooks or provider credentials in repository files or chat.
