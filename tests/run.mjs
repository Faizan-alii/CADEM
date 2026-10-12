// Runs the database and auth tests with Node's built-in test runner (Node 22.13 or newer).
// esbuild is fetched on demand with npx (needs internet once); it is not a project dependency.
// Usage: npm run test:db
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const build = join(root, ".tests-build");
rmSync(build, { recursive: true, force: true });
mkdirSync(build, { recursive: true });

const aliases = [
  `--alias:expo-sqlite=${join(root, "tests/fakes/expoSqlite.ts")}`,
  `--alias:expo-crypto=${join(root, "tests/fakes/expoCrypto.ts")}`,
  `--alias:expo-secure-store=${join(root, "tests/fakes/expoSecureStore.ts")}`,
];
const shell = process.platform === "win32";

function bundle(name) {
  const out = join(build, `${name}.mjs`);
  const result = spawnSync(
    "npx",
    ["--yes", "esbuild", join(root, `tests/${name}.test.ts`), "--bundle", "--platform=node", "--format=esm",
      "--external:node:sqlite", "--banner:js=import{createRequire as __cr}from'module';const require=__cr(import.meta.url);const __dirname=new URL('.',import.meta.url).pathname;",
      ...aliases, `--outfile=${out}`, "--log-level=warning"],
    { cwd: root, stdio: "inherit", shell },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
  return out;
}

let failed = 0;
function node(label, file, env = {}) {
  const result = spawnSync(process.execPath, ["--no-warnings", "--test", file], {
    cwd: root, encoding: "utf8", env: { ...process.env, ...env },
  });
  const out = `${result.stdout}${result.stderr}`;
  const pass = /# pass (\d+)/.exec(out)?.[1] ?? "0";
  const fail = /# fail (\d+)/.exec(out)?.[1] ?? "?";
  const ok = result.status === 0;
  if (!ok) { failed += 1; console.log(out); }
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}  (${pass} passed, ${fail} failed)`);
  return out;
}

const database = bundle("database");
const migration = bundle("migration");
const auth = bundle("auth");
const dbFile = (name) => { const f = join(build, `${name}.db`); rmSync(f, { force: true }); return f; };

node("database: schema, constraints, repositories, transactions, offline", database);
node("auth: Phase 03 rules and integration on the new database", auth);

const restart = dbFile("restart");
const written = node("restart: write records (process 1)", database, { PHASE: "write", TEST_DB_FILE: restart });
const objects = /SCHEMA_OBJECTS=(\[.*\])/.exec(written)?.[1] ?? "[]";
node("restart: read records in a new process (process 2)", database, { PHASE: "read", TEST_DB_FILE: restart, EXPECTED_OBJECTS: objects });

node("migration: shipped migration 1 is unchanged", migration);
const upgrade = dbFile("upgrade");
node("migration: seed a Phase 03 database with a profile", migration, { PHASE: "seed-profile", TEST_DB_FILE: upgrade });
node("migration: upgrade 1 to 2 keeps the profile", migration, { PHASE: "migrate-profile", TEST_DB_FILE: upgrade });
node("migration: reopen after upgrade changes nothing", migration, { PHASE: "migrate-again", TEST_DB_FILE: upgrade });
const empty = dbFile("empty");
node("migration: seed a Phase 03 database without a profile", migration, { PHASE: "seed-empty", TEST_DB_FILE: empty });
node("migration: upgrade with no profile", migration, { PHASE: "migrate-empty", TEST_DB_FILE: empty });
const bad = dbFile("bad");
node("migration: seed a database with a malformed profile", migration, { PHASE: "seed-bad", TEST_DB_FILE: bad });
node("migration: a failing upgrade is rolled back and reported", migration, { PHASE: "migrate-bad", TEST_DB_FILE: bad });

rmSync(build, { recursive: true, force: true });
console.log(failed === 0 ? "\nAll database tests passed." : `\n${failed} test step(s) FAILED.`);
process.exit(failed === 0 ? 0 : 1);
