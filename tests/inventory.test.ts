// Phase 07: inventory form rules, low-stock rule, search, create, edit, duplicates, restart.
import assert from "node:assert/strict";
import test from "node:test";

import { DataError } from "../src/data/errors";
import { createSupply, getSupply, listSupplies, updateSupply } from "../src/data/inventoryRepository";
import { isLowStock } from "../src/data/models";
import { profileRepository } from "../src/data/profileRepository";
import { getRescuer } from "../src/data/rescuerRepository";
import { supplySaveFailureMessage, validateSupplyForm } from "../src/inventory/supplyForm";

const PHASE = process.env.PHASE ?? "all";
const RESCUER = "rescuer-inventory";
const code = (expected: string) => (e: unknown) => e instanceof DataError && e.code === expected;
const names = (list: { name: string }[]) => list.map((s) => s.name);

async function ensureRescuer() {
  const now = new Date().toISOString();
  await profileRepository.create({ id: RESCUER, displayName: "Test Rescuer", role: "Medic", createdAt: now, updatedAt: now });
}
const make = (name: string, unit: string, quantity: number, minStock: number) =>
  createSupply({ name, unit, quantity, minStock, updatedBy: RESCUER });

if (PHASE === "all") {
  test("form: required fields, trimming, whole non-negative numbers, nothing silently becomes zero", () => {
    const ok = validateSupplyForm({ name: "  Water   bottles ", unit: "  pack ", quantityText: " 12 ", minStockText: "0" });
    assert.ok(ok.ok);
    if (ok.ok) assert.deepEqual(ok.data, { name: "Water bottles", unit: "pack", quantity: 12, minStock: 0 });

    const blank = validateSupplyForm({ name: "   ", unit: "", quantityText: "1", minStockText: "1" });
    assert.ok(!blank.ok && blank.errors.name && blank.errors.unit, "blank name and unit rejected together");

    for (const bad of ["", "  ", "abc", "-5", "1.5", "1e3", "12a", "1000001", "99999999"]) {
      const quantity = validateSupplyForm({ name: "A", unit: "b", quantityText: bad, minStockText: "1" });
      assert.ok(!quantity.ok && quantity.errors.quantity, `quantity "${bad}" rejected`);
      const minimum = validateSupplyForm({ name: "A", unit: "b", quantityText: "1", minStockText: bad });
      assert.ok(!minimum.ok && minimum.errors.minStock, `minimum "${bad}" rejected`);
    }
    assert.ok(validateSupplyForm({ name: "A", unit: "b", quantityText: "1000000", minStockText: "0" }).ok, "upper limit allowed");
    assert.ok(!validateSupplyForm({ name: "x".repeat(81), unit: "b", quantityText: "1", minStockText: "1" }).ok);
    assert.ok(!validateSupplyForm({ name: "A", unit: "u".repeat(21), quantityText: "1", minStockText: "1" }).ok);
  });

  test("low stock rule: at or below the minimum is low, above is not", () => {
    assert.equal(isLowStock({ quantity: 4, minStock: 5 }), true);
    assert.equal(isLowStock({ quantity: 5, minStock: 5 }), true, "equal counts as low");
    assert.equal(isLowStock({ quantity: 6, minStock: 5 }), false);
    assert.equal(isLowStock({ quantity: 0, minStock: 0 }), true);
    assert.equal(isLowStock({ quantity: 1, minStock: 0 }), false);
  });

  test("empty database: no supplies, missing id gives null", async () => {
    await ensureRescuer();
    assert.deepEqual(await listSupplies(), []);
    assert.equal(await getSupply("missing"), null);
    assert.equal((await getRescuer(RESCUER))?.displayName, "Test Rescuer");
  });

  test("create, read, list, search", async () => {
    const bandages = await make("Bandages", "box", 20, 5);
    await make("Water bottles", "pack", 3, 10);
    await make("Wildfire 50% mask", "box", 8, 8);
    await make("under_score kit", "set", 1, 0);

    assert.deepEqual(await getSupply(bandages.id), bandages, "saved values read back unchanged");
    assert.equal(bandages.updatedBy, RESCUER);
    assert.deepEqual(names(await listSupplies()), ["Bandages", "under_score kit", "Water bottles", "Wildfire 50% mask"]);
    assert.deepEqual(names(await listSupplies({ search: "BAND" })), ["Bandages"], "partial and case-insensitive");
    assert.deepEqual(names(await listSupplies({ search: "  water  " })), ["Water bottles"], "spaces at the ends ignored");
    assert.equal((await listSupplies({ search: "   " })).length, 4, "blank search returns everything");
    assert.deepEqual(await listSupplies({ search: "zzz" }), []);
    assert.deepEqual(names(await listSupplies({ search: "%" })), ["Wildfire 50% mask"]);
    assert.deepEqual(names(await listSupplies({ search: "_" })), ["under_score kit"]);
    assert.deepEqual(await listSupplies({ search: "x'; DROP TABLE inventory_supplies; --" }), []);
    assert.equal((await listSupplies()).length, 4, "table still intact");

    const lowNames = (await listSupplies()).filter(isLowStock).map((s) => s.name);
    assert.deepEqual(lowNames, ["Water bottles", "Wildfire 50% mask"], "20 > 5 and 1 > 0 are not low; 3 <= 10 and 8 <= 8 are");
  });

  test("invalid input is rejected and saves nothing", async () => {
    const before = (await listSupplies()).length;
    await assert.rejects(createSupply({ name: "  ", unit: "box", quantity: 1, minStock: 1 }), code("invalid-input"));
    await assert.rejects(createSupply({ name: "A", unit: " ", quantity: 1, minStock: 1 }), code("invalid-input"));
    await assert.rejects(createSupply({ name: "A", unit: "box", quantity: -1, minStock: 1 }), code("invalid-input"));
    await assert.rejects(createSupply({ name: "A", unit: "box", quantity: 1.5, minStock: 1 }), code("invalid-input"));
    await assert.rejects(createSupply({ name: "A", unit: "box", quantity: Number.NaN, minStock: 1 }), code("invalid-input"));
    await assert.rejects(createSupply({ name: "A", unit: "box", quantity: 1, minStock: -1 }), code("invalid-input"));
    assert.equal((await listSupplies()).length, before);
  });

  test("duplicate name and unit is refused, not merged; same name with another unit is allowed", async () => {
    const original = await make("Gloves", "box", 10, 2);
    await assert.rejects(make("gloves", "BOX", 99, 1), code("unique"), "case-insensitive duplicate");
    assert.deepEqual(await getSupply(original.id), original, "the existing record was not touched");
    assert.equal((await listSupplies({ search: "gloves" })).length, 1);
    await make("Gloves", "pair", 4, 1);
    assert.equal((await listSupplies({ search: "gloves" })).length, 2);
    const message = supplySaveFailureMessage(new DataError("unique", "x"), "save");
    assert.match(message, /already exists/);
  });

  test("edit updates the same record: id kept, no duplicate, update time and updater move", async () => {
    const created = await make("Edit me", "kit", 5, 2);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const edited = await updateSupply(created.id, { name: "Edited", unit: "bag", quantity: 1, minStock: 3, updatedBy: RESCUER });
    assert.equal(edited.id, created.id);
    assert.notEqual(edited.updatedAt, created.updatedAt);
    assert.deepEqual(await getSupply(created.id), edited);
    assert.equal((await listSupplies({ search: "Edit" })).length, 1, "no second record");
    assert.equal((await listSupplies({ search: "Edit me" })).length, 0);
    assert.equal(isLowStock(edited), true, "1 <= 3 after the edit");

    const before = await getSupply(created.id);
    await assert.rejects(updateSupply(created.id, { quantity: -1 }), code("invalid-input"));
    await assert.rejects(updateSupply(created.id, { name: "   " }), code("invalid-input"));
    assert.deepEqual(await getSupply(created.id), before, "rejected edit changed nothing");

    // renaming onto another item's name and unit is refused
    await make("Taken", "bag", 1, 1);
    await assert.rejects(updateSupply(created.id, { name: "taken" }), code("unique"));
    assert.deepEqual(await getSupply(created.id), before);

    // a missing item is handled safely
    await assert.rejects(updateSupply("missing", { quantity: 1 }), code("not-found"));
    assert.match(supplySaveFailureMessage(new DataError("not-found", "x"), "update"), /no longer exists/);
  });
}

if (PHASE === "write") {
  test("restart: write supplies, then edit one", async () => {
    await ensureRescuer();
    await make("Persisted gauze", "roll", 30, 10);
    const second = await make("Persisted saline", "bag", 2, 5);
    await updateSupply(second.id, { quantity: 9 });
  });
}
if (PHASE === "read") {
  test("restart: a new process finds the supplies and the edit", async () => {
    const list = await listSupplies();
    assert.deepEqual(names(list), ["Persisted gauze", "Persisted saline"]);
    assert.equal(list[1].quantity, 9, "edit survived");
    assert.deepEqual(list.map(isLowStock), [false, false]);
    assert.equal((await listSupplies({ search: "SALINE" })).length, 1);
  });
}
