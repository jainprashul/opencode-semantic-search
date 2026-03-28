import type { ToolContext } from "@opencode-ai/plugin";
import { tool } from "@opencode-ai/plugin";
import { deltaSync } from "../indexer/delta";
import { applyDeltaProgress, type RuntimeContext } from "../runtime";
import { showIndexingCompleteToast } from "../tui_toast";

const metadataPollMs = 400;

export async function executeReindex(
  runtime: RuntimeContext,
  ctx: Pick<ToolContext, "metadata">
): Promise<string> {
  ctx.metadata({ title: "reindex", metadata: { phase: "clearing_index_tables" } });
  runtime.store.db.exec("DELETE FROM chunks_fts;");
  runtime.store.db.exec("DELETE FROM chunk_vec;");
  runtime.store.db.exec("DELETE FROM chunks;");
  runtime.store.db.exec("DELETE FROM files;");
  await runtime.logger.info("tool.reindex", { message: "Forced reindex requested" });
  const reindexStartedAt = Date.now();

  const tick = (): void => {
    const p = runtime.indexingProgress;
    ctx.metadata({
      title: "reindex",
      metadata: {
        phase: p.phase,
        file: p.label,
        progress: p.total > 0 ? `${p.current}/${p.total}` : undefined,
      },
    });
  };
  tick();
  const interval = setInterval(tick, metadataPollMs);
  try {
    await deltaSync(runtime.worktree, runtime.store, runtime.embedder, runtime.config, {
      logger: runtime.logger,
      onProgress: (update) => applyDeltaProgress(runtime, update, "reindex"),
    });
  } finally {
    clearInterval(interval);
  }
  const stats = runtime.store.stats();
  ctx.metadata({
    title: "reindex",
    metadata: {
      phase: "complete",
      files_indexed: stats.files,
      chunks: stats.chunks,
      last_sync: stats.lastSync,
    },
  });
  void showIndexingCompleteToast(runtime, {
    title: "Reindex complete",
    files: stats.files,
    chunks: stats.chunks,
    elapsedMs: Date.now() - reindexStartedAt,
    failedFiles: runtime.indexingProgress.failedFiles,
    flavor: "reindex",
  });
  return JSON.stringify(stats);
}

export function createReindexTool(runtime: RuntimeContext) {
  return tool({
    description: "Force a full semantic index rebuild.",
    args: {},
    async execute(_args, toolCtx) {
      return executeReindex(runtime, toolCtx);
    },
  });
}
