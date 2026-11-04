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
