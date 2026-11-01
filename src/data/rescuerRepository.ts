import { withDatabase } from "./database";
import { DataError, toDataError } from "./errors";
import type { Rescuer } from "./models";

type RescuerRow = { id: string; display_name: string; role: string | null; created_at: string; updated_at: string };

// Looks up a rescuer record, for example to show who reported an incident.
export async function getRescuer(id: string): Promise<Rescuer | null> {
  try {
    const row = await withDatabase((db) =>
      db.getFirstAsync<RescuerRow>(
        "SELECT id, display_name, role, created_at, updated_at FROM users_rescuers WHERE id = ?",
        id,
      ),
    );
    if (!row) return null;
    if (typeof row.display_name !== "string") throw new DataError("invalid-data", "Rescuer row has an unexpected shape.");
    return { id: row.id, displayName: row.display_name, role: row.role, createdAt: row.created_at, updatedAt: row.updated_at };
  } catch (error) {
    throw toDataError(error);
  }
}
