export { applyChanges, recordDeletion } from "./applyChanges";
export { getChangesSince, getChangesSinceImpl } from "./getChangesSince";

// strangler-fig re-exports — allows incremental migration
export { remapFk, remapFkFields, remapFkArray } from './fkRemap';
export { hasBudgetGrant, loadOwnerOrGranteeChanges } from './grants';
export { TABLE_MAP, type TableName, TABLES, SERVER_WRITE_ONLY_TABLES, type SyncTableStrategy, TABLE_SYNC_STRATEGY } from './strategies';
export { bumpWatermark, watch } from './watermark';
