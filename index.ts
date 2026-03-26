import type { Plugin } from "@opencode-ai/plugin";
import { loadConfig } from "./src/config";
import { deltaSync } from "./src/indexer/delta";
import { indexSingleFile } from "./src/indexer/incremental";
import { createRuntime } from "./src/runtime";
import { createIndexStatusTool } from "./src/tools/index_status";
import { createReindexTool } from "./src/tools/reindex";
import { createSemanticSearchTool } from "./src/tools/semantic_search";
import { createSmartGrepTool } from "./src/tools/smart_grep";

async function runLockedIndexing(runtime: Awaited<ReturnType<typeof createRuntime>>, operation: () => Promise<void>): Promise<void> {
  if (runtime.indexingLock) return;
  runtime.indexingLock = true;
  try {
    await operation();
  } finally {
    runtime.indexingLock = false;
  }
}

export const OpenCodeSemanticSearchPlugin: Plugin = async ({ client, worktree }) => {
  const config = await loadConfig(worktree);
  const runtime = await createRuntime(worktree, config);

  await client.app.log({
    body: {
      service: "opencode-semantic-search",
      level: "info",
      message: "Plugin initialized",
      extra: {
        provider: runtime.config.embedding.provider,
        model: runtime.config.embedding.model,
      },
    },
  });

  return {
    tool: {
      semantic_search: createSemanticSearchTool(runtime),
      index_status: createIndexStatusTool(runtime),
      reindex: createReindexTool(runtime),
      grep: createSmartGrepTool(runtime),
    },
    "session.created": async () => {
      await runLockedIndexing(runtime, async () => {
        await deltaSync(worktree, runtime.store, runtime.embedder, runtime.config);
      });
    },
    "file.edited": async (input: unknown) => {
      const filePath = (input as { filePath?: string }).filePath;
      if (!filePath) return;
      await Bun.sleep(500);
      await runLockedIndexing(runtime, async () => {
        await indexSingleFile(filePath, runtime.store, runtime.embedder, runtime.config);
      });
    },
    "file.watcher.updated": async (input: unknown) => {
      const filePath = (input as { filePath?: string }).filePath;
      if (!filePath) return;
      await runLockedIndexing(runtime, async () => {
        await indexSingleFile(filePath, runtime.store, runtime.embedder, runtime.config);
      });
    },
    "experimental.session.compacting": async (_input, output) => {
      const stats = runtime.store.stats();
      output.context.push(
        `## Semantic Search Status\nfiles=${stats.files} chunks=${stats.chunks} last_sync=${stats.lastSync ?? "never"}\nUse semantic_search for conceptual queries; grep override falls back to ripgrep automatically.`,
      );
    },
  };
};

export default OpenCodeSemanticSearchPlugin;