// Speed check (not part of npm run test:db). Fills a SEPARATE test database (a temporary file, never the phone's) with
// many records through the real repositories, then times the queries the screens use and prints SQLite's query plans.
// Usage: node tests/perf.mjs   (sizes can be changed with PERF_VICTIMS, PERF_INCIDENTS, PERF_SUPPLIES)
import { countPendingChanges } from "../src/cloud/engine";
import { refreshAlerts } from "../src/data/alertRepository";
import { listRecentRecords, countSupplyStock } from "../src/data/dashboardRepository";
import { getDatabase } from "../src/data/database";
import { createIncident, listIncidents, countIncidentsByStatus } from "../src/data/incidentRepository";
import { createSupply, listSupplies } from "../src/data/inventoryRepository";
import { profileRepository } from "../src/data/profileRepository";
import { countVictimsByPriority, createVictim, listVictims } from "../src/data/victimRepository";

const VICTIMS = Number(process.env.PERF_VICTIMS ?? 5000);
const INCIDENTS = Number(process.env.PERF_INCIDENTS ?? 500);
const SUPPLIES = Number(process.env.PERF_SUPPLIES ?? 1000);
const RESCUER = "rescuer-perf";
const TRIAGE = ["IMMEDIATE", "URGENT", "DELAYED", "MISSING", "DECEASED"] as const;

const ms = (start: bigint) => Number(process.hrtime.bigint() - start) / 1e6;

async function time(label: string, runs: number, work: () => Promise<unknown>) {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = process.hrtime.bigint();
    await work();
    samples.push(ms(start));
  }
  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)];
  console.log(`  ${label.padEnd(48)} median ${median.toFixed(1).padStart(7)} ms   worst ${samples[samples.length - 1].toFixed(1).padStart(7)} ms`);
}

async function plan(label: string, sql: string, ...params: unknown[]) {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...(params as never[]));
  console.log(`  ${label}`);
  for (const row of rows) console.log(`      ${row.detail}`);
}

async function main() {
  // PERF_WAL=1 tries WAL mode on the TEST database only, to compare save speed. The app itself does not use it.
  if (process.env.PERF_WAL === "1") {
    const db = await getDatabase();
    await db.execAsync("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    console.log("(test database in WAL mode)");
  }
  const now = new Date().toISOString();
  await profileRepository.create({ id: RESCUER, displayName: "Perf Rescuer", role: "Tester", createdAt: now, updatedAt: now });

  console.log(`Seeding ${INCIDENTS} incidents, ${VICTIMS} victims, ${SUPPLIES} supplies (each one a normal save with its audit row)...`);
  let start = process.hrtime.bigint();
  const incidentIds: string[] = [];
  for (let i = 0; i < INCIDENTS; i++) {
    incidentIds.push((await createIncident({ title: `Incident ${i}`, description: `Area ${i % 40}`, reportedBy: RESCUER })).id);
  }
  const incidentMs = ms(start);
  start = process.hrtime.bigint();
  for (let i = 0; i < VICTIMS; i++) {
    await createVictim({
      label: `Person ${i}`,
      triagePriority: TRIAGE[i % TRIAGE.length],
      incidentId: i % 3 === 0 ? null : incidentIds[i % incidentIds.length],
      createdBy: RESCUER,
    });
  }
  const victimMs = ms(start);
  start = process.hrtime.bigint();
  for (let i = 0; i < SUPPLIES; i++) {
    await createSupply({ name: `Supply ${i}`, unit: "box", quantity: i % 50, minStock: 10, updatedBy: RESCUER });
  }
  const supplyMs = ms(start);
  console.log(`  incidents ${incidentMs.toFixed(0)} ms (${(incidentMs / INCIDENTS).toFixed(2)} ms each)`);
  console.log(`  victims   ${victimMs.toFixed(0)} ms (${(victimMs / VICTIMS).toFixed(2)} ms each)`);
  console.log(`  supplies  ${supplyMs.toFixed(0)} ms (${(supplyMs / SUPPLIES).toFixed(2)} ms each)`);

  console.log("\nQuery times (what the screens run):");
  await time("Victims list, newest (100)", 15, () => listVictims({ limit: 100 }));
  await time("Victims list, by priority (100)", 15, () => listVictims({ orderBy: "priority", limit: 100 }));
  await time("Victims list, filter Immediate", 15, () => listVictims({ triagePriority: "IMMEDIATE", orderBy: "priority", limit: 100 }));
  await time("Victims list, search 'son 12'", 15, () => listVictims({ search: "son 12", orderBy: "priority", limit: 100 }));
  await time("Victims of one incident", 15, () => listVictims({ incidentId: incidentIds[1], limit: 100 }));
  await time("Victim counts by priority", 15, () => countVictimsByPriority());
  await time("Incidents list, active first (with counts)", 15, () => listIncidents({ orderBy: "active-first", limit: 100 }));
  await time("Incidents list, search", 15, () => listIncidents({ search: "Area 7", limit: 100 }));
  await time("Incident counts by status", 15, () => countIncidentsByStatus());
  await time("Supplies list (alphabetical)", 15, () => listSupplies({ limit: 100 }));
  await time("Supply stock counts", 15, () => countSupplyStock());
  await time("Dashboard recent activity (3)", 15, () => listRecentRecords(3));
  await time("Alerts refresh", 5, () => refreshAlerts());
  await time("Cloud pending count (nothing synced yet)", 3, () => countPendingChanges("perf-workspace"));

  console.log("\nQuery plans (SCAN = reads the whole table, SEARCH ... USING INDEX = jumps straight to the rows):");
  await plan("Victims newest", "SELECT id FROM victims_casualties ORDER BY created_at DESC, id LIMIT 100");
  await plan(
    "Victims by priority",
    "SELECT id FROM victims_casualties ORDER BY CASE triage_priority WHEN 'IMMEDIATE' THEN 0 WHEN 'URGENT' THEN 1 ELSE 4 END, updated_at DESC, id LIMIT 100",
  );
  await plan("Victims filter Immediate", "SELECT id FROM victims_casualties WHERE triage_priority = 'IMMEDIATE' ORDER BY updated_at DESC LIMIT 100");
  await plan("Victims of one incident", "SELECT id FROM victims_casualties WHERE incident_id = ? ORDER BY created_at DESC LIMIT 100", incidentIds[1]);
  await plan(
    "Incidents active first with victim count",
    "SELECT i.id, (SELECT COUNT(*) FROM victims_casualties v WHERE v.incident_id = i.id) FROM emergency_incidents i ORDER BY CASE i.status WHEN 'CLOSED' THEN 1 ELSE 0 END, i.updated_at DESC, i.id LIMIT 100",
  );
  await plan("Supplies alphabetical", "SELECT id FROM inventory_supplies ORDER BY name COLLATE NOCASE, unit COLLATE NOCASE LIMIT 100");
  await plan(
    "Recent activity",
    "SELECT id FROM (SELECT * FROM (SELECT id, updated_at FROM emergency_incidents ORDER BY updated_at DESC, id LIMIT 3) UNION ALL SELECT * FROM (SELECT id, updated_at FROM victims_casualties ORDER BY updated_at DESC, id LIMIT 3) UNION ALL SELECT * FROM (SELECT id, updated_at FROM inventory_supplies ORDER BY updated_at DESC, id LIMIT 3)) ORDER BY updated_at DESC, id LIMIT 3",
  );
  await plan("Open conflicts", "SELECT id FROM sync_conflicts WHERE status = 'OPEN' ORDER BY detected_at DESC");
  await plan("Last sync", "SELECT finished_at FROM sync_history WHERE status = 'SYNCED' AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
