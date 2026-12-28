# Claude inbox (design, 1 Dec 2026)

Esme: "I DONT WANT TO DO ANY COPY PASTING I WANT TO HAVE YOU AUTOMATICALLY DO THINGS". Claude
(scripts on her Mac) drops new **Freeform work** entries `{date, title, text}`; her devices file
them. Claude never has, and never asks for, her passphrase or the journal key.

## Storage
- **Inbox key pair** (ECDH P-256: WebCrypto everywhere, incl. Safari/WKWebView; X25519 is not).
  Made automatically by the first updated device with the journal unlocked, after its first full
  pull. The private key (JWK) lives ONLY in a sealed journal row `inbox-key:<kid>` (new kind,
  sealed with the journal key like every row, syncs to every device, in backups as sealed bytes).
  `kid` = first 16 hex of SHA-256(raw public key).
- **Public key**: D1 table `inbox_keys(kid, pub, created_at)`. A device registers a key (sync
  token, `POST /v1/inbox/keys`) only once that key's sealed row has been accepted by the server, so
  every published key can be opened by every device. Two devices creating at once: both keys are
  registered, both private rows sync everywhere, so either works; Claude uses the newest.
- **Drops**: D1 table `inbox_drops(id, kid, body, state, reason, sent_at, done_at)`; `body` is
  ciphertext only. Not in the synced `rows` table, so older builds never see them.

## Crypto (format v1)
Per drop: fresh ephemeral P-256 key; `ECDH(eph, inboxPub)` → HKDF-SHA256 (salt = epk ‖ inboxPub,
info `esmeworld-inbox-v1`) → AES-GCM-256, random 96-bit IV, additional data
`esmeworld-inbox|v1|<dropId>|<kid>`. Plaintext `{v:1, date, title, text, sentAt}`. A moved,
edited or re-labelled blob fails to open.

## Credential
Worker secret `INBOX_TOKEN_HASH` (SHA-256 of a random 256-bit token, same check and failure rate
limiting as the sync token). The inbox token is accepted ONLY by `GET /v1/inbox/key`,
`POST /v1/inbox/drop` and `GET /v1/inbox/status` (ids, states, reason codes: never content); the
sync token is refused there and the inbox token everywhere else. Chosen over "Claude writes D1
with wrangler" because wrangler's Cloudflare login can read and rewrite everything.
Limits: body ≤ 256 KiB; ≤ 100 drops not yet filed; one drop per request; filed drops lose their
ciphertext, their id/state row is pruned after 90 days.

## Filing (devices, after each sync, journal unlocked)
1. Fetch unfiled drops (sync token). No private key for `kid` yet: left waiting.
2. Open; won't open with the right key → **invalid** (`cannot_open`). Check: real ISO date, not
   after the day the SERVER took the drop, not more than 60 days before it (a day's leeway either
   way; never the filing device's own today, so a drop's answer never depends on which device or day), title and words within the Freeform limits →
   otherwise **invalid** with a reason. Invalid drops stay on the server (ciphertext kept) and are
   shown to Esme and in Claude's `status`. Nothing is silently dropped.
3. File as Freeform work on its date through the existing freeform path: entry id
   `freeform:<sentAt base36>-c-<dropId>`, response row `exercise-entry:<date>:<cardKey>:claude-inbox`
   (the SAME row id on every device: two devices filing at once write one row with the same
   words; a device that already has the row writes nothing). Done mark on that day as any
   freeform entry. "Added by Claude" (provisional, wording file) is read from the id, so it stays
   after an edit. Together: exactly as any freeform entry (Send now stays manual, 9 Nov ruling).
4. The drop is reported **filed** only once that row is here AND no longer waiting to sync (the
   server has it). Never before.

## Failure cases
Offline / Worker not updated (404): nothing happens, tried next sync. Journal locked: nothing
happens. Older build: never calls the endpoints; an `inbox-key` row it pulls waits in quarantine
("a later version syncs this") and is kept in its backups. Journal re-keyed to another journal:
old key rows won't open, a new key is made and published; drops to the old key stay waiting
(reported in `status`). Backups: the sealed key row is in backups (Replace/Merge validate it as a
known kind); drops are not (they live on the server until filed, then are ordinary journal rows).

## Attackers
- **Inbox token holder**: can add up to 100 unfiled drops (they appear as "Added by Claude"
  entries Esme can delete) and read drop ids/states/reason codes. Cannot read or change anything
  else, cannot replace the public key, cannot read drops (no private key).
- **Server / Cloudflare**: sees ciphertext, sizes, dates of sending, the public key. Cannot read
  drops. Could swap the public key (then read what Claude sends next, never her journal): the
  script remembers keys it has seen and says loudly when the key changes.
- **Sync token holder**: already has full access; nothing new.

## Workbook cards (24 Dec 2026)
Esme catches up missed days with her own workbook cards on a private page; Claude files them so the
BPD / DBT bars move on. A second payload, sealed and sent exactly as above (no Worker change):
`{v:2, date, cardId, answer, sentAt}`, `answer` = her one text or each part's `{prompt, kind, answer}`.
- **Checks**: the day as for Freeform work; the answers are answers (`bad_answers`). Then against
  this device's card file: the card is in it, and the answers are exactly its parts, each filled in as
  Submit asks. If not (no card file yet, or an older one), the drop WAITS, never refused; one already
  filed is only reported. Claude checks against the current card file before sending.
- **Filing**: her submitted answer to that card on `date`, row `exercise-entry:<date>:<cardKey>:claude-inbox-c<dropId>`
  (the same on every device), and the card's done mark on this device's row for that day; a card
  already shown that day stays that day's card. Nothing she wrote is touched. Together: as any card.
- **Older builds** refuse v 2 whole (`bad_shape`; the ciphertext stays on the server) and never file it as
  Freeform work. So send only once every device in use runs this build; running `send` again with
  the same file sends a refused card as a new drop.
- They carry no "Added by Claude": the words are her own answers, only carried across.

## Highlights (28 Dec 2026)
Esme: highlight the book's words on the catch-up page, with a note, as in the app. A third payload:
`{v:3, date, cardId, anchor, note, sentAt}`, one per highlight (`anchor`: journal/highlights.ts).
- **Checks**: the day; the anchor's shape and the note's length (`bad_highlight`). Words not found on
  this device's card (locateAnchor, never a guess) make the drop WAIT, as a card does.
- **Filing**: row `highlight:<date>:<drop id 0-16>_claude-inbox_<drop id 16-24>`, the same on every
  device, written only if absent. From then on an ordinary highlight: hers to change or remove.
- Older builds refuse v 3 whole (`bad_shape`), and `send` again makes a new drop, as for cards.
