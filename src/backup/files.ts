import * as DocumentPicker from "expo-document-picker";
import Constants from "expo-constants";
import { getRandomBytes } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { buildBackupPayload } from "../data/backupRepository";
import { BACKUP_FILE_EXTENSION, MAX_BACKUP_FILE_CHARS, encryptBackup } from "./format";

// The phone side of backup: writing the encrypted file to the app's private cache, handing it to Android's share sheet,
// and reading a file the user picked. None of this needs internet. (Not testable on a PC; the database and encryption
// parts it uses are.)

const FOLDER = "cadem-backups";

function folder(): Directory {
  const dir = new Directory(Paths.cache, FOLDER);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z").replace("T", "-");
}

export type CreateResult = { ok: true; fileName: string; shared: boolean } | { ok: false; message: string };

export async function createBackupFile(password: string): Promise<CreateResult> {
  let step = "reading records";
  try {
    const now = new Date();
    const payload = await buildBackupPayload(Constants.expoConfig?.version ?? "unknown", now);
    step = "encrypting";
    const text = await encryptBackup(payload, password, getRandomBytes);
    step = "saving the file";
    const dir = folder();
    for (const entry of dir.list()) {
      try {
        entry.delete(); // only the newest backup file is kept in the app's cache
      } catch {
        // a file in use is removed next time
      }
    }
    const fileName = `cadem-backup-${stamp(now)}.${BACKUP_FILE_EXTENSION}`;
    const file = new File(dir, fileName);
    file.create({ overwrite: true });
    file.write(text);
    step = "opening the share sheet";
    if (!(await Sharing.isAvailableAsync())) return { ok: true, fileName, shared: false };
    await Sharing.shareAsync(file.uri, { mimeType: "application/octet-stream", dialogTitle: "Save or share your CADEM backup" });
    return { ok: true, fileName, shared: true };
  } catch (error) {
    const text = error instanceof Error ? error.message : "unknown error";
    return { ok: false, message: `The backup could not be created (${step}: ${text.slice(0, 120)}).` };
  }
}

// Expo Go only lets a project read files inside its own folders, and the picker's copy can land outside them, which makes
// File.text() fail with "Missing READ permission". A plain fetch of the file:// address has no such rule, so it goes first;
// File.text() is the fallback.
async function readPickedText(uri: string): Promise<string> {
  try {
    const response = await fetch(uri);
    return await response.text();
  } catch {
    return await new File(uri).text();
  }
}

export type PickResult = { ok: true; name: string; text: string } | { ok: false; cancelled: boolean; message: string };

// Lets the user choose a backup file anywhere on the phone. The file is copied into the app's cache and read as text.
export async function pickBackupFile(): Promise<PickResult> {
  try {
    const result = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true, multiple: false });
    if (result.canceled || result.assets.length === 0) return { ok: false, cancelled: true, message: "" };
    const asset = result.assets[0];
    if (typeof asset.size === "number" && asset.size > MAX_BACKUP_FILE_CHARS) {
      return { ok: false, cancelled: false, message: "This file is too large to be a CADEM backup." };
    }
    const text = await readPickedText(asset.uri);
    return { ok: true, name: asset.name, text };
  } catch (error) {
    const text = error instanceof Error ? error.message : "unknown error";
    return { ok: false, cancelled: false, message: `The file could not be read (${text.slice(0, 120)}).` };
  }
}
