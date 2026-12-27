# BaseGrid file support and recovery inventory

**Review baseline:** `main` at merge commit `56821f07aaf1bf1bcea7ce5a446415a0bdc6f0a4` (27 December 2026).  
**Status:** `IN_PROGRESS`. This is a code-derived inventory, not a production storage or recovery certification.

## File-like payloads currently evidenced in code

| Use case | Accepted representation and limits | Persistence / use | Access-control evidence | Remaining verification |
|---|---|---|---|---|
| User avatar | Base64 Data URL; PNG or JPEG only; decoded payload max 256 KiB; dimensions validated and capped at 2048 × 2048 px. | Stored as the user's `avatarDataUrl` field through the database adapter. | Updated through the authenticated `/api/v1/users/me` profile route; validation is server-side. | Verify read/update behavior for every role and tenant against the live PostgreSQL adapter. |
| Company logo | Base64 Data URL; PNG or JPEG only; decoded payload max 256 KiB; dimensions validated and capped at 2048 × 2048 px. | Stored as `companies.logoDataUrl`; consumed when generating company-branded report PDFs. | Company settings are resolved using the authenticated user's persisted company ID; service-side image validation is present. | Verify tenant isolation and data recovery using the deployed database. |
| Customer signature in a report | `signature_base64` is validated by the report service (documented limit: 500 KB) and accepts PNG/JPEG-family image Data URLs; PDF generation validates the image bytes again. | Stored in the report's `signatureBase64` field and embedded into a generated report PDF. | Report APIs require authentication and role checks; report lookup and PDF generation are scoped to the authenticated company. The normal report response omits the signature payload. | Verify every read/export path and persisted-state behavior with PostgreSQL; this is an image signature, not evidence of a qualified electronic signature. |
| Report PDF | Generated on request by `GET /api/v1/reports/:id/pdf` from persisted report/company data and returned as `application/pdf`. | The route generates and sends the PDF; this inventory found no evidence that the generated PDF is saved as a separate durable file object. | Authenticated read-role gate, company-scoped report lookup, and per-company PDF-export feature gate. | Verify PDF validity, authorization, error handling and browser download end-to-end. |
| Asset photos / generic attachments | No asset photo field, generic document-upload endpoint, or external object-storage adapter was identified in the reviewed route/type surface. | Not evidenced as a supported workflow in this baseline. | Not applicable until a real attachment workflow is implemented and reviewed. | Keep photos, arbitrary attachments, QR-linked documents, and document management out of the commercial claims until the code and E2E tests prove them. |

## Storage and recovery boundaries

- The image payloads above are application data fields, not proof of an independent file-storage service.
- A generated PDF response is not, by itself, a retained document or a recoverable file object.
- The reviewed code does not establish a tested production backup/restore procedure, a recovery point objective (RPO), a recovery time objective (RTO), or external-file retention behavior.
- Workstream W13 (backup, restore and disaster recovery) remains `BLOCKED` until the user explicitly authorizes recovery testing. Do not run restore or destructive cleanup against production.
- The presence of PostgreSQL columns and passing CI does not prove a live backup can be restored or that all copies of customer signatures and images are recovered/deleted as intended.

## Source files reviewed

- `server/routes/users.ts` — avatar validation and profile update.
- `server/services/company.service.ts` — company-logo validation and company settings.
- `server/services/reports.service.ts` and `server/validation.ts` — report signature validation.
- `server/routes/reports.ts` and `server/services/report-pdf.ts` — tenant-scoped PDF generation.
- `server/types.ts`, `server/db.ts`, `server/db-postgres.ts` and `server/migrations/019_company_trial_persistence.sql` — persisted fields and trial identity constraints.
- `server/app.ts` — currently mounted API route groups and payload-size limit.

## Release gate

Do not market BaseGrid as providing generic document management, durable PDF archiving, qualified electronic signatures, external file storage, or verified disaster recovery until each capability has implementation evidence, authorization tests, persistence/recovery tests, and an end-to-end result on the release candidate.
