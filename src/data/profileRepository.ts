import type { ProfileRepository } from "../auth/types";
import { getDatabase } from "./database";
import { SQL } from "./schema";
import type { RescuerProfile } from "./types";

type ProfileRow = {
  id: string;
  display_name: string;
  role: string | null;
  created_at: string;
  updated_at: string;
};

function toProfile(row: ProfileRow): RescuerProfile {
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
    const db = await getDatabase();
    const row = await db.getFirstAsync<ProfileRow>(SQL.getProfile);
    return row ? toProfile(row) : null;
  },

  async create(profile) {
    const db = await getDatabase();
    await db.runAsync(
      SQL.insertProfile,
      profile.id,
      profile.displayName,
      profile.role,
      profile.createdAt,
      profile.updatedAt,
    );
  },

  async update(id, changes) {
    const db = await getDatabase();
    const result = await db.runAsync(
      SQL.updateProfile,
      changes.displayName,
      changes.role,
      changes.updatedAt,
      id,
    );
    if (result.changes !== 1) {
      throw new Error("Profile was not updated.");
    }
    const row = await db.getFirstAsync<ProfileRow>(SQL.getProfile);
    if (!row) {
      throw new Error("Profile could not be read after the update.");
    }
    return toProfile(row);
  },
};
