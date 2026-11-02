// Phase 06: incident form rules, list search/filter/counts, status changes, and linking victims.
import assert from "node:assert/strict";
import test from "node:test";

import { DataError } from "../src/data/errors";
import {
  countIncidentsByStatus,
  createIncident,
  deleteIncident,
  getIncident,
  listIncidents,
  updateIncident,
} from "../src/data/incidentRepository";
import { profileRepository } from "../src/data/profileRepository";
import { getRescuer } from "../src/data/rescuerRepository";
import { createVictim, getVictim, listVictims, setVictimIncident } from "../src/data/victimRepository";
import { validateIncidentForm } from "../src/incidents/incidentForm";

const PHASE = process.env.PHASE ?? "all";
const RESCUER = "rescuer-incidents";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const titles = (list: { title: string }[]) => list.map((i) => i.title);
const code = (expected: string) => (e: unknown) => e instanceof DataError && e.code === expected;

async function ensureRescuer() {
  const now = new Date().toISOString();
  await profileRepository.create({ id: RESCUER, displayName: "Test Rescuer", role: "Medic", createdAt: now, updatedAt: now });
}
const make = (title: string, description?: string) => createIncident({ title, description, reportedBy: RESCUER });
const victim = (label: string | null, incidentId?: string) =>
  createVictim({ label, triagePriority: "URGENT", incidentId: incidentId ?? null, createdBy: RESCUER });

if (PHASE === "all") {
  test("form: title required, trimmed, limits, optional description", () => {
    const ok = validateIncidentForm({ title: "  Flood   at bridge ", description: "  Water rising  " });
    assert.ok(ok.ok);
    if (ok.ok) assert.deepEqual(ok.data, { title: "Flood at bridge", description: "Water rising" });
    const blankDescription = validateIncidentForm({ title: "Fire", description: "   " });
    assert.ok(blankDescription.ok && blankDescription.data.description === null);
    const empty = validateIncidentForm({ title: "   ", description: "" });
    assert.ok(!empty.ok && empty.errors.title);
    const longTitle = validateIncidentForm({ title: "x".repeat(121), description: "" });
    assert.ok(!longTitle.ok && longTitle.errors.title);
    assert.ok(validateIncidentForm({ title: "x".repeat(120), description: "" }).ok);
    const longDescription = validateIncidentForm({ title: "Fire", description: "d".repeat(2001) });
    assert.ok(!longDescription.ok && longDescription.errors.description);
    assert.ok(validateIncidentForm({ title: "Fire", description: "d".repeat(2000) }).ok);
    const both = validateIncidentForm({ title: "", description: "d".repeat(2001) });
    assert.ok(!both.ok && both.errors.title && both.errors.description, "all problems reported together");
  });

  test("empty database: no incidents, zero counts, rescuer lookup", async () => {
    await ensureRescuer();
    assert.deepEqual(await listIncidents(), []);
    assert.deepEqual(await countIncidentsByStatus(), { total: 0, OPEN: 0, IN_PROGRESS: 0, CLOSED: 0 });
    assert.equal((await getRescuer(RESCUER))?.displayName, "Test Rescuer");
    assert.equal(await getRescuer("nobody"), null);
  });

  test("list: search, status filter, both together, ordering, counts and linked-victim counts", async () => {
    const flood = await make("Flood at river bridge", "Water rising fast"); await wait(3);
    const collapse = await make("Building collapse", "Two floors down"); await wait(3);
    const fire = await make("Wildfire 50% area", "Near the hills"); await wait(3);
    await make("under_score camp", undefined); await wait(3);
    await make("O'Brien warehouse", "Gas smell");

    assert.equal((await listIncidents()).length, 5);
    assert.equal((await listIncidents())[0].title, "O'Brien warehouse", "default order is newest first");
    // partial, case-insensitive, trimmed, title or description
    assert.deepEqual(titles(await listIncidents({ search: "flood" })), ["Flood at river bridge"]);
    assert.deepEqual(titles(await listIncidents({ search: "  BRIDGE  " })), ["Flood at river bridge"]);
    assert.deepEqual(titles(await listIncidents({ search: "hills" })), ["Wildfire 50% area"], "matches the description");
    assert.equal((await listIncidents({ search: "   " })).length, 5, "blank search returns everything");
    assert.deepEqual(await listIncidents({ search: "zzz" }), []);
    // % and _ are plain characters
    assert.deepEqual(titles(await listIncidents({ search: "%" })), ["Wildfire 50% area"]);
    assert.deepEqual(titles(await listIncidents({ search: "_" })), ["under_score camp"]);
    assert.deepEqual(titles(await listIncidents({ search: "O'Brien" })), ["O'Brien warehouse"]);
    assert.deepEqual(await listIncidents({ search: "x'; DROP TABLE emergency_incidents; --" }), []);
    assert.equal((await listIncidents()).length, 5, "table still intact");

    // status changes, closing and reopening
    await wait(3);
    const working = await updateIncident(collapse.id, { status: "IN_PROGRESS" });
    assert.equal(working.status, "IN_PROGRESS");
    assert.equal(working.closedAt, null);
    const closed = await updateIncident(fire.id, { status: "CLOSED" });
    assert.ok(closed.closedAt);
    assert.deepEqual(await countIncidentsByStatus(), { total: 5, OPEN: 3, IN_PROGRESS: 1, CLOSED: 1 });
    assert.deepEqual(titles(await listIncidents({ status: "CLOSED" })), ["Wildfire 50% area"]);
    assert.deepEqual(titles(await listIncidents({ status: "IN_PROGRESS" })), ["Building collapse"]);
    assert.equal((await listIncidents({ status: "OPEN" })).length, 3);
    // search and status together
    assert.deepEqual(titles(await listIncidents({ search: "build", status: "IN_PROGRESS" })), ["Building collapse"]);
    assert.deepEqual(await listIncidents({ search: "build", status: "OPEN" }), []);
    assert.deepEqual(titles(await listIncidents({ search: "fire", status: "CLOSED" })), ["Wildfire 50% area"]);
    // active incidents first, closed last; newest update first inside each group
    const activeFirst = await listIncidents({ orderBy: "active-first" });
    assert.equal(activeFirst[activeFirst.length - 1].status, "CLOSED");
    assert.equal(activeFirst[0].title, "Building collapse", "most recently updated active incident first");
    const reopened = await updateIncident(fire.id, { status: "OPEN" });
    assert.equal(reopened.closedAt, null);
    assert.deepEqual(await countIncidentsByStatus(), { total: 5, OPEN: 4, IN_PROGRESS: 1, CLOSED: 0 });
    await assert.rejects(listIncidents({ status: "ACTIVE" as never }), code("invalid-input"));
    await assert.rejects(listIncidents({ limit: 0 }), code("invalid-input"));
    assert.equal((await listIncidents({ limit: 2 })).length, 2);

    // victim counts come from the database
    assert.ok((await listIncidents()).every((i) => i.victimCount === 0));
    const a = await victim("Alpha", flood.id);
    await victim("Beta", flood.id);
    await victim("Gamma");
    const byTitle = Object.fromEntries((await listIncidents()).map((i) => [i.title, i.victimCount]));
    assert.equal(byTitle["Flood at river bridge"], 2);
    assert.equal(byTitle["Building collapse"], 0);
    await setVictimIncident(a.id, null);
    assert.equal((await listIncidents({ search: "flood" }))[0].victimCount, 1);
  });

  test("edit keeps id, creation time and status; update time moves; nothing else changes", async () => {
    const created = await make("Edit me", "first"); await wait(5);
    const edited = await updateIncident(created.id, { title: "Edited title", description: "second" });
    assert.equal(edited.id, created.id);
    assert.equal(edited.createdAt, created.createdAt);
    assert.equal(edited.status, "OPEN");
    assert.notEqual(edited.updatedAt, created.updatedAt);
    assert.deepEqual(await getIncident(created.id), edited);
    assert.equal((await listIncidents({ search: "Edited" })).length, 1, "edit did not create a second record");
    assert.equal((await listIncidents({ search: "Edit me" })).length, 0);
    await assert.rejects(updateIncident(created.id, { title: "   " }), code("invalid-input"));
    assert.deepEqual(await getIncident(created.id), edited, "rejected edit changed nothing");
    await assert.rejects(updateIncident("missing", { title: "x" }), code("not-found"));
  });

  test("linking: link, unlink, invalid references, victims stay unassigned or keep existing", async () => {
    const incident = await make("Link target");
    const other = await make("Other incident");
    const free = await victim("Free victim");
    assert.equal(free.incidentId, null, "a victim needs no incident");
    assert.ok((await listVictims({ unlinked: true })).some((v) => v.id === free.id));

    await wait(5);
    const linked = await setVictimIncident(free.id, incident.id);
    assert.equal(linked.incidentId, incident.id);
    assert.equal(linked.createdAt, free.createdAt);
    assert.equal(linked.createdBy, RESCUER);
    assert.equal(linked.label, free.label);
    assert.notEqual(linked.updatedAt, free.updatedAt);
    assert.deepEqual(await getVictim(free.id), linked);
    assert.ok((await listVictims({ incidentId: incident.id })).some((v) => v.id === free.id));
    assert.ok(!(await listVictims({ unlinked: true })).some((v) => v.id === free.id), "linked victims leave the unassigned list");
    assert.equal((await listVictims({ unlinked: true, search: "free" })).length, 0);

    // invalid references are rejected and change nothing
    const before = await getVictim(free.id);
    await assert.rejects(setVictimIncident(free.id, "no-such-incident"), code("not-found"));
    await assert.rejects(setVictimIncident("no-such-victim", incident.id), code("not-found"));
    assert.deepEqual(await getVictim(free.id), before);

    // moving needs an explicit remove first in the app; the repository can also re-link directly
    const moved = await setVictimIncident(free.id, other.id);
    assert.equal(moved.incidentId, other.id);
    assert.equal((await listVictims({ incidentId: incident.id })).some((v) => v.id === free.id), false);

    // an incident that still has victims cannot be deleted; after unlinking it can
    await assert.rejects(deleteIncident(other.id), code("foreign-key"));
    const unlinked = await setVictimIncident(free.id, null);
    assert.equal(unlinked.incidentId, null);
    assert.equal(await deleteIncident(other.id), true);
    assert.ok(await getVictim(free.id), "the victim record survived");
  });

  test("create victim with an incident: saves the id, null without one, stale or empty id rejected", async () => {
    const incident = await make("Chosen at creation");
    const withLink = await victim("Created with link", incident.id);
    assert.equal(withLink.incidentId, incident.id);
    assert.deepEqual(await getVictim(withLink.id), withLink);
    assert.ok((await listVictims({ incidentId: incident.id })).some((v) => v.id === withLink.id), "shows on the incident");
    assert.equal((await listIncidents({ search: "Chosen at creation" }))[0].victimCount, 1);

    const none = await createVictim({ label: "No link", triagePriority: "DELAYED", incidentId: null, createdBy: RESCUER });
    assert.strictEqual((await getVictim(none.id))?.incidentId, null, "stored as NULL");
    const omitted = await createVictim({ label: "Omitted", triagePriority: "DELAYED", createdBy: RESCUER });
    assert.strictEqual((await getVictim(omitted.id))?.incidentId, null);

    const before = (await listVictims({ limit: 500 })).length;
    await assert.rejects(victim("Stale link", "deleted-incident-id"), code("not-found"));
    await assert.rejects(victim("Empty link", ""), code("not-found"));
    assert.equal((await listVictims({ limit: 500 })).length, before, "rejected create saved nothing");

    // a victim whose incident was deleted before saving is refused
    const doomed = await make("Doomed");
    assert.equal(await deleteIncident(doomed.id), true);
    await assert.rejects(victim("Late link", doomed.id), code("not-found"));
    assert.equal((await listVictims({ search: "Late link" })).length, 0);
  });

  test("closing an incident never deletes or changes its victims", async () => {
    const incident = await make("To be closed");
    const v1 = await victim("Stays one", incident.id);
    const v2 = await victim("Stays two", incident.id);
    const snapshot = [await getVictim(v1.id), await getVictim(v2.id)];
    await wait(3);
    const closed = await updateIncident(incident.id, { status: "CLOSED" });
    assert.equal(closed.status, "CLOSED");
    assert.deepEqual([await getVictim(v1.id), await getVictim(v2.id)], snapshot, "victim records are untouched");
    assert.equal((await listVictims({ incidentId: incident.id })).length, 2);
    assert.equal((await listIncidents({ search: "To be closed" }))[0].victimCount, 2);
    // a closed incident can still be reopened with its victims in place
    const reopened = await updateIncident(incident.id, { status: "OPEN" });
    assert.equal(reopened.closedAt, null);
    assert.equal((await listVictims({ incidentId: incident.id })).length, 2);
  });
}

if (PHASE === "write") {
  test("restart: write an incident with a status change and linked victims", async () => {
    await ensureRescuer();
    const incident = await make("Persisted incident", "kept after restart");
    await updateIncident(incident.id, { status: "IN_PROGRESS" });
    await victim("Linked survivor", incident.id);
    await victim("Unassigned survivor");
  });
}
if (PHASE === "read") {
  test("restart: a new process finds the incident, its status and its links", async () => {
    const list = await listIncidents({ orderBy: "active-first" });
    assert.equal(list.length, 1);
    assert.equal(list[0].title, "Persisted incident");
    assert.equal(list[0].status, "IN_PROGRESS");
    assert.equal(list[0].victimCount, 1);
    assert.deepEqual(await countIncidentsByStatus(), { total: 1, OPEN: 0, IN_PROGRESS: 1, CLOSED: 0 });
    assert.deepEqual((await listVictims({ unlinked: true })).map((v) => v.label), ["Unassigned survivor"]);
    assert.deepEqual((await listVictims({ incidentId: list[0].id })).map((v) => v.label), ["Linked survivor"]);
    assert.equal((await listIncidents({ search: "RESTART" })).length, 1, "description search works after restart");
  });
}
