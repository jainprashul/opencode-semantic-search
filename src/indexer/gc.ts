import fs from "node:fs";
import type { SemanticStore } from "../store/sqlite";

export function garbageCollectDeletedFiles(store: SemanticStore): void {
  const rows = store.db.query("SELECT path FROM files").all() as Array<{ path: string }>;
  for (const row of rows) {
    if (fs.existsSync(row.path)) continue;
    store.db.query("DELETE FROM files WHERE path = ?").run(row.path);
  }
}
