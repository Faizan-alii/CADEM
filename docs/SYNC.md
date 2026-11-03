# QR-assisted device-to-device sync (Phase 08)

**Status: the sync engine, protocol, encryption and screens are built and tested on the PC. The phone-to-phone transport is NOT built, so a real two-phone sync is NOT possible yet and Phase 08 is NOT complete.**

## Direction and idea

One way: device A (sender) to device B (receiver). A is never changed. The QR code only shows B how to connect; no record is ever in it. Records travel over the local Wi-Fi connection in batches.

## What is built and tested (PC only)

- `src/sync/records.ts`: the four record types that travel (rescuers, incidents, victims, supplies; parents first), canonical text, SHA-256 content hash, strict validation. Not sent: PINs, SecureStore, device profile, sync tables.
- `src/sync/transfer.ts`: versioned manifest (protocol 1, database version, counts, batches with SHA-256), batches of 50, manifest and batch checks.
- `src/sync/plan.ts`: the decision rule and the preview plan. `src/sync/importer.ts`: safety copy, one transaction, history.
- `src/sync/secureChannel.ts`: HKDF-SHA256 and XChaCha20-Poly1305 (from `@noble/hashes` and `@noble/ciphers`), 6-digit verification code.
- `src/sync/session.ts`: `SenderSession`, `ReceiverSession`, QR text. `src/sync/transport.ts`: the three transport interfaces and an in-memory test wire.
- `src/data/syncRepository.ts` and migration 3 (new tables only): `sync_device`, `sync_baseline`, `sync_conflicts`, `sync_history`.
- Screens: `src/app/sync/` (`index`, `send`, `receive`). Sync Center lists conflicts.

## What is missing: the transport

Device A must run a small server socket that device B connects to. **Expo Go cannot do this** (no TCP server module). It needs a **development build** with a native TCP module (for example `react-native-tcp-socket`; whether it works with Expo SDK 57 / React Native 0.86 is not verified) plus a way to read the phone's Wi-Fi address (for example `expo-network`). Also needed: building the APK (EAS cloud build is the practical way on this PC, which has no Android SDK). `getPhoneTransport()` in `src/sync/transport.ts` returns `null` until that exists, and the Send and Receive screens say so instead of pretending. Nothing about the transport is verified.

## Session flow

1. A: Send Data, Make QR code. A starts the temporary service and shows a QR (session id, A's device id, local address and port, one-time 32-byte secret, expiry in 5 minutes) and a 6-digit code.
2. B: Receive Data, allow the camera, scan. The QR is accepted only for a local-network address and only before it expires. B connects and sends an encrypted hello with its name.
3. A shows B's name and the same 6-digit code. A's user presses Approve and send (approval and start are one button) or Do not approve. The secret is used up by the first valid hello; later connections are closed.
4. A sends the manifest. B checks protocol, database version, counts and that it belongs to the scanned QR, then asks for each batch. Every batch is checked against its SHA-256; a damaged batch is asked for again (3 tries), then the transfer ends with nothing imported.
5. B plans, shows the Synchronization Preview, and only after the user presses Import: safety copy, one transaction (foreign keys checked before the commit), history row. B tells A the result; A closes the service and destroys the secret.

## Rules for each incoming record (no clocks, only hashes)

Each phone remembers, per peer and record, the content hash both agreed on at the last sync (`sync_baseline`).

| Situation | Result |
|---|---|
| Not on B | Insert |
| Identical | Skip (unchanged) |
| Different, never synced before | Conflict (no guessing) |
| Only A changed since last sync | Update |
| Only B changed | Keep B's version |
| Both changed | Conflict |
| Parent record (incident, rescuer) missing and not sent | Failed check, not written |
| Supply with the same name and unit under another id | Conflict (possible duplicate), never merged |

A conflict keeps B's record and stores A's version in `sync_conflicts` (once per version). Sync Center lists them; resolving them is not built. Records missing from A's snapshot are never deleted from B; there are no deletes or tombstones. Victims are never matched by name: two UUIDs for the same person stay two records.

## Duplicate prevention

UUID primary keys, the existing unique name+unit index, an id check before every insert, a repeat of the same sync reports everything as unchanged (tested), conflicts are unique per version.

## Security

Messages are encrypted with a key derived from the QR secret and authenticated (XChaCha20-Poly1305). A stranger on the same Wi-Fi cannot read, forge, replay or reorder messages. Not claimed: protection against someone who photographs the QR code, protection of the data on the phones, or any audit of the code. The data is not logged. The imported conflict versions are stored in the local database. No end-to-end claim is made.

## Limits

One way only; two phones on the same Wi-Fi (client isolation on public Wi-Fi may block it); no resume after a lost connection (start again, nothing was imported and a repeat adds no duplicates); the whole snapshot is read into memory; possible-duplicate victims are not detected; no conflict resolution screen; no deletion sync; attachments do not exist in CADEM.

## Tests (PC)

`tests/sync.test.ts` (25 steps): decision table, hashes, validation, manifest and batch integrity, insert, repeat, update, keep-local, conflict, never-synced conflict, nothing deleted, orphans, supply duplicates, SQL-looking text, failed backup, rollback, stale run, encryption (replay, wrong key, tampering), QR content and expiry, whole sessions over the in-memory wire (approve, stranger, second receiver, expiry, cancel from both sides, damaged and retried batches, lost connection, wrong database version, wrong sender). Not tested: real Wi-Fi, a real socket, the camera, the screens on a phone, two devices.
