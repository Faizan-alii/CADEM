# Phase 15: Supabase cloud and offline-first cloud synchronization

**Status:** the phone code, the cloud SQL and their tests are built and pass on the PC. **No real Supabase project has been used yet.** Remote setup, deploying the migrations and any phone or two-phone cloud test are NOT done. Do not read this as "cloud sync works on phones".

## Stages (kept apart on purpose)

| Stage | State |
|---|---|
| Phone code (client, engine, screen) | Done, type-checked, bundled for Android |
| Local database migration 7 and local tests | Done, tests pass |
| Cloud SQL (3 migration files) run on a real PostgreSQL (PGlite) with row security | Done, 12 tests pass |
| Engine against that SQL with two phone databases | Done, 18 tests pass |
| Supabase project created and configured | NOT done (needs the user) |
| Migrations deployed to a Supabase project | NOT done |
| Real sign-in, session refresh, real network, Android device | NOT done |

## Architecture

SQLite stays the operational database. Nothing in the ordinary screens waits for the internet. The cloud is treated as **one more peer** of the existing phone-to-phone sync (Phase 08), named `cloud:<workspace id>`, so the same machinery is reused:

- **Agreed version** = a row in `sync_baseline` (a content hash, no clocks).
- **Pending change** = a local record whose hash differs from that row (or has none). It is worked out from the records themselves, so it survives restarts and needs no separate queue table.
- **Decision for an incoming record** = `buildPlan` / `decideAction` (insert, update, unchanged, keep local, conflict).
- **Conflicts** go to `sync_conflicts` and are reviewed in the existing Sync Center (Keep mine / Use theirs).
- **Runs** are recorded in `sync_history` (so a failed cloud sync also raises the existing "sync failed" alert).

Three pathways, one rule set: phone-to-phone (QR + local network), device-to-cloud (upload), cloud-to-device (download). Records have the same ids and the same hash everywhere, so a record that arrives by QR and later from the cloud is recognised (tested), not duplicated.

Records synchronized: rescuers, incidents, victims, supplies, and the audit history events (see below). Not synchronized: the PIN, `device_profile`, alerts, sync bookkeeping, local backups.

## Local database: migration 7

`cloud_link` (one row at most): `user_id`, `workspace_id`, `records_cursor`, `audit_cursor`, `audit_uploaded_rowid`, `linked_at`, `last_synced_at`, `last_error`. No tokens or passwords. An old phone simply has no row (not linked).

## Cloud database (`supabase/migrations`)

1. `..._cadem_cloud_schema.sql`: `workspaces` (one per account in V1, unique owner), `workspace_members`, `cloud_records` (one row per record: `workspace_id`, `record_type`, `record_id`, `data jsonb`, `content_hash`, `server_seq`, `last_device_id`, `updated_by`, timestamps), `cloud_audit_events` (append-only, trigger refuses update and delete), one shared sequence `cloud_change_seq`.
2. `..._cadem_cloud_rls.sql`: row security ON and FORCED on every table; read only for members of the workspace; **no insert/update/delete policy and no table privilege for writing**; the anonymous role has nothing.
3. `..._cadem_cloud_functions.sql`: `cadem_ensure_workspace`, `cadem_workspace_summary`, `cadem_push_changes`, `cadem_pull_changes`, `cadem_push_audit`, `cadem_pull_audit`. All `SECURITY DEFINER` with a fixed `search_path`, check `auth.uid()` and membership, executable only by signed-in users.

Mapping decisions (do not reverse silently):
- Ids stay the phone's UUID text (`text`, not `uuid`). Timestamps stay the exact ISO text inside `data`, because the phone's hash is computed over that text.
- One table for the four record kinds instead of four typed tables. Trade-off: the database has **no foreign keys between records**; `cadem_push_changes` refuses a record whose parent (rescuer, incident) is not in the workspace, and the phone validates every downloaded record and its parents. Typed tables would be the next step if reporting on the cloud side is ever needed.
- The content hash is supplied by the phone. The server uses it only to compare versions; it cannot verify it. A phone that lies about a hash can only confuse its own account's data.
- TypeScript database types were NOT generated: the functions return `jsonb`, so generated types would not describe them, and no remote project exists to generate from. The shapes are written once in `src/cloud/types.ts`.

## Ownership and row security (V1)

One account = one workspace; every row carries `workspace_id`. The client cannot choose or change ownership: the workspace is created by the server for `auth.uid()`, membership rows are created only by the server, and every function checks membership. Tested with two accounts: no cross-reading, no writing into another workspace, no direct table writes, anonymous callers refused, same record ids in two workspaces do not collide.

## Authentication

Two separate things. The PIN opens CADEM on this phone and works offline. A Supabase account lets this phone use the cloud. Without a cloud account everything else works unchanged. The session is kept in the phone's secure store (split into pieces because that store takes about 2 KB per value), refreshed by the Supabase client while the app is open. Sign-out removes only the session: records, pending changes and the link stay. The cloud link remembers the account; **a different account is never given the previous account's records** ("Different Account": sync stops until the person signs in with the linked account or unlinks). The app refuses to start the cloud if the key in the build is a secret / service-role key.

## Upload, download, retries

1. Eligibility (see below). 2. Upload pending records in batches of 100, parents first. The cloud answers each record: `accepted`, `unchanged` (a retry), `conflict` (its version changed since this phone's agreed version; nothing overwritten, its version is returned) or `rejected`. Only after an answer does the phone record the agreed version. A missing answer leaves the record pending. 3. Download changes after the saved cursor in pages of 200, **all pages first, then one plan**, so a record whose parent was updated later in the feed still finds its parent. A safety copy is made before records are changed. 4. The cursor moves only if everything was applied or deliberately kept. 5. Audit events.

Retries: connection, server and rate-limit failures are retried up to 3 times with exponential backoff and jitter; sign-in, permission and partial results are never retried automatically. Every repeat is safe: tested cases include a lost answer after the cloud stored the change (the retry is `unchanged`, no duplicate).

Change feed: one sequence orders all changes in a workspace; uploads to a workspace are serialized with an advisory lock, so a reader that saw number N saw every change below N (no gaps from concurrent uploads).

## Conflicts

Local-only change: uploaded. Cloud-only change: downloaded as an update. Both changed (for example two triage edits): the cloud keeps its version, the phone keeps its own, the cloud's version is stored for review and **no timestamp decides**. The conflict is counted once, a repeat sync adds no second copy, and the first screen to resolve it is the existing Sync Center. "Keep mine" makes the cloud's version the agreed base, so the next sync uploads it; "Use theirs" applies the stored version. No field-level merging of emergency data.

## Wi-Fi only, eligibility, status

Defaults: cloud sync OFF, Wi-Fi only ON. Sync runs only when the cloud is configured, switched on, signed in with the linked account, linked, and the network rule holds: Wi-Fi (or Ethernet) with the cloud actually reachable. Wi-Fi without internet waits. Mobile data and unknown connection types are not used while "Wi-Fi only" is on. Reachability is measured with a request to the project's health address (a phone on Wi-Fi or a hotspot may have no way out). Local QR sync does not look at any of this.

Statuses shown: Cloud Not Set Up, Cloud Sync Disabled, Not Linked Yet, Authentication Required, Different Account, Waiting for Internet, Waiting for Wi-Fi, Syncing, Sync Failed, Conflict Requires Review, Pending Changes, Synced. "Synced" is shown only when nothing is pending and the last run did not fail; a phone-to-phone sync never changes it.

Triggers (foreground only): app start, app returns to the foreground, connection changes, sign-in, Sync now (with Cancel). A guard stops two runs at once. **There is no background sync while the app is closed**, and no Realtime.

## First link

After sign-in the person sees the number of incidents, victims and supplies on the phone and in the cloud and must confirm. Nothing is wiped on either side; missing records are added, differing ones become conflicts. (Showing the preview creates the person's empty cloud workspace if it did not exist; it holds no records.) Account switching: unlink first (this forgets the cloud agreements, never the records).

## Audit history

Events made on this phone (origin LOCAL) are uploaded once (marker = local row number), with their id, device, actor and original time; the cloud ignores an event it already has; events from other devices arrive marked IMPORTED and are never sent back or counted as local actions. Restoring a local backup resets the marker; the cloud's duplicate check makes the re-send harmless. Audit values stay as limited as before (no names or notes).

## Not supported in V1

Deletion sync (the app has no delete feature, so no tombstones exist), multiple members per workspace, roles, Realtime, background sync, cloud files, generated database types.

## Security notes

Transport is HTTPS through the Supabase client. No service-role key, secret key or database password is in the app. A publishable key is public by design: protection comes only from row security and the functions. Not logged: passwords, PINs, tokens, records. Error text shown to the person is fixed wording, never the server's message. The cloud copy is **not a backup** (retention, point-in-time recovery and restore have not been checked for any project). The local Backup & Restore stays the recovery path.

## Set up (the user does this)

1. Create a free account and a new project at supabase.com. Copy **Project URL** and the **Publishable key** (Project Settings > API). Do not copy the secret / service_role key anywhere.
2. In the CADEM folder copy `.env.example` to `.env` and fill the two values. `.env` is ignored by Git.
3. In Supabase > Authentication > Providers keep Email on. For quick testing you may turn "Confirm email" off; leave it on otherwise.
4. Apply the three SQL files in `supabase/migrations`, in order: either paste each into Supabase > SQL Editor (simple), or with the CLI: `npx supabase init`, `npx supabase login`, `npx supabase link --project-ref <ref>`, `npx supabase db push --dry-run` (read the preview), then `npx supabase db push`. The files only create new tables and functions; they delete nothing.
5. Restart with `npx expo start -c`. Open Sync tab > Cloud Sync, create an account, sign in, "Link this phone", confirm.
6. Test with two phones signed into the same account.

## Tests (PC)

`tests/cloud.units.test.ts` (12): key safety, session storage, Wi-Fi-only matrix, status, retry, saved choices, error mapping. `tests/cloud.sql.test.ts` (12): real PostgreSQL via PGlite with a stand-in for Supabase auth: row security forced on all tables, anonymous and cross-account denial, direct writes denied, push/pull/audit semantics, pagination, append-only. `tests/cloud.sync.test.ts` (18): two phone databases against that SQL: first upload, second phone download with relationships, audit once, local-only and cloud-only changes, concurrent triage conflict (kept on both sides, once), both resolution choices, lost connection in upload and download, lost answer after storing, silent cloud, same record through two paths, one run at a time, unlink, restore marker. These are **not** tests against a Supabase project, real JWT handling, email sign-in, the network or Android devices. No mutation check was run.
