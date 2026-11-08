// Runs the database and auth tests with Node's built-in test runner (Node 22.13 or newer).
// esbuild (a dev dependency) bundles each test file; no shell, no npx, so it behaves the same
// on Windows and Linux. Usage: npm run test:db
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build as esbuild } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = join(root, ".tests-build");
rmSync(buildDir, { recursive: true, force: true });
mkdirSync(buildDir, { recursive: true });

// The real expo modules only exist on the phone, so the tests swap in stand-ins.
const alias = {
  "expo-sqlite": join(root, "tests", "fakes", "expoSqlite.ts"),
  "expo-crypto": join(root, "tests", "fakes", "expoCrypto.ts"),
  "expo-secure-store": join(root, "tests", "fakes", "expoSecureStore.ts"),
};

async function bundle(name) {
  const outfile = join(buildDir, `${name}.cjs`);
  await esbuild({
    entryPoints: [join(root, "tests", `${name}.test.ts`)],
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["node:sqlite"],
    alias,
    outfile,
    logLevel: "warning",
  });
  return outfile;
}

// The cloud SQL tests run on PGlite (a real PostgreSQL in WebAssembly), which is an ES module, so they are bundled as ESM
// and the package itself stays external.
async function bundleEsm(name) {
  const outfile = join(buildDir, `${name}.mjs`);
  await esbuild({
    entryPoints: [join(root, "tests", `${name}.test.ts`)],
    bundle: true,
    platform: "node",
    format: "esm",
    external: ["@electric-sql/pglite"],
    outfile,
    logLevel: "warning",
  });
  return outfile;
}

// One "phone" for the two-device tests: the whole data and sync layer, bundled twice so each copy has its own state and database.
async function bundleDevice(name) {
  const outfile = join(buildDir, `${name}.cjs`);
  await esbuild({
    entryPoints: [join(root, "tests", "device", "entry.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["node:sqlite"],
    alias,
    outfile,
    logLevel: "warning",
  });
  return outfile;
}

let failed = 0;
function node(label, file, env = {}) {
  const result = spawnSync(process.execPath, ["--no-warnings", "--test", file], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  const out = `${result.stdout}${result.stderr}`;
  const pass = /# pass (\d+)/.exec(out)?.[1] ?? "0";
  const fail = /# fail (\d+)/.exec(out)?.[1] ?? "?";
  const ok = result.status === 0;
  if (!ok) {
    failed += 1;
    console.log(out);
  }
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}  (${pass} passed, ${fail} failed)`);
  return out;
}

const database = await bundle("database");
const migration = await bundle("migration");
const auth = await bundle("auth");
const victims = await bundle("victims");
const incidents = await bundle("incidents");
const inventory = await bundle("inventory");
const sync = await bundle("sync");
const tcp = await bundle("tcp");
const dashboard = await bundle("dashboard");
const audit = await bundle("audit");
const security = await bundle("security");
const alerts = await bundle("alerts");
const reports = await bundle("reports");
const backup = await bundle("backup");
const cloudUnits = await bundle("cloud.units");
const cloudSql = await bundleEsm("cloud.sql");
const cloudSync = await bundleEsm("cloud.sync");
const twoDevices = await bundle("twodevices");
const deviceA = await bundleDevice("deviceA");
const deviceB = await bundleDevice("deviceB");
const dbFile = (name) => {
  const file = join(buildDir, `${name}.db`);
  rmSync(file, { force: true });
  return file;
};

node("database: schema, constraints, repositories, transactions, offline", database);
node("auth: Phase 03 rules and integration on the new database", auth);

node("victims: form rules, search, filters, order, counts, edits", victims);

const victimRestart = dbFile("victims-restart");
node("victims: restart write (process 1)", victims, { PHASE: "write", TEST_DB_FILE: victimRestart });
node("victims: restart read, search and counts (process 2)", victims, { PHASE: "read", TEST_DB_FILE: victimRestart });

node("incidents: form rules, search, filters, counts, status, edits, linking", incidents);

const incidentRestart = dbFile("incidents-restart");
node("incidents: restart write (process 1)", incidents, { PHASE: "write", TEST_DB_FILE: incidentRestart });
node("incidents: restart read, status and links (process 2)", incidents, { PHASE: "read", TEST_DB_FILE: incidentRestart });

node("inventory: form rules, low stock, search, create, edit, duplicates", inventory);

const inventoryRestart = dbFile("inventory-restart");
node("inventory: restart write (process 1)", inventory, { PHASE: "write", TEST_DB_FILE: inventoryRestart });
node("inventory: restart read (process 2)", inventory, { PHASE: "read", TEST_DB_FILE: inventoryRestart });

node("sync: engine, protocol, encryption, sessions", sync);
node("tcp: transport adapter over real sockets", tcp);
node("dashboard: overview numbers, recent activity, sync status, links", dashboard);
node("audit: events, atomicity, append-only, history, imported events", audit);
const auditRestart = dbFile("audit-restart");
node("audit: restart write (process 1)", audit, { PHASE: "write", TEST_DB_FILE: auditRestart });
node("audit: restart read (process 2)", audit, { PHASE: "read", TEST_DB_FILE: auditRestart });
node("security: auto-lock timing and saved setting", security);
node("alerts: detection, dedup, acknowledge, resolve, history", alerts);
const alertRestart = dbFile("alerts-restart");
node("alerts: restart write (process 1)", alerts, { PHASE: "write", TEST_DB_FILE: alertRestart });
node("alerts: restart read (process 2)", alerts, { PHASE: "read", TEST_DB_FILE: alertRestart });
node("reports: dates, summaries, CSV, PDF source, large data", reports);
node("backup: encrypted file, integrity, restore, rollback, identity, large data", backup);
node("cloud units: key safety, session storage, Wi-Fi-only rule, retry, saved choices", cloudUnits);
node("cloud SQL: tables, row security, push/pull functions on real PostgreSQL (PGlite)", cloudSql);
node("two devices: two-way sync between two separate databases", twoDevices, { DEVICE_A: deviceA, DEVICE_B: deviceB });
const cloudDeviceA = await bundleDevice("cloudDeviceA");
const cloudDeviceB = await bundleDevice("cloudDeviceB");
node("cloud sync: two phones and a real PostgreSQL, upload, download, conflicts, retries", cloudSync, { DEVICE_A: cloudDeviceA, DEVICE_B: cloudDeviceB });

const restart = dbFile("restart");
const written = node("restart: write records (process 1)", database, { PHASE: "write", TEST_DB_FILE: restart });
const objects = /SCHEMA_OBJECTS=(\[.*\])/.exec(written)?.[1] ?? "[]";
node("restart: read records in a new process (process 2)", database, {
  PHASE: "read",
  TEST_DB_FILE: restart,
  EXPECTED_OBJECTS: objects,
});

node("migration: shipped migration 1 is unchanged", migration);
const upgrade = dbFile("upgrade");
node("migration: seed a Phase 03 database with a profile", migration, { PHASE: "seed-profile", TEST_DB_FILE: upgrade });
node("migration: upgrade 1 to 2 keeps the profile", migration, { PHASE: "migrate-profile", TEST_DB_FILE: upgrade });
node("migration: reopen after upgrade changes nothing", migration, { PHASE: "migrate-again", TEST_DB_FILE: upgrade });
const v3 = dbFile("v3");
node("migration: seed a version 3 database with victims", migration, { PHASE: "seed-v3", TEST_DB_FILE: v3 });
node("migration: upgrade 3 to 4 keeps every victim and adds MISSING and area", migration, { PHASE: "migrate-v3", TEST_DB_FILE: v3 });
const empty = dbFile("empty");
node("migration: seed a Phase 03 database without a profile", migration, { PHASE: "seed-empty", TEST_DB_FILE: empty });
node("migration: upgrade with no profile", migration, { PHASE: "migrate-empty", TEST_DB_FILE: empty });
const bad = dbFile("bad");
node("migration: seed a database with a malformed profile", migration, { PHASE: "seed-bad", TEST_DB_FILE: bad });
node("migration: a failing upgrade is rolled back and reported", migration, { PHASE: "migrate-bad", TEST_DB_FILE: bad });

rmSync(buildDir, { recursive: true, force: true });
console.log(failed === 0 ? "\nAll database tests passed." : `\n${failed} test step(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
