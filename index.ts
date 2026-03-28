import type { Plugin } from "@opencode-ai/plugin";
import { loadConfig } from "./src/config";
import { deltaSync } from "./src/indexer/delta";
import { indexSingleFile } from "./src/indexer/incremental";
import { createLogger } from "./src/logger";
import { applyDeltaProgress, clearIndexingProgress, createRuntime, setIncrementalIndexingProgress } from "./src/runtime";
import { showIndexingCompleteToast } from "./src/tui_toast";
import { createDiagnosticBundleTool } from "./src/tools/diagnostic_bundle";
import { createIndexStatusTool } from "./src/tools/index_status";
import { createReindexTool } from "./src/tools/reindex";
import { createSemanticSearchTool } from "./src/tools/semantic_search";
import { createSmartGrepTool } from "./src/tools/smart_grep";

async function runLockedIndexing(runtime: Awaited<ReturnType<typeof createRuntime>>, operation: () => Promise<void>): Promise<void> {
  if (runtime.indexingLock) {
    await runtime.logger.debug("indexing", { message: "Skipped because indexing lock is active" });
    return;
  }
  runtime.indexingLock = true;
  try {
    await operation();
  } finally {
    runtime.indexingLock = false;
  }
}

export const OpenCodeSemanticSearchPlugin: Plugin = async ({ client, worktree, directory }) => {
  const config = await loadConfig(worktree);
  const logger = createLogger({
    enabled: config.logging.enabled,
    level: config.logging.level,
    verbosePaths: config.logging.verbose_paths ?? [],
    logFile: config.logging.log_file,
    client
  });
  const runtime = await createRuntime(worktree, config, logger);
  runtime.opencodeClient = client;
  runtime.projectDirectory = directory;

  await logger.info("plugin", {
    message: "Plugin initialized",
    extra: {
      provider: runtime.config.embedding.provider,
      model: runtime.config.embedding.model
    }
  });

  return {
    tool: {
      semantic_search: createSemanticSearchTool(runtime),
      index_status: createIndexStatusTool(runtime),
      reindex: createReindexTool(runtime),
      grep: createSmartGrepTool(runtime),
      diagnostic_bundle: createDiagnosticBundleTool(runtime),
    },
    event: async ({ event }) => {
      if (event.type === "session.created") {
        const startedAt = Date.now();
        await runtime.logger.info("session.created", { message: "Delta sync started" });
        await runLockedIndexing(runtime, async () => {
          await deltaSync(worktree, runtime.store, runtime.embedder, runtime.config, {
            logger: runtime.logger,
            onProgress: (update) => applyDeltaProgress(runtime, update, "background"),
          });
        });
        const elapsedMs = Date.now() - startedAt;
        const statsAfterSync = runtime.store.stats();
        await runtime.logger.info("session.created", {
          message: "Delta sync finished",
          extra: { elapsedMs }
        });
        void showIndexingCompleteToast(runtime, {
          title: "Semantic index",
          files: statsAfterSync.files,
          chunks: statsAfterSync.chunks,
          elapsedMs,
          failedFiles: runtime.indexingProgress.failedFiles,
          flavor: "background",
        });
      } else if (event.type === "file.edited") {
        const filePath = event.properties.file;
        await Bun.sleep(500);
        const startedAt = Date.now();
        await runtime.logger.info("file.edited", {
          message: "Incremental indexing started",
          extra: { filePath }
        });
        await runLockedIndexing(runtime, async () => {
          setIncrementalIndexingProgress(runtime, filePath);
          try {
            await indexSingleFile(filePath, runtime.store, runtime.embedder, runtime.config, runtime.logger);
          } finally {
            clearIndexingProgress(runtime);
          }
        });
        await runtime.logger.info("file.edited", {
          message: "Incremental indexing finished",
          extra: { filePath, elapsedMs: Date.now() - startedAt }
        });
      } else if (event.type === "file.watcher.updated") {
        if (event.properties.event === "unlink") return;
        const filePath = event.properties.file;
        const startedAt = Date.now();
        await runtime.logger.info("file.watcher.updated", {
          message: "Watcher-triggered indexing started",
          extra: { filePath }
        });
        await runLockedIndexing(runtime, async () => {
          setIncrementalIndexingProgress(runtime, filePath);
          try {
            await indexSingleFile(filePath, runtime.store, runtime.embedder, runtime.config, runtime.logger);
          } finally {
            clearIndexingProgress(runtime);
          }
        });
        await runtime.logger.info("file.watcher.updated", {
          message: "Watcher-triggered indexing finished",
          extra: { filePath, elapsedMs: Date.now() - startedAt }
        });
      }
    },
    "experimental.session.compacting": async (_input, output) => {
      const stats = runtime.store.stats();
      output.context.push(
        `## Semantic Search Status\nfiles=${stats.files} chunks=${stats.chunks} last_sync=${stats.lastSync ?? "never"}\nUse semantic_search for conceptual queries; grep override falls back to ripgrep automatically.`,
      );
    },
    "experimental.chat.system.transform": async (_input, output) => {
      const { files, chunks } = runtime.store.stats();
      if (chunks === 0) return;
      output.system.push(
        `Semantic search index ready (${files} files, ${chunks} chunks). Prefer \`semantic_search\` for conceptual/behavioural queries; use \`grep\` only for exact symbols or literals.`,
      );
    },
  };
};

export default OpenCodeSemanticSearchPlugin;
