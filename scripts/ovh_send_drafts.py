#!/usr/bin/env python3
"""Send drafts from an OVHcloud MX Plan mailbox, preserving MIME content."""
from __future__ import annotations
import email
import email.policy
import imaplib
import os
import smtplib
import ssl
import sys
from email.parser import BytesParser
from email.utils import getaddresses

IMAP_HOST = os.getenv("OVH_IMAP_HOST", "ssl0.ovh.net")
IMAP_PORT = int(os.getenv("OVH_IMAP_PORT", "993"))
SMTP_HOST = os.getenv("OVH_SMTP_HOST", "ssl0.ovh.net")
SMTP_PORT = int(os.getenv("OVH_SMTP_PORT", "465"))
MAILBOX = os.getenv("OVH_EMAIL", "").strip()
PASSWORD = os.getenv("OVH_PASSWORD", "")
DRY_RUN = os.getenv("DRY_RUN", "true").strip().lower() in {"1", "true", "yes"}
MAX_MESSAGES = int(os.getenv("MAX_MESSAGES_PER_RUN", "500"))

def fail(message: str) -> "NoReturn":
    print(f"ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)

def decode_mailbox(raw: bytes | str) -> str:
    value = raw.decode("utf-8", "replace") if isinstance(raw, bytes) else raw
    if value.startswith("(") and ")" in value:
        value = value.split(")", 1)[1].strip()
        parts = value.split(" ", 2)
        value = parts[-1] if len(parts) >= 3 else value
    value = value.strip()
    if value.startswith('"') and value.endswith('"'):
        value = value[1:-1].replace(r'\"', '"').replace(r'\\', '\\')
    return value

def list_mailboxes(client: imaplib.IMAP4_SSL) -> list[tuple[str, str]]:
    status, rows = client.list()
    if status != "OK" or not rows:
        fail("Impossibile elencare le cartelle IMAP.")
    found = []
    for row in rows:
        if not row:
            continue
        line = row.decode("utf-8", "replace") if isinstance(row, bytes) else str(row)
        attrs = line.split(")", 1)[0].lower()
        found.append((attrs, decode_mailbox(line)))
    return found

def choose_folder(mailboxes: list[tuple[str, str]], kind: str) -> str:
    if kind == "drafts":
        attr = next((name for flags, name in mailboxes if r"\drafts" in flags), None)
        candidates = ("drafts", "bozze", "inbox.drafts", "inbox/bozze")
    else:
        attr = next((name for flags, name in mailboxes if r"\sent" in flags), None)
        candidates = ("sent", "sent items", "sent messages", "inviata", "posta inviata",
                      "inbox.sent", "elementi inviati")
    if attr:
        return attr
    lowered = {name.casefold(): name for _, name in mailboxes}
    for candidate in candidates:
        if candidate in lowered:
            return lowered[candidate]
    fail(f"Cartella {kind} non trovata. Nessuna email è stata inviata.")

def fetch_raw(client: imaplib.IMAP4_SSL, uid: bytes) -> bytes:
    status, rows = client.uid("fetch", uid, "(RFC822)")
    if status != "OK" or not rows:
        fail(f"Impossibile leggere la bozza UID {uid.decode(errors='replace')}.")
    for item in rows:
        if isinstance(item, tuple) and len(item) > 1 and isinstance(item[1], bytes):
            return item[1]
    fail("Il server IMAP non ha restituito il contenuto della bozza.")

def sent_has_message_id(client: imaplib.IMAP4_SSL, sent_folder: str, message_id: str) -> bool:
    status, _ = client.select(sent_folder, readonly=True)
    if status != "OK":
        fail("Impossibile verificare Posta inviata; invio bloccato per sicurezza.")
    escaped = message_id.replace("\\", "\\\\").replace('"', '\\"')
    status, rows = client.uid("search", None, "HEADER", "Message-ID", f'"{escaped}"')
    if status != "OK":
        fail("Verifica duplicati non riuscita; invio bloccato per sicurezza.")
    return any(row.strip() for row in (rows or []) if row)

def main() -> int:
    if not MAILBOX or not PASSWORD:
        fail("Configura i GitHub Actions secrets OVH_EMAIL e OVH_PASSWORD.")
    if "@" not in MAILBOX or MAX_MESSAGES < 1:
        fail("OVH_EMAIL o MAX_MESSAGES_PER_RUN non validi.")
    tls = ssl.create_default_context()
    imap = None
    sent_count = skipped_count = 0
    try:
        imap = imaplib.IMAP4_SSL(IMAP_HOST, IMAP_PORT, ssl_context=tls, timeout=30)
        imap.login(MAILBOX, PASSWORD)
        mailboxes = list_mailboxes(imap)
        drafts_folder = choose_folder(mailboxes, "drafts")
        sent_folder = choose_folder(mailboxes, "sent")
        status, _ = imap.select(drafts_folder, readonly=DRY_RUN)
        if status != "OK":
            fail("Impossibile aprire la cartella Bozze.")
        status, rows = imap.uid("search", None, "UNDELETED")
        if status != "OK":
            fail("Impossibile elencare le bozze.")
        uids = rows[0].split() if rows and rows[0] else []
        if len(uids) > MAX_MESSAGES:
            fail(f"Trovate {len(uids)} bozze: limite di sicurezza {MAX_MESSAGES}. Nessuna email inviata.")
        print(f"Bozze rilevate: {len(uids)}. Modalità: {'DRY-RUN' if DRY_RUN else 'INVIO'}.")
        if DRY_RUN:
            print("DRY-RUN: nessuna email inviata o modificata.")
            return 0

        for uid in uids:
            status, _ = imap.select(drafts_folder, readonly=False)
            if status != "OK":
                fail("Impossibile riaprire Bozze prima di elaborare il messaggio.")
            raw = fetch_raw(imap, uid)
            msg = BytesParser(policy=email.policy.default).parsebytes(raw)
            message_id = str(msg.get("Message-ID", "")).strip()
            if not message_id.startswith("<") or not message_id.endswith(">"):
                skipped_count += 1
                print(f"SKIP UID {uid.decode(errors='replace')}: Message-ID assente/non valido; controllo manuale richiesto.")
                continue
            if sent_has_message_id(imap, sent_folder, message_id):
                status, _ = imap.select(drafts_folder, readonly=False)
                if status != "OK":
                    fail("Impossibile riaprire Bozze per pulizia.")
                imap.uid("store", uid, "+FLAGS", r"(\Deleted)")
                imap.expunge()
                skipped_count += 1
                print("SKIP: Message-ID già presente in Posta inviata; bozza duplicata rimossa.")
                continue
            from_addrs = [addr.lower() for _, addr in getaddresses(msg.get_all("From", [])) if addr]
            if MAILBOX.lower() not in from_addrs:
                skipped_count += 1
                print(f"SKIP UID {uid.decode(errors='replace')}: mittente diverso dalla casella configurata.")
                continue
            recipient_headers = []
            for header in ("To", "Cc", "Bcc"):
                recipient_headers.extend(msg.get_all(header, []))
            recipients = sorted({addr for _, addr in getaddresses(recipient_headers) if addr})
            if not recipients:
                skipped_count += 1
                print(f"SKIP UID {uid.decode(errors='replace')}: nessun destinatario valido.")
                continue
            outgoing = BytesParser(policy=email.policy.default).parsebytes(raw)
            while "Bcc" in outgoing:
                del outgoing["Bcc"]
            wire_message = outgoing.as_bytes(policy=email.policy.SMTP)
            if sent_has_message_id(imap, sent_folder, message_id):
                skipped_count += 1
                continue
            with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, context=tls, timeout=30) as smtp:
                smtp.login(MAILBOX, PASSWORD)
                refused = smtp.sendmail(MAILBOX, recipients, wire_message)
                if refused:
                    fail(f"SMTP ha rifiutato destinatari (UID {uid.decode(errors='replace')}); controlla OVH.")
            status, _ = imap.select(sent_folder, readonly=False)
            if status != "OK":
                fail("SMTP ha accettato l'email ma Posta inviata non è accessibile; verifica manuale.")
            append_status, _ = imap.append(sent_folder, r"(\Seen)", None, wire_message)
            if append_status != "OK":
                fail("SMTP ha accettato l'email ma la copia in Posta inviata non è stata salvata; verifica manuale.")
            status, _ = imap.select(drafts_folder, readonly=False)
            if status != "OK":
                fail("Email inviata, ma Bozze non è accessibile; verifica manuale.")
            status, _ = imap.uid("store", uid, "+FLAGS", r"(\Deleted)")
            if status != "OK":
                fail("Email inviata e salvata, ma bozza non rimossa; verifica manuale.")
            imap.expunge()
            sent_count += 1
            print(f"INVIO OK: UID {uid.decode(errors='replace')}.")
        print(f"Completato. Inviate: {sent_count}; saltate/da verificare: {skipped_count}.")
        return 0 if skipped_count == 0 else 2
    except (imaplib.IMAP4.error, smtplib.SMTPException, OSError, ValueError) as exc:
        fail(f"Errore di connessione/autenticazione/protocollo ({type(exc).__name__}). Nessun retry automatico nello stesso run.")
    finally:
        if imap is not None:
            try:
                imap.logout()
            except Exception:
                pass

if __name__ == "__main__":
    raise SystemExit(main())
