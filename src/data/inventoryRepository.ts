import { recordChange, recordCreated } from "./auditRepository";
import { withDatabase, withTransaction } from "./database";
import { DataError, toDataError } from "./errors";
import { newId, nowUtc } from "./ids";
import { SUPPLY_LIMITS, type Supply } from "./models";
import { SEARCH_MAX, clampLimit, likePattern, requireText, requireWholeNumber } from "./validation";

type SupplyRow = {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  min_stock: number;
  updated_by: string | null;
  updated_at: string;
};

const COLUMNS = "id, name, quantity, unit, min_stock, updated_by, updated_at";
const NAME_MAX = SUPPLY_LIMITS.nameMax;
const UNIT_MAX = SUPPLY_LIMITS.unitMax;
const QUANTITY_MAX = SUPPLY_LIMITS.quantityMax;

function toSupply(row: SupplyRow): Supply {
  if (typeof row.quantity !== "number" || typeof row.min_stock !== "number") {
    throw new DataError("invalid-data", "Supply row has an unexpected shape.");
  }
  return {
    id: row.id,
    name: row.name,
    quantity: row.quantity,
    unit: row.unit,
    minStock: row.min_stock,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export type NewSupply = { name: string; quantity: number; unit: string; minStock?: number; updatedBy?: string | null };
export type SupplyChanges = Partial<NewSupply>;

export async function createSupply(input: NewSupply): Promise<Supply> {
  try {
    const supply: Supply = {
      id: newId(),
      name: requireText(input.name, "Name", NAME_MAX),
      quantity: requireWholeNumber(input.quantity, "Quantity", 0, QUANTITY_MAX),
      unit: requireText(input.unit, "Unit", UNIT_MAX),
      minStock: requireWholeNumber(input.minStock ?? 0, "Minimum stock", 0, QUANTITY_MAX),
      updatedBy: input.updatedBy ?? null,
      updatedAt: nowUtc(),
    };
    await withTransaction(async (db) => {
      await db.runAsync(
        `INSERT INTO inventory_supplies (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        supply.id,
        supply.name,
        supply.quantity,
        supply.unit,
        supply.minStock,
        supply.updatedBy,
        supply.updatedAt,
      );
      await recordCreated(db, "SUPPLY", supply.id, { quantity: supply.quantity, min_stock: supply.minStock });
    });
    return supply;
  } catch (error) {
    throw toDataError(error);
  }
}

export async function getSupply(id: string): Promise<Supply | null> {
  try {
    const row = await withDatabase((db) =>
      db.getFirstAsync<SupplyRow>(`SELECT ${COLUMNS} FROM inventory_supplies WHERE id = ?`, id),
    );
    return row ? toSupply(row) : null;
  } catch (error) {
    throw toDataError(error);
  }
}

// Alphabetical. Default limit 100, maximum 500.
// search: partial, case-insensitive (ASCII) match on the name; spaces at both ends are ignored.
export async function listSupplies(options: { search?: string; limit?: number } = {}): Promise<Supply[]> {
  try {
    const limit = clampLimit(options.limit);
    const term = (options.search ?? "").trim().slice(0, SEARCH_MAX);
    const pattern = term.length > 0 ? likePattern(term) : null;
    const rows = await withDatabase((db) =>
      db.getAllAsync<SupplyRow>(
        `SELECT ${COLUMNS} FROM inventory_supplies
         WHERE (? IS NULL OR name LIKE ? ESCAPE '\\')
         ORDER BY name COLLATE NOCASE, unit COLLATE NOCASE LIMIT ?`,
        pattern,
        pattern,
        limit,
      ),
    );
    return rows.map(toSupply);
  } catch (error) {
    throw toDataError(error);
  }
}

// Sets the supplied fields and refreshes the updated time. Quantities are whole units, never negative.
export async function updateSupply(id: string, changes: SupplyChanges): Promise<Supply> {
  try {
    return await withTransaction(async (db) => {
      const row = await db.getFirstAsync<SupplyRow>(`SELECT ${COLUMNS} FROM inventory_supplies WHERE id = ?`, id);
      if (!row) throw new DataError("not-found", "Supply not found.");
      const current = toSupply(row);
      const next: Supply = {
        ...current,
        name: changes.name === undefined ? current.name : requireText(changes.name, "Name", NAME_MAX),
        quantity:
          changes.quantity === undefined
            ? current.quantity
            : requireWholeNumber(changes.quantity, "Quantity", 0, QUANTITY_MAX),
        unit: changes.unit === undefined ? current.unit : requireText(changes.unit, "Unit", UNIT_MAX),
        minStock:
          changes.minStock === undefined
            ? current.minStock
            : requireWholeNumber(changes.minStock, "Minimum stock", 0, QUANTITY_MAX),
        updatedBy: changes.updatedBy === undefined ? current.updatedBy : changes.updatedBy,
        updatedAt: nowUtc(),
      };
      await db.runAsync(
        `UPDATE inventory_supplies SET name = ?, quantity = ?, unit = ?, min_stock = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
        next.name,
        next.quantity,
        next.unit,
        next.minStock,
        next.updatedBy,
        next.updatedAt,
        id,
      );
      await recordChange(
        db,
        "SUPPLY",
        id,
        { name: current.name, unit: current.unit, quantity: current.quantity, min_stock: current.minStock },
        { name: next.name, unit: next.unit, quantity: next.quantity, min_stock: next.minStock },
      );
      return next;
    });
  } catch (error) {
    throw toDataError(error);
  }
}

// For test clean-up only; no screen calls this.
export async function deleteSupply(id: string): Promise<boolean> {
  try {
    const result = await withDatabase((db) => db.runAsync("DELETE FROM inventory_supplies WHERE id = ?", id));
    return result.changes === 1;
  } catch (error) {
    throw toDataError(error);
  }
}
