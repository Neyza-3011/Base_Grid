#!/usr/bin/env python3
"""Send the current OVH MX Plan Drafts folder from GitHub Actions.

Sending is disabled unless ENABLE_EMAIL_SENDING=true is configured in the
repository Actions variables. The scheduled job only proceeds around Tuesday
09:15 Europe/Rome. SMTP cannot provide true exactly-once delivery if the
connection is lost after the server accepts a message; see README/workflow.
"""
from __future__ import annotations

import email
import imaplib
import os
import re
import smtplib
import sys
from datetime import datetime
from email import policy
from email.parser import BytesParser
from email.utils import getaddresses
from zoneinfo import ZoneInfo

ROME = ZoneInfo("Europe/Rome")
IMAP_HOST = os.getenv("OVH_IMAP_HOST", "ssl0.ovh.net")
SMTP_HOST = os.getenv("OVH_SMTP_HOST", "ssl0.ovh.net")
IMAP_PORT = int(os.getenv("OVH_IMAP_PORT", "993"))
SMTP_PORT = int(os.getenv("OVH_SMTP_PORT", "465"))


def require_env(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        raise RuntimeError(f"Required GitHub Actions secret is missing: {name}")
    return value


def decode_mailbox(value: bytes) -> str:
    value = value.strip()
    if value.startswith(b'"') and value.endswith(b'"'):
        value = value[1:-1].replace(b'\\"', b'"').replace(b"\\\\", b"\\")
    try:
        return imaplib.IMAP4._decode_utf7(value.decode("ascii"))
    except (UnicodeDecodeError, AttributeError):
        return value.decode("utf-8", errors="replace")


def find_folder(imap: imaplib.IMAP4_SSL, flag: bytes, fallbacks: tuple[str, ...]) -> str:
    status, rows = imap.list()
    if status != "OK":
        raise RuntimeError("Unable to list IMAP folders.")
    for row in rows or []:
        if not isinstance(row, bytes):
            continue
        match = re.match(rb"^\((.*?)\)\s+(?:NIL|\".*?\"|[^ ]+)\s+(.+)$", row)
        if match and flag.lower() in match.group(1).lower().split():
            return decode_mailbox(match.group(2))
    names = [decode_mailbox(row.rsplit(b" ", 1)[-1]) for row in rows or [] if isinstance(row, bytes)]
    for fallback in fallbacks:
        for name in names:
            if name.casefold() == fallback.casefold() or name.casefold().endswith("." + fallback.casefold()):
                return name
    raise RuntimeError(f"Could not identify IMAP folder {flag.decode(errors='replace')}; refusing to send.")


def get_raw_message(imap: imaplib.IMAP4_SSL, uid: bytes) -> bytes:
    status, data = imap.uid("FETCH", uid, "(BODY.PEEK[])")
    if status != "OK":
        raise RuntimeError(f"Could not fetch draft UID {uid.decode()}.")
    for item in data or []:
        if isinstance(item, tuple) and len(item) > 1 and isinstance(item[1], bytes):
            return item[1]
    raise RuntimeError(f"Draft UID {uid.decode()} returned no message bytes.")


def send_draft(raw: bytes, username: str, password: str) -> tuple[str, list[str], bytes]:
    message = BytesParser(policy=policy.SMTP).parsebytes(raw)
    sender_list = getaddresses([message.get("From", "")])
    senders = [addr for _, addr in sender_list if addr]
    if len(senders) != 1:
        raise RuntimeError("Draft must contain exactly one valid From address.")
    recipients = [
        addr for _, addr in getaddresses(
            message.get_all("To", []) + message.get_all("Cc", []) + message.get_all("Bcc", [])
        ) if addr
    ]
    recipients = list(dict.fromkeys(recipients))
    if not recipients:
        raise RuntimeError("Draft has no valid To/Cc/Bcc recipients.")

    # Bcc recipients remain in the SMTP envelope but the Bcc header must not
    # be exposed to any recipient.
    while "Bcc" in message:
        del message["Bcc"]
    outgoing = message.as_bytes(policy=policy.SMTP)

    with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=30) as smtp:
        smtp.login(username, password)
        refused = smtp.sendmail(senders[0], recipients, outgoing)
    if refused:
        raise RuntimeError(f"SMTP refused one or more recipients: {', '.join(refused.keys())}")
    return senders[0], recipients, outgoing


def main() -> int:
    now = datetime.now(ROME)
    event = os.getenv("GITHUB_EVENT_NAME", "")
    scheduled = event == "schedule"
    allow_send = os.getenv("ENABLE_EMAIL_SENDING", "").lower() == "true"
    manual_confirm = os.getenv("CONFIRM_SEND", "").lower() == "true"

    if scheduled and not (now.weekday() == 1 and now.hour == 9 and 15 <= now.minute <= 29):
        print(f"Safety time gate: local time is {now.isoformat()}; this scheduled run is not the Tuesday 09:15 Europe/Rome slot.")
        return 0
    if not scheduled and not manual_confirm:
        print("Manual run is a dry run. Set workflow input confirm_send=true to authorize sending.")
        allow_send = False
    if not allow_send:
        print("Sending is DISABLED. Configure repository Actions variable ENABLE_EMAIL_SENDING=true after testing.")
    username = require_env("OVH_EMAIL_USER")
    password = require_env("OVH_EMAIL_PASSWORD")

    imap = imaplib.IMAP4_SSL(IMAP_HOST, IMAP_PORT, timeout=30)
    try:
        imap.login(username, password)
        drafts_folder = find_folder(imap, b"\\Drafts", ("Drafts", "Bozze"))
        sent_folder = find_folder(imap, b"\\Sent", ("Sent", "Sent Items", "Posta inviata", "INBOX.Sent"))
        status, _ = imap.select(f'"{drafts_folder}"', readonly=not allow_send)
        if status != "OK":
            raise RuntimeError(f"Unable to select drafts folder: {drafts_folder}")
        status, data = imap.uid("SEARCH", None, "ALL")
        if status != "OK":
            raise RuntimeError("Unable to enumerate draft messages.")
        uids = (data[0] or b"").split()
        print(f"Found {len(uids)} draft(s) in {drafts_folder!r} at {now.isoformat()}.")
        if not allow_send:
            print("Dry run only; no messages sent or changed.")
            return 0

        sent_count = 0
        for uid in uids:
            raw = get_raw_message(imap, uid)
            parsed = BytesParser(policy=policy.default).parsebytes(raw)
            subject = str(parsed.get("Subject", "(no subject)"))
            # Do not log recipients or message bodies in GitHub logs.
            print(f"Processing draft UID {uid.decode()} (subject hidden).")
            try:
                send_draft(raw, username, password)
            except Exception:
                print(f"Send failed for draft UID {uid.decode()}; stopping to avoid cascading errors.", file=sys.stderr)
                raise

            # Move only after SMTP confirms acceptance. SMTP cannot guarantee
            # exactly-once delivery across a crash between acceptance and move.
            status, copied = imap.uid("COPY", uid, f'"{sent_folder}"')
            if status != "OK":
                raise RuntimeError(
                    f"SMTP accepted draft UID {uid.decode()}, but moving it to Sent failed. "
                    "Do not blindly rerun: verify the message in Sent first to avoid a duplicate."
                )
            status, _ = imap.uid("STORE", uid, "+FLAGS", r"(\\Deleted)")
            if status != "OK":
                raise RuntimeError(f"Sent draft UID {uid.decode()} but could not mark original for deletion.")
            imap.expunge()
            sent_count += 1
            print(f"Draft UID {uid.decode()} accepted by SMTP and moved to Sent.")
        print(f"Completed: {sent_count} draft(s) sent.")
        return 0
    finally:
        try:
            imap.logout()
        except Exception:
            pass


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(1)
