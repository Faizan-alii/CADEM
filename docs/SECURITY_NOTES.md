# Security Notes (local profile and PIN)

CADEM Phase 03 protects the app on one device with a local PIN. This is a barrier against casual access, not enterprise authentication, and not tamper-proof.

## What is stored and where

| Data | Where | Contains the PIN? |
|---|---|---|
| Profile (id, display name, role, UTC timestamps) | SQLite: `users_rescuers` row, linked by `device_profile` (before Phase 04: `local_profile`) | No |
| PIN verifier: algorithm, iterations, random salt, derived hash | SecureStore (Android Keystore encryption) | No, only a PBKDF2-SHA256 hash |
| Failed-attempt counter and waiting-time deadline | SecureStore | No |

The PIN itself is never stored, logged, put in a route or navigation parameter, or kept on screen after a PIN change.

## Policy (all values in `src/constants/policy.ts`)

- PIN: exactly 6 digits; repeated digits and straight sequences (111111, 123456, 654321) are rejected.
- Hashing: PBKDF2-SHA256 (`@noble/hashes`), random 16-byte salt, 1,500 iterations. Each verifier stores its own iteration count. After a correct unlock, a verifier made with a different count is re-hashed with the current one (best effort; a failure keeps the old verifier and the PIN still works).
- After 5 wrong PINs a waiting time starts: 30 s, then 60 s, 5 min, 15 min (stays at 15 min). It is stored, so restarting the app does not reset it. Format errors (fewer than 6 digits) are not counted.
- An attempt is counted before it is checked, so closing the app mid-check does not give a free guess.
- Leaving the app (background) locks it; the PIN is needed on return.
- The app shell and all protected screens are not rendered at all while locked; setup and lock are not routes.

## Limits you should know

- A 6-digit PIN has only 1,000,000 possibilities. Someone who copies the stored verifier from a compromised device could guess it offline. Keystore-backed storage makes copying harder but not impossible.
- **The PIN is stretched very little.** Measured on the developer's phone, pure-JavaScript PBKDF2 in Expo Go ran at about 1,000 iterations per second, so the first choice of 60,000 iterations took over a minute per check. 1,500 iterations (about 1.5 to 2.5 seconds) is a usability compromise. Against a copied verifier this is weak. The protection that matters is Keystore-backed SecureStore, the wrong-PIN waiting time and the app sandbox. Expo Go has no faster hashing: `expo-crypto` digests are asynchronous native calls.
- Upgrade path: a development build with a native PBKDF2 (for example `react-native-quick-crypto`) could use 100,000 or more iterations in milliseconds. Raise `PBKDF2_ITERATIONS`; existing verifiers upgrade themselves on the next correct unlock.
- The waiting time uses the phone clock; changing the clock can shorten it.
- A local profile id does not prove a real-world identity.
- There is no recovery: a forgotten PIN cannot be reset (no master PIN, no bypass).

## Controlled development reset

If the PIN is lost, or PIN data is damaged ("PIN data unavailable" screen), the only reset is to clear the app's storage: in Android Settings clear the storage of Expo Go (or of the CADEM app in a later build). This deletes the local profile and every local record. Do it only on a test device. There is deliberately no reset button inside the app, because later phases will hold operational data.

## Sync (Phase 08)

Sync messages are encrypted and authenticated with a key derived from a one-time secret shown only in the QR code (see `docs/SYNC.md`). The secret is single use, expires after 5 minutes, and is wiped when the session ends. The sender must approve the receiver. Received data is validated field by field, never executed, and applied only after the user confirms, in one transaction after a safety copy. The safety copy (`cadem-before-sync.db`) is an unencrypted copy of the database in the app's storage, like the database itself. The transport is plain TCP on the local network; confidentiality and integrity come from the application-level encryption above, and the port accepts any connection but drops anything that is not a valid first message at once. Not verified: the transport on a phone, and the code has had no security audit. The channel is not described as end-to-end encrypted.

## Not verified yet

The unlock time with 1,500 iterations on the phone (expected about 1.5 to 2.5 seconds, estimated from the developer's report), SQLite and SecureStore behavior on the phone, and keyboard behavior on Android were not tested in the assistant sandbox.

## Phase 10: offline authentication, security settings and audit trail

### Offline authentication (unchanged core, one addition)
CADEM already had a local 6-digit PIN lock; it was reused, no second login was built. PBKDF2-SHA256 with a random salt, verifier and attempt counter in expo-secure-store (never in SQLite), waiting time after 5 wrong PINs (30 s up to 15 min, never a permanent lock), PIN change needs the current PIN, a restart always asks for the PIN. Nothing needs the internet. **Added:** an auto-lock setting (Immediately, After 1, 5 or 15 minutes; default Immediately). It is kept in secure store (`cadem.security.settings.v1`); missing, damaged or unknown data means "Immediately". With a longer setting the app locks on return if it was away that long (the phone clock going backwards also locks). Choosing a longer time asks for confirmation. The PIN lock itself cannot be switched off.

### Security screen
Dashboard > Security and audit history (route `/security`, a hidden tab like Profile): PIN lock status, auto-lock, Change PIN (moved here from Profile; Profile now links to it), link to the audit history, short device id, and a plain list of what the protection does not do. No biometric unlock: it needs a new package (expo-local-authentication) and was not required.

### Audit trail (migration 5, table `audit_events`)
One row per important change: `id` (UUID), `entity_type` (VICTIM, INCIDENT, SUPPLY), `entity_id`, `action`, `changes_json`, `actor_id`, `device_id`, `origin` (LOCAL or IMPORTED), `created_at`.
- **Recorded:** victim created, details updated, triage changed, status changed, incident link changed (linking from the incident screen uses the same function); incident created, details updated, status changed; supply created, details updated, quantity changed. Deletion is not a feature, so it is not recorded.
- **What is stored:** old and new value only for triage, status, incident link and stock quantities. For names, notes, area, age, titles, descriptions, supply names and units only "this field was edited". No PIN or credential ever enters this table.
- **Same transaction:** the event is written in the transaction of the change. If either fails, both are rolled back (tested by making the audit insert fail). An update that changes nothing writes no event.
- **Actor:** the unlocked profile; when no one is unlocked the actor is empty and shown as such. **Device:** this phone's sync device id.
- **Append-only:** triggers refuse UPDATE and DELETE on the table, and no screen offers either. Nothing is deleted automatically (no retention rule yet; the history only grows).
- **NOT tamper-proof:** someone with direct access to the database file (rooted phone, backup) can drop the triggers or edit the file. No signatures or hash chain exist.
- **History screen** (`/security/audit`): newest 100, audit events plus the Phase 08 tables as they are: finished sync runs (`sync_history`) and detected conflicts (`sync_conflicts`, shown with their current status; the time a conflict was resolved is not recorded). Read-only.

### Synchronization status
Audit events do **not** travel in the sync protocol yet. Each phone shows its own events. Changes that arrive by sync are recorded as sync runs and counts, not as per-field audit events, and they are not recorded as local actions. `importAuditEvents()` exists and is tested (keeps the original id, device, actor and time, marks the event IMPORTED, skips an id that is already present, rejects invalid events), but nothing calls it. Smallest compatible change later: a fifth record type AUDIT in the manifest and batches (events are immutable, so no baseline or conflict logic is needed), a protocol version bump and the existing SHA-256 batch checks.

### Recovery and other limits
- There is still no safe PIN reset without a backend: the only reset is clearing the app's storage, which deletes all data. No recovery path exposes data or deletes it silently.
- The database file is not encrypted. The PIN is a casual-access barrier; PBKDF2 uses 1,500 iterations (phone speed, see policy.ts).
- Auto-lock timing uses the phone clock. While the app is in the background with a longer timeout, the app switcher may show its last screen.
- Not verified on a phone: the Security and Audit screens, the AppState lock behaviour, the confirmation dialog.
