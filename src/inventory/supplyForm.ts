import { toDataError } from "../data/errors";
import { SUPPLY_LIMITS } from "../data/models";

// What the form holds while the user types: everything is text.
export type SupplyFormValues = { name: string; unit: string; quantityText: string; minStockText: string };
export type SupplyFormErrors = Partial<Record<"name" | "unit" | "quantity" | "minStock", string>>;
export type SupplyFormData = { name: string; unit: string; quantity: number; minStock: number };
export type SupplyFormResult = { ok: true; data: SupplyFormData } | { ok: false; errors: SupplyFormErrors };

// Whole numbers only (the database stores whole units). Nothing invalid is turned into zero.
function readCount(text: string, label: string): { value: number } | { error: string } {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { error: `Enter the ${label}. Use 0 if there is none.` };
  if (!/^[0-9]{1,7}$/.test(trimmed)) return { error: `The ${label} must be a whole number, for example 12.` };
  const value = Number(trimmed);
  if (value > SUPPLY_LIMITS.quantityMax) {
    return { error: `The ${label} can be ${SUPPLY_LIMITS.quantityMax} at most.` };
  }
  return { value };
}

export function validateSupplyForm(values: SupplyFormValues): SupplyFormResult {
  const errors: SupplyFormErrors = {};

  const name = values.name.trim().replace(/\s+/g, " ");
  if (name.length === 0) errors.name = "Enter the supply name.";
  else if (name.length > SUPPLY_LIMITS.nameMax) errors.name = `Use ${SUPPLY_LIMITS.nameMax} characters or fewer.`;

  const unit = values.unit.trim().replace(/\s+/g, " ");
  if (unit.length === 0) errors.unit = "Enter the unit, for example box or bottle.";
  else if (unit.length > SUPPLY_LIMITS.unitMax) errors.unit = `Use ${SUPPLY_LIMITS.unitMax} characters or fewer.`;

  const quantity = readCount(values.quantityText, "quantity");
  if ("error" in quantity) errors.quantity = quantity.error;
  const minStock = readCount(values.minStockText, "minimum stock");
  if ("error" in minStock) errors.minStock = minStock.error;

  if ("error" in quantity || "error" in minStock || Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, data: { name, unit, quantity: quantity.value, minStock: minStock.value } };
}

// Message for a failed save. A duplicate name and unit is explained; nothing is merged or overwritten.
export function supplySaveFailureMessage(problem: unknown, action: "save" | "update"): string {
  const code = toDataError(problem).code;
  if (code === "unique") {
    return "A supply with this name and unit already exists. Change the name or unit, or edit the existing item.";
  }
  if (code === "not-found") return "This supply no longer exists on this phone. Nothing was saved.";
  return action === "save"
    ? "The supply could not be saved. Nothing was changed. Please try again."
    : "The changes could not be saved. The supply was not changed. Please try again.";
}
