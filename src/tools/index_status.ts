import type { ToolContext } from "@opencode-ai/plugin";
import { tool } from "@opencode-ai/plugin";
import type { RuntimeContext } from "../runtime";

function formatBackgroundLine(runtime: RuntimeContext): string {
  const p = runtime.indexingProgress;
  if (p.phase === "idle") {
    return "idle";
  }
  const parts: string[] = [p.phase];
  if (p.total > 0) {
    parts.push(`${p.current}/${p.total}`);
  }
  if (p.label) {
    parts.push(`(${p.label})`);
  }
  if (p.source) {
    parts.push(`[${p.source}]`);
  }
  return parts.join(" ");
}

export async function executeIndexStatus(
  runtime: RuntimeContext,
  ctx?: Pick<ToolContext, "metadata">
): Promise<string> {
  ctx?.metadata?.({ title: "index_status", metadata: { phase: "collecting" } });
  const stats = runtime.store.stats();
  const providerHealthy = await runtime.embedder.healthcheck();
  await runtime.logger.debug("tool.index_status", {
    message: "Index status requested",
    extra: { filesIndexed: stats.files, chunks: stats.chunks, providerHealthy }
  });
  const bg = formatBackgroundLine(runtime);
  const lastSync = stats.lastSync ?? "never";
  const endpoint = runtime.config.embedding.api_base;
  const model = runtime.config.embedding.model;
  const health = providerHealthy ? "healthy" : "unreachable or unhealthy";
  const body = [
    "## Semantic index status",
    "",
    "| Field | Value |",
    "|-------|-------|",
    `| Files indexed | ${stats.files} |`,
    `| Chunks | ${stats.chunks} |`,
    `| Last sync | ${lastSync} |`,
    `| Embedding model | ${model} |`,
    `| Embedding endpoint | ${endpoint} |`,
    `| Embedder | ${health} |`,
    `| Background indexing | ${bg} |`,
    "",
  ].join("\n");
  ctx?.metadata?.({
    title: "index_status",
    metadata: {
      phase: "ready",
      files: stats.files,
      chunks: stats.chunks,
      embedder_healthy: providerHealthy,
    },
  });
  return body;
}

export function createIndexStatusTool(runtime: RuntimeContext) {
  return tool({
    description: "Check semantic index health and coverage.",
    args: {},
    async execute(_args, toolCtx) {
      return executeIndexStatus(runtime, toolCtx);
    },
  });
}
