// Runs the speed check in tests/perf.bench.ts on a temporary test database file (deleted afterwards).
// Not part of npm run test:db. Usage: node tests/perf.mjs
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build as esbuild } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = join(root, ".tests-build");
mkdirSync(buildDir, { recursive: true });
const outfile = join(buildDir, "perf.cjs");

await esbuild({
  entryPoints: [join(root, "tests", "perf.bench.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["node:sqlite"],
  alias: {
    "expo-sqlite": join(root, "tests", "fakes", "expoSqlite.ts"),
    "expo-crypto": join(root, "tests", "fakes", "expoCrypto.ts"),
    "expo-secure-store": join(root, "tests", "fakes", "expoSecureStore.ts"),
  },
  outfile,
  logLevel: "warning",
});

const dbFile = join(tmpdir(), `cadem-perf-${Date.now()}.db`);
const result = spawnSync(process.execPath, ["--no-warnings", outfile], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, TEST_DB_FILE: dbFile },
});
for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(dbFile + suffix, { force: true });
process.exit(result.status ?? 1);
