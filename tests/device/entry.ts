// One "phone" for the two-device tests: the whole data and sync layer behind one import. tests/run.mjs bundles this file
// twice into two separate files, so each copy has its own module state and its own in-memory SQLite database.
export { withDatabase, getDatabaseStatus } from "../../src/data/database";
export { profileRepository } from "../../src/data/profileRepository";
export { createIncident, getIncident, listIncidents, updateIncident } from "../../src/data/incidentRepository";
export { createVictim, getVictim, listVictims, updateVictim } from "../../src/data/victimRepository";
export { createSupply, getSupply, listSupplies, updateSupply } from "../../src/data/inventoryRepository";
export { getOrCreateDeviceId, listOpenConflicts, readBaselines, readLocalRecords, getSyncRun } from "../../src/data/syncRepository";
export { planImport, readSnapshot, readLocalState, runImport, resolveConflict } from "../../src/sync/importer";
export { SyncSession, parseQr } from "../../src/sync/session";
