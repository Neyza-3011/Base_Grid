# P0 endpoint–role–tenant authorization matrix (initial code inventory)

**Baseline:** `main` merge commit `56821f07aaf1bf1bcea7ce5a446415a0bdc6f0a4`, 27 December 2026.  
**Status:** `IN_PROGRESS`. This is a route-group inventory based on the mounted Express routes and their current middleware/service calls. It is not a completed security certification.

## Trust boundaries

- `authenticate` loads the user and company from persisted server-side identity; the client must not choose the tenant context.
- Tenant data routes should pass `req.user.companyId` into service/adapter methods and should return not-found for cross-tenant object IDs where applicable.
- `requireRole` checks the persisted tenant role. Platform authority is separate; administrative routes use the platform CEO/superadmin guard rather than trusting a client-supplied role.
- `/health` is liveness only. `/ready` checks PostgreSQL, Redis/token storage and rate-limiter availability and fails closed.
- The middleware's trial read-only guard applies to state-changing requests; the active-trial onboarding exception is server-derived and restricted to the owner.

## Route-group matrix

| Mounted route group | Endpoint patterns observed | Role / authentication gate in code | Tenant / object-ownership boundary | Existing test evidence and remaining work |
|---|---|---|---|---|
| `/health`, `/ready` | `GET` probes | Public probes; no tenant session required | Readiness checks critical runtime dependencies, not tenant data | `server/readiness.test.ts` covers healthy and dependency-failure responses. Production runtime behavior still needs live evidence. |
| `/api/v1/auth` | register, email verification, password reset, login, session, refresh, logout, Google auth, CSRF token | Route-specific public/session/token controls; `authenticate` protects session introspection as configured | User/company identity is resolved from server-side records; registration and invitations must not accept privileged role or tenant identity from client input | `server/auth.test.ts` contains authentication, role-tampering, CEO identity and session-invalidation tests. Review each route's throttling, token lifecycle and failure paths individually. |
| `/api/v1/users` | `/me`, `/team`, `/team/:id`, invite/update/activate/deactivate | `/me` is authenticated self-service; team-management routes use role gates such as `TEAM_ADMIN_ROLES` | Self-service is bound to the authenticated user; team lookups and mutations must be scoped to `req.user.companyId` | `server/auth.test.ts` and `server/admin-rbac.test.ts` cover several privilege and mutation cases. Complete the endpoint-by-role negative matrix, including denied requests with unchanged persisted state. |
| `/api/v1/company` | `/trial`, `/settings` GET/PUT | Authenticated; setup completion is owner-only; platform CEO path is separately guarded | Company ID is taken from the authenticated user's persisted company; client-supplied `companyId` must not redirect the update | Existing auth/company-service tests cover selected fields, VAT claim conflicts and trial restrictions. Full PostgreSQL race, role and no-mutation coverage remains in progress. |
| `/api/v1/admin` | stats, audit events, tenant list/detail, tenant profile/users, lifecycle actions | Platform CEO guard; tenant-level `admin` alone is not platform authority | Explicit target `companyId` is allowed only for guarded platform administration; self-target and protected platform tenant restrictions apply to destructive lifecycle actions | `server/admin-rbac.test.ts` and lifecycle tests cover selected denial and persistence cases. Permanent erasure remains fail-closed until file/backup lifecycle is verified. |
| `/api/v1/reports` | list/create, `/:id`, `/:id/pdf`, draft update, delete | Read/create role sets include owner, admin, technical lead, dispatcher, technician, commercial and administration roles; delete is narrower (owner/admin/platform superadmin) | Reports are fetched using authenticated company ID; technician-specific intervention ownership is checked by service logic; PDF export also checks the tenant's feature flag | `server/reports-rbac.test.ts` covers cross-tenant read/PDF/delete and persisted-state assertions. PDF browser download and live persistence remain separate gates. |
| `/api/v1/customers`, `/api/v1/locations` | customer and location list/detail/create/update/archive/reactivate; compatibility location aliases | Read role set includes technicians; write role set excludes technicians | Customer/location service calls receive authenticated company ID; canonical and compatibility routes should enforce identical boundaries | `server/customers-rbac-archive.test.ts` covers customer/location cross-tenant access and no-side-effect checks. Finish exhaustive role-by-method coverage. |
| `/api/v1/assets` | list/create/detail/update/archive/reactivate | Read role set includes technicians; write role set excludes technicians | Asset service operations are scoped to authenticated company ID and validate customer/location relationships | `server/assets.test.ts` covers cross-tenant read/update/archive/reactivate and checks persisted state after rejected mutations. Verify PostgreSQL integration and malformed relationship IDs. |
| `/api/v1/interventions` | list/create/detail/update/transition/score | Read role set includes technicians; write role set excludes technicians; transition role set includes technicians but service logic further restricts transitions | Company scope is required; technicians are restricted to assigned interventions and permitted state transitions; related customer/location/asset/technician IDs must belong to the same tenant | `server/interventions.test.ts` contains cross-tenant, technician ownership and transition tests. Complete the route → service → PostgreSQL transition audit and concurrency cases. |

## Mandatory follow-up checks

1. Build the exact endpoint-by-method-by-role table from every route declaration, including aliases and middleware order; this document currently groups patterns rather than claiming that enumeration is complete.
2. For every object-ID endpoint, attempt cross-tenant read, update, archive/reactivate, transition, delete, export and related-object substitution as applicable.
3. For each denied mutation, snapshot the affected rows before the request and prove all relevant rows and audit events remain unchanged afterward.
4. Repeat high-risk ownership and state-transition tests using PostgreSQL integration tests, not only the in-memory adapter.
5. Check every route's request validation, CSRF requirements, rate limiting, error mapping and audit behavior; role membership alone does not establish authorization correctness.
6. Do not mark the P0 audit `DONE_VERIFIED` until the full matrix is executed and the evidence is tied to the exact candidate SHA.

## Scope exclusions

Supabase RLS remains excluded pending explicit authorization. Backup/restore testing remains blocked pending explicit authorization. No production service, secret, billing provider, or deployment configuration was changed for this inventory.
