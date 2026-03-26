import type { SemanticStore } from "../store/sqlite";

export function markSyncStarted(store: SemanticStore): void {
  store.setSyncState("sync_in_progress", "true");
}

export function markSyncCompleted(store: SemanticStore): void {
  store.setSyncState("sync_in_progress", "false");
  store.setSyncState("last_sync", new Date().toISOString());
}

export function isSyncInProgress(store: SemanticStore): boolean {
  return store.getSyncState("sync_in_progress") === "true";
}
