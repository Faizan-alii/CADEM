import type { ProfileRepository } from "../auth/types";
import { withDatabase, withTransaction } from "./database";
import { DataError, toDataError } from "./errors";
import type { RescuerProfile } from "./types";

// The device owner is a normal row in users_rescuers; device_profile says which one it is.
// The PIN is never here: it lives in SecureStore (see src/security/pinStore.ts).

type ProfileRow = {
  id: string;
  display_name: string;
  role: string | null;
  created_at: string;
  updated_at: string;
};

const SELECT_PROFILE = `
  SELECT r.id, r.display_name, r.role, r.created_at, r.updated_at
  FROM device_profile d
  JOIN users_rescuers r ON r.id = d.rescuer_id
  WHERE d.slot = 1`;

function toProfile(row: ProfileRow): RescuerProfile {
  if (typeof row.id !== "string" || typeof row.display_name !== "string") {
    throw new DataError("invalid-data", "Profile row has an unexpected shape.");
  }
  return {
    id: row.id,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const profileRepository: ProfileRepository = {
  async get() {
    try {
      const row = await withDatabase((db) => db.getFirstAsync<ProfileRow>(SELECT_PROFILE));
      return row ? toProfile(row) : null;
    } catch (error) {
      throw toDataError(error);
    }
  },

  // Both inserts succeed together or neither does. A second device profile is rejected.
  async create(profile) {
    try {
      await withTransaction(async (db) => {
        await db.runAsync(
          "INSERT INTO users_rescuers (id, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
          profile.id,
          profile.displayName,
          profile.role,
          profile.createdAt,
          profile.updatedAt,
        );
        await db.runAsync("INSERT INTO device_profile (slot, rescuer_id) VALUES (1, ?)", profile.id);
      });
    } catch (error) {
      throw toDataError(error);
    }
  },

  // Only name, role and updated time can change. Id and creation time are never touched.
  async update(id, changes) {
    try {
      return await withTransaction(async (db) => {
        const result = await db.runAsync(
          `UPDATE users_rescuers SET display_name = ?, role = ?, updated_at = ?
           WHERE id = ? AND id = (SELECT rescuer_id FROM device_profile WHERE slot = 1)`,
          changes.displayName,
          changes.role,
          changes.updatedAt,
          id,
        );
        if (result.changes !== 1) throw new DataError("not-found", "Profile was not updated.");
        const row = await db.getFirstAsync<ProfileRow>(SELECT_PROFILE);
        if (!row) throw new DataError("invalid-data", "Profile could not be read after the update.");
        return toProfile(row);
      });
    } catch (error) {
      throw toDataError(error);
    }
  },
};
