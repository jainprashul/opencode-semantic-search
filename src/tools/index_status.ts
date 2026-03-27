import { tool } from "@opencode-ai/plugin";
import type { RuntimeContext } from "../runtime";

export async function executeIndexStatus(runtime: RuntimeContext): Promise<string> {
  const stats = runtime.store.stats();
  const providerHealthy = await runtime.embedder.healthcheck();
  await runtime.logger.debug("tool.index_status", {
    message: "Index status requested",
    extra: { filesIndexed: stats.files, chunks: stats.chunks, providerHealthy }
  });
  return JSON.stringify({
    files_indexed: stats.files,
    total_chunks: stats.chunks,
    last_sync: stats.lastSync,
    embedding_model: runtime.config.embedding.model,
    embedding_endpoint: runtime.config.embedding.api_base,
    provider_healthy: providerHealthy,
  });
}

export function createIndexStatusTool(runtime: RuntimeContext) {
  return tool({
    description: "Check semantic index health and coverage.",
    args: {},
    async execute() {
      return executeIndexStatus(runtime);
    },
  });
}
