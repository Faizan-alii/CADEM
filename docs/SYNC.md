# Two-way QR-assisted sync (Phase 08)

**Status: the two-way sync engine, protocol 2, encryption, screens, conflict review and the TCP transport code are built and tested on the PC. The acceptance scenario (V-101) passes between two separate databases in tests. It has NOT been run on two phones yet: the development build is installed on one phone, and the two-phone test is still to do. Phase 08 stays INCOMPLETE until that test passes.**

## What changed and why (the bug)

The first version was one way: A (sender) to B (receiver). Scenario: A creates V-101 and syncs to B; B changes the triage; B syncs back to A; A still showed the old triage.

Cause, from the code: the baseline (`sync_baseline`, "the version both phones agreed on at the last sync") was written only by the receiving phone, inside `runImport`. The sender recorded nothing. After A to B, only B knew V-101's agreed hash; A had no baseline for B. When B's edit arrived at A, the decision `decideAction(incoming, local, baseline = null)` returned **conflict ("different on both phones and never synced before")**, so A kept the old triage and only stored B's version in `sync_conflicts`. The edit could never propagate. (Reproduced on the real code before the fix: A's plan was "conflict" and A kept IMMEDIATE.) The screens also offered only Send or Receive, so a return trip needed a second, separate session.

## How it works now

- **One session, both directions.** One phone (the HOST) shows the QR code, the other (the GUEST) scans it. After the host's person approves, both phones do the same: each sends its manifest, each pulls the other's batches (SHA-256 checked, damaged batches asked again), each shows its own preview, each person confirms, each imports, each reports its result to the other. The session is done when both have reported. Either phone can be the host.
- **Base hints.** Every batch carries, for each record, the hash the SENDER last agreed on with the receiver ("I believe you have version X"). It is part of the batch's integrity hash.
- **Decision rule** (`decideAction`, no clocks): common starting points = this phone's own baseline for the peer and the sender's hint. Not on this phone: insert. Identical: skip. This phone's record still equals a common starting point and the incoming one does not: the sender changed it, **update**. The incoming one equals a common starting point and this phone's does not: only this phone changed it, **keep local**. Anything else (both changed, or no common starting point): **conflict**.
- Both phones write baselines for everything they inserted, updated or found identical. Because of the hints a phone that never wrote a baseline (like A above) still recognises that its record is unchanged.
- **Update in place.** An existing id is never inserted again; an update rewrites the record's fields from the incoming version (same UUID) and everything else in the database stays as it is: other victims, the incident link inside the same record (it travels with it), rescuers. The whole import is one transaction after a safety copy, with a foreign-key check before the commit.
- **Records only on one phone** are kept and (this being two-way) also reach the other phone. A record missing from the other phone's transfer is never deleted. There are no deletes or tombstones.
- **Invalid or orphan records** (a missing parent incident or rescuer, bad values) are refused and counted.

## Conflicts

Both phones changed the same record after their last common state (for example different triage on each). Nothing is overwritten and no timestamp decides:

- each phone **keeps its own version** and stores the other phone's version in `sync_conflicts` (once per version; a repeat sync does not add another);
- the Sync Center lists open conflicts, showing both versions side by side, with **Keep my version** and **Use the other phone's version**;
- **Keep mine**: the record stays; the other phone's version counts as seen (baseline moves to it), so at the next sync the other phone takes this version instead of raising a new conflict;
- **Use theirs**: the stored version is applied (one transaction, foreign keys checked; refused with a message if its parent record or supply name is missing or taken) and the baseline moves to it;
- a conflict ends by itself when a later sync makes both phones identical.

## Protocol 2

Messages inside the encrypted link: `hello`, `approved` / `denied`, `manifest` (protocol 2, database version, counts, batches with SHA-256), `get`, `batch` (records + base hints), `done` (this phone's result), `cancel`, `error`. Protocol 1 phones are refused with a message. The QR code (version 1) is unchanged and still carries only connection data.

## Code

- `src/sync/records.ts` (types, hashing, validation), `transfer.ts` (manifest, batches, base hints), `plan.ts` (decision rule, plan), `importer.ts` (safety copy, transaction, `resolveConflict`), `secureChannel.ts` (HKDF-SHA256, XChaCha20-Poly1305), `session.ts` (`SyncSession`, QR text), `describe.ts`.
- Transport: `tcpTransport.ts`, `framing.ts`, `phoneTransport.ts`, interfaces and an in-memory wire in `transport.ts`.
- Data: `src/data/syncRepository.ts`, migration 3 (unchanged: `sync_device`, `sync_baseline`, `sync_conflicts`, `sync_history`). No schema change for the two-way fix.
- Screens: `src/app/sync/` (`index` = Sync Center with conflict review, `host`, `join`) using `src/components/sync/SyncFlow.tsx`.

## Transport

Plain TCP lines on the local network; the host listens on a random port from 49152 and the QR carries its Wi-Fi address and that port (only private addresses are accepted). Expo Go cannot host a server socket: this needs the CADEM development build (`com.cadem.app`, EAS, a separate app with its own storage). `react-native-tcp-socket` loads on the phone (the Send screen got past `createServer` after a fix for its export shape). Limits: the host needs a Wi-Fi address (a phone that is itself the hotspot may not report one: let the other phone be the hotspot); guest or public Wi-Fi may block phone-to-phone traffic.

## Security

Messages are encrypted and authenticated with a key derived from a one-time secret that only travels in the QR code (HKDF + XChaCha20-Poly1305, sequence number in the authenticated data). A stranger on the same Wi-Fi cannot read, forge, replay or reorder messages; the secret is single use, expires in 5 minutes and is wiped at the end. Not claimed: protection against someone who photographs the QR code, or any audit. Not described as end-to-end encrypted. Base hints from the other phone only influence update versus keep versus conflict; every import still needs this phone's person to confirm.

## Timeouts

Pairing expires after 5 minutes. While data is being exchanged, 30 seconds of silence means a lost connection. Once everything has arrived each phone waits up to 10 minutes for the other phone's person to read the preview. Locking the app or leaving the screen cancels the session (the camera permission dialog may count as "background": allow the camera before starting).

## Tests (on the PC)

`npm run test:db`: `sync.test.ts` (18: decision rule incl. base hints, hashes, validation, manifest/batch integrity, single-database import cases, rollback, encryption, QR), `tcp.test.ts` (3: framing, stranger, no Wi-Fi/unreachable/expiry over real sockets), `twodevices.test.ts` (13: two separate databases, see below). Mutation check: 9 deliberate breaks, all caught (including "ignore the sender's base hint", the original bug).

`twodevices.test.ts` bundles the data and sync layer twice so each "phone" has its own SQLite database, and runs real sessions between them over the in-memory wire and over real TCP on 127.0.0.1: the V-101 acceptance scenario (create on A, sync, B changes Red to Yellow, sync back, A shows Yellow, still one victim, fields and incident link intact, no conflict; then A's change reaches B), repeat sync (nothing duplicated or touched), records on one phone only kept and exchanged, conflict kept on both phones and not duplicated on repeat, both resolution choices (and "keep mine" propagating), field integrity after an update, damaged / cancelled / interrupted / failed-backup sessions that change nothing and never look successful, stranger / second phone / expiry / wrong sender / wrong database version, and the review wait.

These are NOT tests on two Android devices.

## Two-phone test (to do on the development build)

Phone A and phone B, same Wi-Fi, both with the development build and a profile.
1. A: add an incident, victim "V-101" (triage Immediate = Red) linked to it, and a supply. B: add a different victim.
2. A: Sync, Start sync, Make QR code. B: Sync, Join sync, Scan QR code. Same 6-digit code on both. A: Approve. Both: check the preview, Import now. Both phones now have V-101 (same data, once) and each other's records.
3. B: change V-101 to triage Delayed (Yellow). B: Start sync; A: Join sync. A's preview: 1 existing record to update. Import on both. **A must show Yellow, with still one V-101.**
4. A: change V-101's notes; sync (either phone hosting). B must get the notes and keep Yellow.
5. Sync again with no changes: everything "unchanged", nothing duplicated.
6. Change V-101's triage on both phones, sync: 1 conflict on each, each phone keeps its own value. Sync Center: both versions shown. Choose Use the other phone's version on one phone and Keep my version on the other; sync again: both identical, no conflict.
7. Cancel from each side during the exchange; let a code expire; turn Wi-Fi off mid-sync. Nothing may show as synced and no record may be half written.

## Limits

Two phones at a time; no resume after a lost connection (start again: nothing was imported and a repeat adds no duplicates); the whole snapshot is read into memory; two independent records for the same real person are not detected or merged (different UUIDs; no automatic merging by name); no deletion sync; attachments do not exist in CADEM.

## Missing triage and victim area (schema 4)

Victim records carry an optional `area`, and the triage priority can be `MISSING`. Both travel in sync. `area` is left out of the hashed text while it is empty, so every victim that existed before keeps exactly the same record hash and the saved baselines stay valid. Incoming records are checked: area up to 80 characters, and a MISSING record may not be IN_CARE or TRANSFERRED. Because the database version is 4, a phone on version 3 and a phone on version 4 refuse to sync ("different database versions"): update CADEM on both phones.
