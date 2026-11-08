// Phase 15: the CADEM cloud SQL (tables, row security, functions) on a REAL PostgreSQL engine (PGlite) with a stand-in for
// Supabase's auth. Local test only: nothing here talks to a Supabase project.
import assert from "node:assert/strict";
import test from "node:test";

import { createCloud, type Cloud } from "./cloud/pgHarness";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const hash = (n: number) => n.toString(16).padStart(64, "0");
const TS = "2026-11-07T10:00:00.000Z";

const rescuer = (id: string) => ({ id, displayName: "R " + id, role: null, createdAt: TS, updatedAt: TS });
const incident = (id: string, by: string, title = "Flood") => ({ id, title, description: null, status: "OPEN", reportedBy: by, createdAt: TS, updatedAt: TS, closedAt: null });
const victim = (id: string, by: string, incidentId: string | null, triage = "URGENT") => ({ id, incidentId, label: null, ageYears: null, triagePriority: triage, status: "REGISTERED", notes: null, createdBy: by, createdAt: TS, updatedAt: TS });
const change = (type: string, data: { id: string; [k: string]: unknown }, h: number, base: number | null = null) => ({ type, id: data.id, baseHash: base === null ? null : hash(base), hash: hash(h), data });

type Result = { type: string; id: string; status: string; reason?: string; hash?: string; seq?: number; current?: { hash: string; data: Record<string, unknown> } };

let cloud: Cloud;
let wsA = "";
let wsB = "";

const push = async (user: string | null, ws: string, changes: unknown[], device = "device-1") => (await cloud.rpc(user, "cadem_push_changes", [ws, device, changes])) as Result[];
const pull = async (user: string | null, ws: string, after: number, limit = 100) =>
  (await cloud.rpc(user, "cadem_pull_changes", [ws, after, limit])) as { records: { type: string; id: string; hash: string; seq: number }[]; hasMore: boolean; lastSeq: number | null };
const denied = (promise: Promise<unknown>, pattern: RegExp) => assert.rejects(promise, pattern);

test("setup: two accounts, one workspace each", async () => {
  cloud = await createCloud();
  await cloud.addUser(A);
  await cloud.addUser(B);
  wsA = (await cloud.rpc(A, "cadem_ensure_workspace", [])) as string;
  wsB = (await cloud.rpc(B, "cadem_ensure_workspace", [])) as string;
  assert.notEqual(wsA, wsB);
  // calling it again returns the same workspace, never a second one
  assert.equal(await cloud.rpc(A, "cadem_ensure_workspace", []), wsA);
  assert.deepEqual((await cloud.db.query("select count(*)::int as n from public.workspaces where owner_id = $1", [A])).rows[0], { n: 1 });
});

test("signed-out callers (role anon, or no user id) get nothing", async () => {
  await denied(cloud.rpc(null, "cadem_ensure_workspace", []), /permission denied/);
  await denied(cloud.rpc(null, "cadem_pull_changes", [wsA, 0, 10]), /permission denied/);
  await denied(cloud.rpc(null, "cadem_push_changes", [wsA, "d", []]), /permission denied/);
  await denied(cloud.as(null, (db) => db.query("select * from public.cloud_records")), /permission denied/);
  await denied(cloud.as(null, (db) => db.query("select * from public.workspaces")), /permission denied/);
});

test("another account cannot read, write, count or pull a workspace that is not theirs", async () => {
  await push(A, wsA, [change("RESCUER", rescuer("r1"), 1)]);
  // B sees none of A's rows through the table, whatever the query
  const seen = await cloud.as(B, (db) => db.query("select * from public.cloud_records"));
  assert.equal(seen.rows.length, 0);
  const wsSeen = await cloud.as(B, (db) => db.query("select id from public.workspaces"));
  assert.deepEqual(wsSeen.rows.map((r) => (r as { id: string }).id), [wsB]);
  // B cannot use A's workspace id in any function
  await denied(push(B, wsA, [change("RESCUER", rescuer("evil"), 2)]), /no access to this workspace/);
  await denied(pull(B, wsA, 0), /no access to this workspace/);
  await denied(cloud.rpc(B, "cadem_workspace_summary", [wsA]), /no access to this workspace/);
  await denied(cloud.rpc(B, "cadem_push_audit", [wsA, "d", []]), /no access to this workspace/);
  await denied(cloud.rpc(B, "cadem_pull_audit", [wsA, 0, 10]), /no access to this workspace/);
  // nothing was written under A's workspace
  assert.equal((await pull(A, wsA, 0)).records.length, 1);
});

test("nobody can write to the tables directly, not even their own workspace", async () => {
  const row = `insert into public.cloud_records (workspace_id, record_type, record_id, data, content_hash, last_device_id, updated_by) values ('${wsA}', 'RESCUER', 'direct', '{"id":"direct"}', '${hash(9)}', 'd', '${A}')`;
  await denied(cloud.as(A, (db) => db.exec(row)), /permission denied/);
  await denied(cloud.as(A, (db) => db.exec("update public.cloud_records set data = '{\"id\":\"r1\",\"x\":1}' where record_id = 'r1'")), /permission denied/);
  await denied(cloud.as(A, (db) => db.exec("delete from public.cloud_records")), /permission denied/);
  await denied(cloud.as(A, (db) => db.exec(`insert into public.workspace_members (workspace_id, user_id) values ('${wsB}', '${A}')`)), /permission denied/);
  await denied(cloud.as(A, (db) => db.exec(`update public.workspaces set owner_id = '${B}' where id = '${wsA}'`)), /permission denied/);
  await denied(cloud.as(A, (db) => db.exec(`insert into public.workspaces (name, owner_id) values ('x', '${A}')`)), /permission denied/);
  await denied(cloud.as(A, (db) => db.exec("delete from public.cloud_audit_events")), /permission denied/);
});

test("every table has row security switched on and forced", async () => {
  const rows = await cloud.db.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
    "select relname, relrowsecurity, relforcerowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'",
  );
  assert.equal(rows.rows.length, 4);
  for (const row of rows.rows) {
    assert.equal(row.relrowsecurity, true, row.relname);
    assert.equal(row.relforcerowsecurity, true, row.relname);
  }
});

test("push: new records are accepted, a retry is 'unchanged', parents must exist first", async () => {
  // victim before its incident and rescuer exist: refused, nothing stored
  const early = await push(A, wsA, [change("VICTIM", victim("v1", "r1", "i1"), 10)]);
  assert.deepEqual(early.map((r) => [r.status, r.reason]), [["rejected", "missing-parent"]]);

  const first = await push(A, wsA, [change("INCIDENT", incident("i1", "r1"), 11), change("VICTIM", victim("v1", "r1", "i1"), 12), change("VICTIM", victim("v2", "r1", null), 13)]);
  assert.deepEqual(first.map((r) => r.status), ["accepted", "accepted", "accepted"]);

  const again = await push(A, wsA, [change("INCIDENT", incident("i1", "r1"), 11), change("VICTIM", victim("v1", "r1", "i1"), 12)]);
  assert.deepEqual(again.map((r) => r.status), ["unchanged", "unchanged"]);
  const all = await pull(A, wsA, 0);
  assert.equal(all.records.length, 4); // r1, i1, v1, v2: no duplicates
  // a supply naming a rescuer that is not there is refused; one with no rescuer is fine
  assert.equal((await push(A, wsA, [change("SUPPLY", { id: "s1", name: "Water", quantity: 5, unit: "bottle", minStock: 7, updatedBy: "ghost", updatedAt: TS } as never, 20)]))[0].reason, "missing-parent");
  assert.equal((await push(A, wsA, [change("SUPPLY", { id: "s2", name: "Rice", quantity: 5, unit: "kg", minStock: 1, updatedBy: null, updatedAt: TS } as never, 21)]))[0].status, "accepted");
});

test("push: an update of the version the phone agreed on is accepted; a stale one is a conflict and overwrites nothing", async () => {
  const updated = victim("v1", "r1", "i1", "IMMEDIATE");
  const ok = await push(A, wsA, [change("VICTIM", updated, 30, 12)]); // base = the hash the cloud holds
  assert.equal(ok[0].status, "accepted");

  // a second phone still believes the old version (base 12): the cloud changed since, so this must NOT win
  const stale = await push(A, wsA, [change("VICTIM", victim("v1", "r1", "i1", "DELAYED"), 31, 12)], "device-2");
  assert.equal(stale[0].status, "conflict");
  assert.equal(stale[0].current?.hash, hash(30));
  assert.equal((stale[0].current?.data as { triagePriority: string }).triagePriority, "IMMEDIATE");
  // no base at all for an existing record is also a conflict (never a blind overwrite)
  assert.equal((await push(A, wsA, [change("VICTIM", victim("v1", "r1", "i1", "DELAYED"), 32)], "device-3"))[0].status, "conflict");
  const stored = await cloud.as(A, (db) => db.query<{ data: { triagePriority: string }; content_hash: string }>("select data, content_hash from public.cloud_records where record_id = 'v1'"));
  assert.equal(stored.rows[0].data.triagePriority, "IMMEDIATE");
  assert.equal(stored.rows[0].content_hash, hash(30));
});

test("push: invalid changes are rejected, valid ones in the same call still go through", async () => {
  const mixed = await push(A, wsA, [
    { type: "VICTIM", id: "bad1", baseHash: null, hash: "not-a-hash", data: { id: "bad1" } },
    { type: "ALIEN", id: "bad2", baseHash: null, hash: hash(40), data: { id: "bad2" } },
    { type: "RESCUER", id: "bad3", baseHash: null, hash: hash(41), data: { id: "different" } },
    { type: "INCIDENT", id: "bad4", baseHash: null, hash: hash(42), data: { id: "bad4" } }, // no reportedBy
    change("RESCUER", rescuer("r2"), 43),
  ]);
  assert.deepEqual(mixed.map((r) => r.status), ["rejected", "rejected", "rejected", "rejected", "accepted"]);
  await denied(push(A, wsA, { not: "an array" } as never), /invalid change list/);
  await denied(push(A, wsA, Array.from({ length: 201 }, (_, i) => change("RESCUER", rescuer("x" + i), 1000 + i))), /invalid change list/);
});

test("pull: pages in order, nothing skipped, cursor moves forward, an empty page is empty", async () => {
  const everything = await pull(A, wsA, 0, 200);
  const seqs = everything.records.map((r) => r.seq);
  assert.deepEqual(seqs, [...seqs].sort((x, y) => x - y));
  assert.equal(new Set(seqs).size, seqs.length);

  const collected: string[] = [];
  let cursor = 0;
  for (let guard = 0; guard < 20; guard += 1) {
    const page = await pull(A, wsA, cursor, 2);
    assert.ok(page.records.length <= 2);
    collected.push(...page.records.map((r) => `${r.type}:${r.id}`));
    if (page.lastSeq !== null) cursor = page.lastSeq;
    if (!page.hasMore) break;
  }
  assert.deepEqual(collected, everything.records.map((r) => `${r.type}:${r.id}`));
  const empty = await pull(A, wsA, cursor, 2);
  assert.deepEqual([empty.records.length, empty.hasMore], [0, false]);
  // an update moves the record to the end of the feed, so a phone that already read it learns of the change
  await push(A, wsA, [change("RESCUER", { ...rescuer("r2"), displayName: "Renamed" }, 50, 43)]);
  const after = await pull(A, wsA, cursor, 10);
  assert.deepEqual(after.records.map((r) => r.id), ["r2"]);
});

test("summary counts what is in the workspace, and only for its members", async () => {
  const s = (await cloud.rpc(A, "cadem_workspace_summary", [wsA])) as Record<string, number>;
  assert.deepEqual([s.rescuers, s.incidents, s.victims, s.supplies], [2, 1, 2, 1]);
  const empty = (await cloud.rpc(B, "cadem_workspace_summary", [wsB])) as Record<string, number>;
  assert.deepEqual([empty.rescuers, empty.incidents, empty.victims, empty.supplies, empty.auditEvents], [0, 0, 0, 0, 0]);
});

test("audit events: stored once, duplicates ignored, bad ones rejected, cannot be edited or removed", async () => {
  const event = (id: string) => ({ id, entityType: "VICTIM", entityId: "v1", action: "TRIAGE_CHANGED", changesJson: '{"triage_priority":{"from":"URGENT","to":"IMMEDIATE"}}', actorId: "r1", deviceId: "device-1", createdAt: TS });
  const first = (await cloud.rpc(A, "cadem_push_audit", [wsA, "device-1", [event("e1"), event("e2")]])) as Record<string, number>;
  assert.deepEqual([first.inserted, first.duplicates, first.rejected], [2, 0, 0]);
  const retry = (await cloud.rpc(A, "cadem_push_audit", [wsA, "device-1", [event("e1"), event("e3"), { ...event("e4"), action: "DELETED" }, { ...event("e5"), createdAt: "yesterday" }]])) as Record<string, number>;
  assert.deepEqual([retry.inserted, retry.duplicates, retry.rejected], [1, 1, 2]);
  const page = (await cloud.rpc(A, "cadem_pull_audit", [wsA, 0, 2])) as { events: { id: string; seq: number }[]; hasMore: boolean; lastSeq: number };
  assert.deepEqual([page.events.length, page.hasMore], [2, true]);
  const rest = (await cloud.rpc(A, "cadem_pull_audit", [wsA, page.lastSeq, 10])) as { events: { id: string }[]; hasMore: boolean };
  assert.deepEqual(rest.events.map((e) => e.id), ["e3"]);
  // even the database owner cannot change or delete an event
  await assert.rejects(cloud.db.exec("update public.cloud_audit_events set action = 'CREATED'"), /cannot be changed or removed/);
  await assert.rejects(cloud.db.exec("delete from public.cloud_audit_events"), /cannot be changed or removed/);
});

test("a second account's workspace is separate: same record ids do not collide or leak", async () => {
  await push(B, wsB, [change("RESCUER", rescuer("r1"), 77)]); // same id "r1" as account A's rescuer
  assert.equal((await pull(B, wsB, 0)).records.length, 1);
  assert.equal((await pull(A, wsA, 0)).records.find((r) => r.id === "r1")?.hash, hash(1));
});
