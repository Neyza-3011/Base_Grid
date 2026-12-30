# OVH MX Plan draft sender

This GitHub Actions workflow checks the OVH MX Plan Drafts folder every Tuesday and is intended to send at **09:15 Europe/Rome**. GitHub cron is UTC, so two UTC triggers are used for daylight-saving changes; the script gates sending on the local Rome time.

## Required repository configuration

In **Settings → Secrets and variables → Actions**:

- Add secret `OVH_EMAIL_USER` with value `info@basegrid.it`.
- Add secret `OVH_EMAIL_PASSWORD` with the mailbox password (not the OVH account password unless they are the same).
- Add variable `ENABLE_EMAIL_SENDING` with value `false` initially. After the dry-run has been reviewed, set it to `true` to enable scheduled sending.

IMAP and SMTP use `ssl0.ovh.net` with implicit TLS (IMAP 993, SMTP 465). Credentials are never stored in the repository.

## Safe rollout

1. Merge this change only after reviewing the code.
2. Configure the two secrets and leave `ENABLE_EMAIL_SENDING=false`.
3. Run **Actions → Send OVH MX Plan drafts → Run workflow** with `confirm_send=false`; inspect the log count only. Message subjects, recipients and bodies are not logged.
4. To test sending, create a dedicated test draft addressed to an inbox you control, set `ENABLE_EMAIL_SENDING=true`, and manually run with `confirm_send=true`. Note: this sends every draft currently in the Drafts folder, so do not do this while real drafts are present. Prefer to test in a separate test mailbox.
5. Keep `ENABLE_EMAIL_SENDING=false` until ready to activate the weekly schedule; set it to `true` only when all drafts in the mailbox are intended to be sent by the automation.

## Important delivery semantics

- Only messages in the IMAP Drafts folder at job start are considered. Successfully processed drafts are copied to Sent and removed from Drafts, so they will not be picked up on the next run.
- The script does not log subjects, recipients, bodies or attachment contents.
- SMTP does not support a universal exactly-once guarantee. If SMTP accepts a message and the runner dies before the IMAP move completes, verify Sent before retrying to avoid a duplicate.
- GitHub scheduled workflows can start late or be dropped under load; 09:15 is the target, not a hard real-time guarantee.
