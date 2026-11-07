# Emergency Alerts and Operational Reports (Phase 13)

Everything here works without internet. Alerts and reports are worked out from the records in this phone's own SQLite database.

## Alerts

Screen: Dashboard > Alerts (`/alerts`, a hidden tab). The Dashboard shows one row, "N active alerts need attention", only when at least one alert is active.

### What raises an alert (real fields only)

| Alert | Condition | Opens |
|---|---|---|
| High-priority victim | `triage_priority` is `IMMEDIATE` or `URGENT` (`HIGH_PRIORITY_TRIAGE` in `models.ts`, the same rule as the Dashboard's "High-Priority Victims"). Missing and Deceased do not raise an alert. | the victim |
| Low stock | `quantity <= min_stock` and quantity above 0 (the existing `isLowStock` rule) | the supply |
| Out of stock | `quantity <= 0` | the supply |
| Synchronization failed | a `sync_history` run with status `SYNC_FAILED` and no LATER run that `SYNCED` | Sync Center |
| Synchronization did not finish | a run still `SYNCING` after 10 minutes (same rule as the Dashboard) and no later success | Sync Center |
| Sync conflict | a `sync_conflicts` row with status `OPEN` | Sync Center |

A running sync, a successful sync, a normal victim or a supply above its minimum never raises an alert. A row with a missing quantity or minimum is skipped, never guessed. An alert shows only: a short victim id and the recorded triage (never a name, note, area or age), the incident title if linked, the supply name and quantities, the sync attempt time, short device id and reason code. It is information, not medical advice, and it never changes a triage.

### How duplicates are prevented (episodes)

`refreshAlerts()` (in `src/data/alertRepository.ts`) runs whenever the Dashboard or Alerts screen comes into view. In one transaction it compares the conditions that hold now with the stored open episodes:

- a condition with no open episode starts a new ACTIVE episode;
- a condition that still holds keeps its episode (opening the Dashboard five times makes one alert);
- an episode whose condition stopped holding becomes RESOLVED with a time and is kept as history;
- if the condition returns, a NEW episode starts (the old one stays as history).

The table `alert_states` (migration 6) holds one row per episode. A unique partial index (`uq_alert_open`) allows only one open episode per condition, so even two refreshes at the same moment cannot create two. Low stock turning into out of stock ends the low alert and starts a new out-of-stock alert on purpose (a worse condition is announced again). The alert text is never stored: it is built from the live record when shown. Alerts are device-local: they are not synchronized and not part of the audit trail.

### Acknowledge, dismiss, resolve

| State | Meaning |
|---|---|
| Active | the condition holds and the user has not acted |
| Acknowledged | the user saw it (the condition still holds; shown in its own list) |
| Dismissed | hidden from the active lists (the condition may still hold; no new alert is raised for it while it lasts) |
| Resolved | the condition really ended (stock refilled, triage changed, a later sync succeeded, conflict resolved) |

Acknowledge and Dismiss change only the alert's own row. They never change a victim's triage, a quantity or a sync result (tested). A resolved alert cannot be acknowledged or dismissed. The lists are: Active, Acknowledged, History (resolved and dismissed, newest 30).

### Android notifications

Implemented with `expo-notifications` (local notifications only; no push, no Firebase, no server).

- Off until the user presses "Turn on notifications" on the Alerts screen, which first explains why. Android is asked only after that press. If the user declines, CADEM does not ask again on its own; when Android blocks further asking the screen says how to allow it in Android settings.
- One notification for all NEW alerts found by a refresh, e.g. "2 high-priority victims, 1 stock alert. Open CADEM to review." The text only counts kinds of alerts: no names, ids or quantities. The channel hides content on a locked screen.
- Each alert is announced at most once (`notified_at`); reopening the app does not repeat it. Turning notifications on does not announce alerts that already exist.
- Tapping the notification opens the Alerts screen (after the PIN, if the app is locked).
- **Limit:** a notification can only be created while CADEM is open and refreshing. CADEM does not watch the database in the background, so nothing is announced while the app is closed.
- **Not tested on a phone.** The channel, permission dialog, notification and tap navigation need an Android phone. The Expo Go app and the EAS development build installed earlier do not contain `expo-notifications`, `expo-print` or `expo-sharing` in the same way; a new development build is needed for the dev build (Expo Go includes them but not the TCP sync module).

## Reports

Screen: Dashboard > Reports (`/reports`). Choose a report, choose dates, Preview, then Export CSV or Export PDF.

| Report | Table | Summary | Data source |
|---|---|---|---|
| Incident Summary | id, title, status, created, updated, closed, linked victims | total, count per status, linked victims | `emergency_incidents`, `victims_casualties` |
| Victim & Triage Summary | id, triage, status, incident id and title, created, updated | total, count per triage (all five categories), linked / not linked | `victims_casualties`, `emergency_incidents` |
| Inventory Report | id, name, unit, quantity, minimum, stock status, updated | types, OK / low / out (same query as the Dashboard), totals per unit | `inventory_supplies` |
| Synchronization Report | run id, other device, result, start, finish, inserted, updated, unchanged, kept local, conflicts, failed, reason | runs by result, record counts of COMPLETED runs, conflicts | `sync_history`, `sync_conflicts` |
| Audit Activity Report | event id, time, action, record type and id, device, person, origin | events per action | `audit_events` |

What is deliberately NOT in a report: victim names/labels, notes, areas, ages; audit old/new values; sync conflict payloads. CADEM stores no incident category or location, no supply category, no sync direction, so those columns do not exist (the report notes say so).

### Dates

All records, Today, Last 7 days, Last 30 days, or Custom (YYYY-MM-DD to YYYY-MM-DD). Days are the phone's LOCAL days, turned into UTC timestamps; the range is "from (included) to (excluded)", so the custom end day is included completely. The queries compare the stored UTC timestamp columns, not formatted text. Which timestamp is used: incidents and victims by created OR updated time (a record created earlier but changed inside the range is included once), supplies by updated time (no creation time exists), sync runs by start time, audit events by event time. Invalid dates (wrong format, 30 February, start after end) are refused with a message. All stored timestamp columns are NOT NULL with a format check, so a missing timestamp cannot occur. Times in reports are UTC and say so.

### Size

A report table holds at most 5,000 rows (newest first); the summary counts everything and a note states when the table is cut. The PDF holds at most 1,000 rows (note included); the CSV has up to 5,000.

### Export

- **CSV** (`src/reports/csv.ts`): header row, one line per record, quoted where needed, quotes doubled, CRLF, UTF-8 with a byte-order mark for Excel. The CSV holds the table only (no summary lines, so it opens as a clean table). Text starting with `=`, `+`, `-`, `@`, tab or carriage return gets a leading apostrophe so a spreadsheet cannot run it as a formula; real numbers are untouched and the database is never changed.
- **PDF** (`expo-print`, `src/reports/html.ts`): title, generated time (UTC), dates, record count, summary, table with a header that repeats on each page, rows that are not split across pages, wrapping long words, notes, and a sensitivity note. Wide tables use a landscape page. Android's print engine does not support page-number footers, so there are none; pages break normally.
- **Sharing** (`expo-sharing`, `src/reports/exportFile.ts`): the file is written to the app's private cache folder `cadem-reports` (never public storage, never uploaded), named like `cadem-inventory-20261107-142530Z.csv`, and opened in Android's share sheet. Earlier exports in that folder are deleted first, so it never holds more than the newest file. Before creating a file the app asks for confirmation and explains that the file is not encrypted and may hold sensitive information.

## Tests

PC (Node test runner against a real SQLite engine): alerts 13 steps plus restart; reports 14 steps; migration test checks the new empty table and index. Mutation check: 17 of 17 deliberate breaks caught. Not run (need an Android phone): the Alerts and Reports screens, permission dialog, notification, tap navigation, creating the PDF, the share sheet, and a visual check of the PDF layout.

## Limits

- No notifications while the app is closed; no background monitoring.
- The PDF layout has not been seen on a phone; page numbers are not available.
- Alerts are not audited and not synchronized (each phone works out its own).
- A cut-off of 5,000 conditions per kind is used; beyond it alerts may be incomplete.
- The "Phase 11 bidirectional sync" and "Phase 12 global search" mentioned in the Phase 13 brief do not exist as separate phases here: two-way sync was built inside Phase 08 (its two-phone test is still pending), and there is no global search, so no report or alert uses one.
