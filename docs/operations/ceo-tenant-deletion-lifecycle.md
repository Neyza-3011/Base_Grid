# CEO tenant deletion lifecycle — implementation contract

## Status

Status: `BLOCKED` for permanent erasure; reversible scheduling and restore behavior require their own verification.

The proposed branch `feat/ceo-tenant-deletion-lifecycle` implements scheduled deletion with a 30-day recovery window, restore, an impact preview, and a CEO-confirmed database erasure endpoint. These capabilities are **not available in production** unless the PR is reviewed, merged by the repository owner, deployed through the authorized process, and verified live.

Permanent erasure is currently **server-side blocked** with HTTP 409. Do not re-enable it until the complete external-file/object-storage inventory, provider backup retention period, and restore/expiry behavior have been verified and documented. Hiding the UI control is not sufficient. The current route deliberately performs no purge mutation. Tenant-user audit events are removed where required by the audit actor foreign key. The UI and API explicitly warn that backup copies may remain until provider retention expires; the actual provider retention period and live backup/restore behavior remain `UNVERIFIED`. This operation must not be described as immediate erasure of every backup copy.

Erasure is manual: after the 30-day deadline, a CEO must separately type the exact company ID and confirm the irreversible operation. There is no background purge worker in this change; until the CEO completes the purge, the tenant remains blocked and its database records remain pending erasure.

## User-facing operations

Keep these actions separate in the CEO control panel:

1. **Suspend / reactivate** — reversible access control. This must not delete business records.
2. **Schedule deletion** — immediately blocks tenant access, records the requesting CEO and timestamp, and starts a 30-day recovery window.
3. **Restore** — available only during the recovery window; restores the tenant's previous active/suspended state and invalidates stale sessions.
4. **Permanently erase** — separate, irreversible operation after the recovery window, with a second explicit confirmation. It must not be a disguised variant of suspend.

The default should be the 30-day recovery window. A permanent erase must never be the default button or the first destructive action.

## Required confirmation UX

Before scheduling deletion, show the exact company name and immutable company ID, user count, and counts of customers, locations, assets, interventions, reports and related records where those counts can be computed reliably.

Before permanent erasure:
- require the CEO to type the exact company ID;
- show the irreversible consequences and known retention limitations;
- prevent duplicate submissions and report the operation's final state;
- reject stale confirmation tokens and concurrent lifecycle changes;
- never accept the company ID or CEO identity from client-side state as authorization evidence.

A confirmation dialog alone is not authorization. The server must re-check CEO authority, tenant state, retention deadline, target identity, and preconditions in the same transactional operation where possible.

## Persistence and state model

The implementation should define explicit persisted states and timestamps (for example deletionScheduledAt, purgeAfter, deletedAt, and prior active state) through a forward-only migration. Use the actual project naming conventions and migration runner after inspecting them.

Scheduling deletion must be idempotent and transactionally coupled with the audit event. Restoring must be allowed only before the deadline and must not silently restore a tenant whose prior state was suspended. A purge worker must be idempotent, bounded, observable, and safe to retry after partial failure. A failed purge must remain visible as failed/pending; it must not be reported as complete.

## Data integrity and erasure inventory

Before implementing purge, map every company-owned relation and storage location from the real schema and code. Include at least users, customers, locations, assets, interventions, reports, materials, signatures, generated PDFs, uploaded files, auth tokens, invitations, audit events, and any external object storage if present.

- Respect foreign keys and delete in a deliberate dependency order inside a transaction where the database supports it.
- Do not use blanket cascading deletes or disable constraints to make the operation pass.
- Do not delete the CEO/platform identity or platform-wide audit history as part of tenant purge.
- Keep a minimal non-sensitive tombstone/audit record if required for operational accountability, without retaining business payloads unnecessarily.
- Distinguish database rows from external files, logs, and backups. If backup expiration is not implemented or cannot be verified, do not claim that every copy is immediately erased.
- Document the actual backup retention period and the point at which backup copies expire; avoid putting personal or business data into audit metadata.

## Authorization and concurrency

- Every endpoint is CEO-only on the server and rejects ordinary tenant roles with no mutation.
- Company ID, actor ID and lifecycle state are derived/verified server-side.
- Reject cross-tenant IDs, the platform CEO identity, invalid transitions, duplicate requests and stale state.
- Serialize competing schedule/restore/purge actions with row locking or an equivalent concurrency-safe mechanism.
- Revoke active sessions when scheduling deletion and before changing access state; fail closed if the token store is unavailable.
- Use CSRF protection for browser mutations, bounded request bodies, structured errors, and audit events for schedule, restore, purge start, purge completion and purge failure.

## Required tests before enabling the feature

1. CEO can schedule deletion and access is blocked immediately.
2. Non-CEO and unauthenticated requests are denied without mutation.
3. Cross-tenant IDs and platform CEO identity are rejected.
4. Schedule and restore are idempotent and audited transactionally.
5. Restore succeeds before the deadline and fails after it.
6. Permanent purge is rejected before the deadline and without the typed confirmation.
7. Invalid/stale confirmation, duplicate requests and concurrent restore/purge do not bypass the state machine.
8. PostgreSQL integration tests verify rollback, referential integrity and the final row counts.
9. External file deletion failures are surfaced and retried safely.
10. Audit records contain no secrets, signatures, PDF payloads or unnecessary personal data.
11. The UI never reports success until the server confirms the persisted result.
12. Backup retention and recovery behavior are verified independently from database deletion.

## Release gate

Permanent erasure must remain blocked both in the UI and on the server until schema coverage, PostgreSQL integration tests, the external-file/object-storage inventory, authorization tests, audit atomicity, retry/recovery behavior, and provider backup-retention/restore limitations have been reviewed. The current server route returns HTTP 409 before any deletion or session mutation. Re-enabling requires a separate reviewed PR backed by evidence for each prerequisite. A green CI alone is not evidence that production data has been erased or that a restore works.
