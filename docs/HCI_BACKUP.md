# Phase 14: HCI review, navigation and Backup & Restore

## 1. HCI review (source-code review; NOT a phone test)

Reviewed: the bottom navigation, theme tokens, Button, TextField, Screen, dialogs and accessibility attributes. Not every screen was opened on a phone, so there is no claim of full conformance with any standard.

| Priority | Finding | Principle | Action |
|---|---|---|---|
| High | Bottom navigation had text only, a 13 sp label that could shrink to about 10 sp (`adjustsFontSizeToFit`), and only the system inset as bottom padding, so it sat right against the Android navigation area | Fitts, Readability, Recognition | Fixed (below) |
| Medium | Items identified by text alone | Recognition, Affordance | Icon added next to the word |
| Medium | Content bottom padding fixed, not tied to bar height | Consistency | Not an issue: the bar is outside the scroll area, content is never hidden |
| Low | Accessibility labels exist on buttons, inputs and tabs (36 places) | Accessibility | Kept; icons are hidden from screen readers (the label carries the meaning) |

Already good and left alone: 64 dp buttons, text beside every status colour, safe-area `Screen`, plain-language errors, confirmation before risky actions.

There is no separate "Supply" module (Inventory is the supplies module), so the bar keeps five items: Dashboard, Victims, Incidents, Inventory, Sync.

### Navigation change
- `NavItem` (`src/components/NavItem.tsx`): icon (Ionicons, `@expo/vector-icons`) above a 14 sp label, no automatic shrinking (`maxFontSizeMultiplier` 1.3 instead), the whole item is the touch area: equal share of the width and **72 dp** high (`sizing.navItem`; Android minimum is 48 dp).
- `src/app/_layout.tsx`: bottom padding is now `insets.bottom + sizing.navBottomGap` (8 dp), so the labels are lifted off the system navigation area for 3-button and gesture navigation. The real inset value is used, not a fixed margin.
- Not verified on a phone: the real inset on the user's phone, touch comfort, and behaviour with large font sizes.

## 2. Backup & Restore

Screen: Security > Backup & Restore (`/backup`, hidden tab). Works offline. Not synchronization and not cloud.

### Backup file (`src/backup/format.ts`)
One JSON text file `cadem-backup-<UTC time>.cadembackup`: header `{magic CADEM-BACKUP, formatVersion 1, kdf {pbkdf2-sha256, iterations 10000, salt}, cipher xchacha20poly1305, nonce, data}`. `data` is the payload encrypted with **XChaCha20-Poly1305** (authenticated encryption, `@noble/ciphers`) using a key made from the user's password with **PBKDF2-SHA256** (`@noble/hashes`). No custom cryptography, no new encryption package. The password (8 to 100 characters) is never stored; if it is forgotten the backup cannot be opened.

Payload: `meta` (format version, database schema version, app version, created time, record counts), `tables`, and a SHA-256 over the tables (checked after decryption, on top of the encryption's own integrity tag).

Included tables: rescuers, incidents, victims, supplies, audit history events.
Not included: the PIN (it is only in the phone's secure store, never in the database), `sync_device` (this phone's identity), `sync_baseline`, `sync_conflicts`, `sync_history`, `alert_states` (worked out again), `device_profile` / `local_profile` (who owns this phone), session or QR secrets.

### Validation before anything changes
Wrong or damaged file, wrong magic, unsupported format version, bad header values, wrong password, a changed or cut file (the encryption tag fails), missing tables, record counts that do not match, a wrong checksum, invalid row shapes: all refused with a plain message. Only a backup with the SAME database schema version as the app is restorable (older or newer is refused with an explanation).

### Restore (`src/data/backupRepository.ts`)
Mode: **full replacement** of the included tables. No merge by name. Steps: choose file, enter password, "Check backup" (shows date, app version and record counts), explicit confirmation, a safety copy of the whole current database (`cadem-before-restore.db`, SQLite backup function), then ONE transaction that removes the current records (children before parents; the audit triggers are dropped and put back exactly as they were inside the same transaction), inserts the backup (parents first), clears `sync_baseline`, then checks `foreign_key_check` and the record counts. Any failure rolls the whole transaction back, so the phone keeps exactly the data it had; a final `quick_check` runs afterwards. Success is reported only after these checks.

Identity and sync: the owner of the phone (`device_profile`) is never touched, the phone's own sync identity is never replaced, and the agreements with other phones are cleared so the next sync compares records again (it may show conflicts to review; nothing is deleted).

### Limits
- Password strength: 10,000 PBKDF2 rounds (stored in the file, can be raised). Phones are slow at this, so it is weaker than a desktop setting; use a long password. A short password can be attacked on a fast computer if someone obtains the file.
- A restore replaces the local audit history with the backup's. The previous one is in the safety copy file only.
- The safety copy file is not shown or restorable inside the app yet (it can only be recovered by a developer).
- Only the newest backup file is kept in the app cache; the share sheet is where the user saves it.
- Expo Go limits file access (the same limit as report sharing); the picker and share sheet are expected to behave better in a development build. Both are untested on a phone.

## 3. Tests actually run (PC, Node + real SQLite engine)
`tests/backup.test.ts` (13): base64, password rules, empty database backup, populated backup (counts, metadata, no record text or excluded tables in the file), wrong password / changed byte / cut file / garbage, unsupported version and bad header, malformed or inconsistent payloads, full restore (records, owner, device identity, baseline cleared, `foreign_key_check`, `quick_check`), audit history preserved and still append-only, rollback on bad triage / missing parent / unknown field / missing required value / failed safety copy (data identical afterwards), version blockers, another-phone case, large data (3,000 victims, 1,000 supplies). Also: `tsc` app and tests, whole `npm run test:db` (4 runs), Android bundle export. One existing alerts test had a timing race (two sync runs created in the same millisecond); it was fixed in the test.

NOT tested: any screen on a phone, the real document picker, the share sheet, real safe-area values, TalkBack, font scaling, a mutation check of the backup code, and encryption speed on the phone's Hermes engine.
