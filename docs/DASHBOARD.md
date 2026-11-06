# Emergency Operations Dashboard (Phase 09)

The Dashboard tab is now the **Emergency Overview**: a read-only summary of what the phone's own database holds, with every item leading to an existing screen. It needs no internet and has no timers.

## Layout (simplified after an HCI review)

The Dashboard is its own screen, the first tab (route `/`). The bottom bar was not changed. The first version had five cards, about 20 tiles, a Modules list that copied the bottom bar, a Refresh button and an offline banner; it was too much to read at a glance. It now shows, in this order:

| Part | Shows | Opens |
|---|---|---|
| Header | "Dashboard" and today's date | |
| Alerts (only when true) | Immediate victims > 0, supplies out of stock > 0, a failed or unfinished sync or open conflicts | Victims, Inventory, Sync Center |
| Key figures | Active Incidents (Open + In progress), High-Priority Victims (Immediate + Urgent), Low-Stock Items | Incidents, Victims, Inventory (unfiltered lists) |
| Recent Activity | The 3 newest created or updated records, no victim names | The record's details |
| Synchronization | One line: status and last successful sync time | Sync Center |
| Account | Signed-in name, Open profile, Lock app | Profile |

Detailed breakdowns (every triage category, every incident status, stock details) stay in the Victims, Incidents and Inventory tabs. A figure that cannot be read shows "Not available" instead of a number. If nothing has been recorded the screen says so. The refresh button was removed (the screen reloads when it comes into view); "Try again" appears only after a load error.

Data comes from the same functions as before: `countVictimsByPriority`, `countIncidentsByStatus`, `countSupplyStock`, `listRecentRecords` (limit 3), `getSyncSummary`, put together in `src/dashboard/summary.ts`. Parts: `src/components/dashboard/DashboardParts.tsx` (MetricRow, AlertRow, RecentRow, SyncRow). No schema change, no new package.

## How the numbers are calculated

- Counts are SQL aggregates (`COUNT`, `GROUP BY`, `SUM(CASE ...)`). No record list is loaded to count it, and nothing derived is stored.
- **Triage:** the five existing categories. "Need attention" = Immediate + Urgent + Missing (the existing priority order puts Immediate and Urgent first; Missing means not found yet). Triage is never empty (NOT NULL), so there is no "without triage" figure. Each victim is one row, so the categories always add up to the total.
- **Incidents:** the existing statuses OPEN, IN_PROGRESS, CLOSED. "Active" = Open + In progress. Nothing else is invented.
- **Inventory:** low stock uses the existing rule `quantity <= minimum stock` (the same as `isLowStock`), so items with nothing left are included. Out of stock = quantity 0 or less. A missing or invalid quantity or minimum is counted as low/out, never as available. Units of different supplies are not added together.
- **Recent activity:** ordered by `updated_at`. A victim or incident is "Added" when its update time equals its creation time, otherwise "Updated". Supplies have no creation time, so they say "Added or updated". A victim row shows only its triage ("Victim record: Urgent"), never the name. Rows with an invalid timestamp are left out. There is no audit log, so only the saved timestamps are used.
- **Sync:** it says "Last successful sync" only for a recorded run that ended as SYNCED, with that run's time. A failed run does not replace the last success. A run that is still SYNCING after 10 minutes is shown as "did not finish". A phone with no recorded run says "No sync has been done on this phone yet". Offline or "the screen loaded" never counts as synchronized. **Changes waiting to be synced are not tracked** and are not shown.
- Each section loads on its own: if one cannot be read (for example an unknown status value), that section says so and the others still show.

## Refresh

The screen reads again when it comes back into view (`useFocusEffect` bumps a reload counter, the same pattern as the list screens), so it is current after adding or editing a victim, incident or supply, or after a sync. An answer that arrives late for an older request is ignored. No polling, no background task.

## Navigation

Tiles open the existing lists: a triage tile opens Victims filtered to that category, an incident status tile opens Incidents filtered to that status, "All ..." opens the unfiltered list (the list screens read `priority` / `status` and a changing `at` parameter). Inventory tiles open Inventory (it has no filter). A recent entry opens that record's details. The Synchronization card opens the Sync Center. The Modules cards below are unchanged.

## Limits

- No inventory filter for low or out of stock (the inventory screen has none).
- Pending (unsynced) changes are not tracked, so they are not shown.
- Recent activity cannot say what changed in a record, or who changed it.
- The screen's layout, colors and the loading / empty / error drawing have been checked in code and by an Android bundle build, not on a phone yet.

## Tests

`tests/dashboard.test.ts` (10 steps, real test database): empty database, incident counts, victim counts (no double counting, high priority, needs attention), inventory with the existing rule and invalid quantities, recent activity (order, limit, wording, no names, invalid timestamps), sync summary (success, failure, running, stale, conflicts), following local changes and a completed sync import, one unreadable section not breaking the others, links and filter parameters, and a static check that the dashboard code uses no network and no timers. Mutation check: 10 deliberate breaks, all caught. Not tested: the React Native screen on a phone.
