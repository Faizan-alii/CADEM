// Phase 05: victim form rules and the repository's search, filter, order and count features.
import assert from "node:assert/strict";
import test from "node:test";

import { withDatabase } from "../src/data/database";
import { DataError } from "../src/data/errors";
import { profileRepository } from "../src/data/profileRepository";
import {
  countVictimsByPriority,
  createVictim,
  deleteVictim,
  getVictim,
  listVictims,
  updateVictim,
} from "../src/data/victimRepository";
import { type VictimFormValues, validateVictimForm } from "../src/victims/victimForm";

const PHASE = process.env.PHASE ?? "all";
const RESCUER = "rescuer-victims";
const code = (expected: string) => (e: unknown) => e instanceof DataError && e.code === expected;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const blank: VictimFormValues = { label: "Ali Khan", ageText: "", area: "", triagePriority: "URGENT", status: "REGISTERED", notes: "" };
const labels = (list: { label: string | null }[]) => list.map((v) => v.label);

async function ensureRescuer() {
  const now = new Date().toISOString();
  await profileRepository.create({ id: RESCUER, displayName: "Test Rescuer", role: null, createdAt: now, updatedAt: now });
}

if (PHASE === "all") {
  test("form: required fields, trimming, age and notes limits", () => {
    const ok = validateVictimForm({ ...blank, label: "  Unknown   male  ", ageText: " 34 ", notes: "  note  " });
    assert.ok(ok.ok);
    if (ok.ok) assert.deepEqual(ok.data, { label: "Unknown male", ageYears: 34, area: null, triagePriority: "URGENT", status: "REGISTERED", notes: "note" });
    const noAge = validateVictimForm(blank);
    assert.ok(noAge.ok && noAge.data.ageYears === null && noAge.data.notes === null);
    const zero = validateVictimForm({ ...blank, ageText: "0" });
    assert.ok(zero.ok && zero.data.ageYears === 0);

    const empty = validateVictimForm({ ...blank, label: "   " });
    assert.ok(!empty.ok && empty.errors.label);
    const long = validateVictimForm({ ...blank, label: "x".repeat(81) });
    assert.ok(!long.ok && long.errors.label);
    for (const age of ["abc", "12a", "-1", "1.5", "121", "1000"]) {
      const bad = validateVictimForm({ ...blank, ageText: age });
      assert.ok(!bad.ok && bad.errors.age, `age ${age} should be rejected`);
    }
    const noPriority = validateVictimForm({ ...blank, triagePriority: null });
    assert.ok(!noPriority.ok && noPriority.errors.triagePriority, "priority must be chosen");
    const longNotes = validateVictimForm({ ...blank, notes: "n".repeat(501) });
    assert.ok(!longNotes.ok && longNotes.errors.notes);
    const maxNotes = validateVictimForm({ ...blank, notes: "n".repeat(500) });
    assert.ok(maxNotes.ok);
    const dead = validateVictimForm({ ...blank, triagePriority: "DECEASED", status: "IN_CARE" });
    assert.ok(!dead.ok && dead.errors.status);
    const several = validateVictimForm({ ...blank, label: "", ageText: "x", triagePriority: null });
    assert.ok(!several.ok && several.errors.label && several.errors.age && several.errors.triagePriority, "all problems reported together");
  });

  test("form: area is optional, trimmed and limited; MISSING can only be Registered or Closed", () => {
    const withArea = validateVictimForm({ ...blank, area: "  Block   C,  Camp 2 " });
    assert.ok(withArea.ok && withArea.data.area === "Block C, Camp 2");
    const noArea = validateVictimForm({ ...blank, area: "   " });
    assert.ok(noArea.ok && noArea.data.area === null, "an empty area is saved as nothing, not as an empty string");
    assert.ok(validateVictimForm({ ...blank, area: "a".repeat(80) }).ok);
    const tooLong = validateVictimForm({ ...blank, area: "a".repeat(81) });
    assert.ok(!tooLong.ok && tooLong.errors.area);

    const missing = validateVictimForm({ ...blank, triagePriority: "MISSING", status: "REGISTERED" });
    assert.ok(missing.ok && missing.data.triagePriority === "MISSING");
    assert.ok(validateVictimForm({ ...blank, triagePriority: "MISSING", status: "CLOSED" }).ok);
    for (const status of ["IN_CARE", "TRANSFERRED"] as const) {
      const bad = validateVictimForm({ ...blank, triagePriority: "MISSING", status });
      assert.ok(!bad.ok && bad.errors.status, `MISSING with ${status} is refused`);
    }
    assert.ok(validateVictimForm({ ...blank, triagePriority: "URGENT", status: "IN_CARE" }).ok, "other priorities are not affected");
  });

  test("a priority is never chosen for the user (no default, no inference)", () => {
    const result = validateVictimForm({ ...blank, label: "Child, 4 years", ageText: "4", notes: "severe bleeding", triagePriority: null });
    assert.ok(!result.ok && result.errors.triagePriority);
  });

  test("repository: empty database gives empty list and zero counts", async () => {
    await ensureRescuer();
    assert.deepEqual(await listVictims(), []);
    assert.deepEqual(await countVictimsByPriority(), { total: 0, IMMEDIATE: 0, URGENT: 0, DELAYED: 0, MISSING: 0, DECEASED: 0 });
  });

  test("repository: search, priority filter, combination, ordering and counts use real data", async () => {
    const make = (label: string | null, triagePriority: "IMMEDIATE" | "URGENT" | "DELAYED" | "DECEASED", status?: "REGISTERED" | "CLOSED") =>
      createVictim({ label, triagePriority, status, createdBy: RESCUER });
    const khan = await make("Ali Khan", "URGENT"); await wait(3);
    await make("Alina", "IMMEDIATE"); await wait(3);
    await make("Bilal", "DELAYED"); await wait(3);
    await make("50% sure", "DELAYED"); await wait(3);
    await make("under_score", "IMMEDIATE"); await wait(3);
    await make("O'Brien", "DECEASED", "CLOSED"); await wait(3);
    await make(null, "URGENT");

    assert.equal((await listVictims()).length, 7);
    // partial, case-insensitive, whitespace ignored
    assert.deepEqual(labels(await listVictims({ search: "ali", orderBy: "newest" })).sort(), ["Ali Khan", "Alina"]);
    assert.deepEqual(labels(await listVictims({ search: "   ALI   " })).sort(), ["Ali Khan", "Alina"]);
    assert.deepEqual(labels(await listVictims({ search: "khan" })), ["Ali Khan"]);
    assert.equal((await listVictims({ search: "   " })).length, 7, "blank search returns everything");
    assert.deepEqual(await listVictims({ search: "zzz" }), []);
    // % and _ are plain characters, not wildcards
    assert.deepEqual(labels(await listVictims({ search: "%" })), ["50% sure"]);
    assert.deepEqual(labels(await listVictims({ search: "_" })), ["under_score"]);
    assert.deepEqual(labels(await listVictims({ search: "50%" })), ["50% sure"]);
    // quotes and SQL text are only text
    assert.deepEqual(labels(await listVictims({ search: "O'Brien" })), ["O'Brien"]);
    assert.deepEqual(await listVictims({ search: "x'; DROP TABLE victims_casualties; --" }), []);
    assert.equal((await listVictims()).length, 7, "table still intact");
    // priority filter and combined filter
    assert.equal((await listVictims({ triagePriority: "IMMEDIATE" })).length, 2);
    assert.equal((await listVictims({ triagePriority: "DECEASED" })).length, 1);
    assert.deepEqual(labels(await listVictims({ search: "ali", triagePriority: "URGENT" })), ["Ali Khan"]);
    assert.deepEqual(await listVictims({ search: "ali", triagePriority: "DECEASED" }), []);
    // records without a label are listed but never matched by a text search
    assert.equal((await listVictims({ triagePriority: "URGENT" })).length, 2);
    assert.equal((await listVictims({ search: "a", triagePriority: "URGENT" })).every((v) => v.label !== null), true);
    // order: priority groups first, newest update first inside a group
    const byPriority = await listVictims({ orderBy: "priority" });
    assert.deepEqual(byPriority.map((v) => v.triagePriority), ["IMMEDIATE", "IMMEDIATE", "URGENT", "URGENT", "DELAYED", "DELAYED", "DECEASED"]);
    assert.deepEqual(labels(byPriority.slice(0, 2)), ["under_score", "Alina"], "newest first inside a group");
    // default order is newest first
    assert.equal((await listVictims())[0].label, null);
    // limit
    assert.equal((await listVictims({ limit: 3 })).length, 3);
    await assert.rejects(listVictims({ limit: 0 }), (e: unknown) => e instanceof DataError && e.code === "invalid-input");
    await assert.rejects(listVictims({ triagePriority: "CRITICAL" as never }), (e: unknown) => e instanceof DataError && e.code === "invalid-input");

    // counts come from the database and follow changes
    assert.deepEqual(await countVictimsByPriority(), { total: 7, IMMEDIATE: 2, URGENT: 2, DELAYED: 2, MISSING: 0, DECEASED: 1 });
    await updateVictim(khan.id, { triagePriority: "IMMEDIATE" });
    assert.deepEqual(await countVictimsByPriority(), { total: 7, IMMEDIATE: 3, URGENT: 1, DELAYED: 2, MISSING: 0, DECEASED: 1 });
    assert.equal(await deleteVictim(khan.id), true);
    assert.equal((await countVictimsByPriority()).total, 6);
  });

  test("edit keeps id, creation time and creator; update time moves; failures change nothing", async () => {
    const created = await createVictim({ label: "Edit me", triagePriority: "DELAYED", createdBy: RESCUER });
    await wait(5);
    const edited = await updateVictim(created.id, { label: "Edited", ageYears: 41, triagePriority: "URGENT", status: "IN_CARE", notes: "calm" });
    assert.equal(edited.id, created.id);
    assert.equal(edited.createdAt, created.createdAt);
    assert.equal(edited.createdBy, RESCUER);
    assert.notEqual(edited.updatedAt, created.updatedAt);
    assert.deepEqual(await getVictim(created.id), edited);
    // triage and status are independent: changing one does not change the other
    const triageOnly = await updateVictim(created.id, { triagePriority: "DECEASED", status: "CLOSED" });
    assert.equal(triageOnly.status, "CLOSED");
    const statusOnly = await updateVictim(created.id, { status: "TRANSFERRED" });
    assert.equal(statusOnly.triagePriority, "DECEASED");
    // rejected edits leave the record exactly as it was
    const before = await getVictim(created.id);
    await assert.rejects(updateVictim(created.id, { status: "IN_CARE" }), (e: unknown) => e instanceof DataError && e.code === "invalid-input");
    await assert.rejects(updateVictim(created.id, { ageYears: 500 }), (e: unknown) => e instanceof DataError && e.code === "invalid-input");
    assert.deepEqual(await getVictim(created.id), before);
    await assert.rejects(updateVictim("missing", { notes: "x" }), (e: unknown) => e instanceof DataError && e.code === "not-found");
    assert.equal(await getVictim("missing"), null);
  });

  test("victims need no incident and stay owned by the rescuer", async () => {
    const loose = await createVictim({ label: "No incident", triagePriority: "DELAYED", createdBy: RESCUER });
    assert.equal(loose.incidentId, null);
    const rows = await withDatabase((db) => db.getAllAsync<{ incident_id: string | null }>("SELECT incident_id FROM victims_casualties WHERE id = ?", loose.id));
    assert.equal(rows[0].incident_id, null);
  });

  test("repository: area and MISSING are stored, searched, filtered, counted and ordered", async () => {
    const m = await createVictim({ label: "Missing Child", ageYears: 6, area: "  Camp 2, tent row 4 ", triagePriority: "MISSING", createdBy: RESCUER });
    assert.equal(m.area, "Camp 2, tent row 4");
    assert.equal(m.triagePriority, "MISSING");
    assert.equal(m.status, "REGISTERED");
    assert.deepEqual(await getVictim(m.id), m);
    const plain = await createVictim({ label: "No area", triagePriority: "DELAYED", createdBy: RESCUER });
    assert.strictEqual(plain.area, null, "no area is stored as NULL");
    const blankArea = await createVictim({ label: "Blank area", area: "   ", triagePriority: "DELAYED", createdBy: RESCUER });
    await assert.rejects(createVictim({ label: "Long area", area: "a".repeat(81), triagePriority: "DELAYED", createdBy: RESCUER }), code("invalid-input"));

    assert.deepEqual(labels(await listVictims({ triagePriority: "MISSING" })), ["Missing Child"]);
    assert.equal((await countVictimsByPriority()).MISSING, 1);
    const byPriority = await listVictims({ orderBy: "priority" });
    const order = byPriority.map((v) => v.triagePriority);
    assert.ok(order.indexOf("MISSING") > order.lastIndexOf("DELAYED"), "MISSING comes after DELAYED in the priority order");
    const dead = await createVictim({ label: "Dead for order", triagePriority: "DECEASED", status: "CLOSED", createdBy: RESCUER });
    const order2 = (await listVictims({ orderBy: "priority" })).map((v) => v.triagePriority);
    assert.ok(order2.indexOf("MISSING") < order2.indexOf("DECEASED"), "MISSING comes before DECEASED");
    await deleteVictim(dead.id);

    // MISSING is never in care or transferred: refused when created, and when changed later
    await assert.rejects(createVictim({ label: "X", triagePriority: "MISSING", status: "IN_CARE", createdBy: RESCUER }), code("invalid-input"));
    await assert.rejects(updateVictim(m.id, { status: "TRANSFERRED" }), code("invalid-input"));
    const found = await updateVictim(m.id, { triagePriority: "URGENT", status: "IN_CARE" });
    assert.equal(found.triagePriority, "URGENT", "when the person is found the triage priority is changed to a real category");
    assert.equal(found.area, "Camp 2, tent row 4", "the area is kept");

    // area can be changed and cleared; other fields stay
    const moved = await updateVictim(m.id, { area: "Hospital gate" });
    assert.equal(moved.area, "Hospital gate");
    assert.equal(moved.label, "Missing Child");
    const cleared = await updateVictim(m.id, { area: null });
    assert.strictEqual(cleared.area, null);
    await assert.rejects(updateVictim(m.id, { area: "a".repeat(81) }), code("invalid-input"));
    await deleteVictim(m.id);
    await deleteVictim(plain.id);
    assert.strictEqual(blankArea.area, null);
    await deleteVictim(blankArea.id);
  });
}

if (PHASE === "write") {
  test("restart: write victims", async () => {
    await ensureRescuer();
    await createVictim({ label: "Survivor One", ageYears: 30, triagePriority: "IMMEDIATE", notes: "kept", createdBy: RESCUER });
    await createVictim({ label: "Survivor Two", triagePriority: "DELAYED", createdBy: RESCUER });
  });
}
if (PHASE === "read") {
  test("restart: a new process finds, searches and counts the saved victims", async () => {
    const all = await listVictims({ orderBy: "priority" });
    assert.deepEqual(labels(all), ["Survivor One", "Survivor Two"]);
    assert.equal(all[0].ageYears, 30);
    assert.equal(all[0].notes, "kept");
    assert.deepEqual(labels(await listVictims({ search: "two" })), ["Survivor Two"]);
    assert.deepEqual(await countVictimsByPriority(), { total: 2, IMMEDIATE: 1, URGENT: 0, DELAYED: 1, MISSING: 0, DECEASED: 0 });
  });
}
