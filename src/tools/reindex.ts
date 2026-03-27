import { tool } from "@opencode-ai/plugin";
import { deltaSync } from "../indexer/delta";
import type { RuntimeContext } from "../runtime";

export async function executeReindex(runtime: RuntimeContext): Promise<string> {
  runtime.store.db.exec("DELETE FROM chunks_fts;");
  runtime.store.db.exec("DELETE FROM chunk_vec;");
  runtime.store.db.exec("DELETE FROM chunks;");
  runtime.store.db.exec("DELETE FROM files;");
  await runtime.logger.info("tool.reindex", { message: "Forced reindex requested" });
  await deltaSync(runtime.worktree, runtime.store, runtime.embedder, runtime.config, runtime.logger);
  return JSON.stringify(runtime.store.stats());
}

export function createReindexTool(runtime: RuntimeContext) {
  return tool({
    description: "Force a full semantic index rebuild.",
    args: {},
    async execute() {
      return executeReindex(runtime);
    },
  });
}
