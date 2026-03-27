import type { RuntimeContext } from "../runtime";
import { getRecentRoutingOutcomes } from "./routing";

export async function buildDiagnosticBundle(runtime: RuntimeContext): Promise<{
  ok: boolean;
  worktree: string;
  generated_at: string;
  elapsed_ms: number;
  provider: {
    name: string;
    api_base: string;
    model: string;
    dimensions: number;
    healthy: boolean;
  };
  index: {
    db_path: string;
    files_indexed: number;
    chunks_indexed: number;
    last_sync: string | null;
  };
  routing: {
    recent_count: number;
    recent_outcomes: ReturnType<typeof getRecentRoutingOutcomes>;
  };
  hints: {
    reindex_tool: string;
    debug_logs: string;
  };
}> {
  const startedAt = Date.now();
  const stats = runtime.store.stats();
  const providerHealthy = await runtime.embedder.healthcheck();
  const recentRouting = getRecentRoutingOutcomes(runtime.store);

  return {
    ok: true,
    worktree: runtime.worktree,
    generated_at: new Date().toISOString(),
    elapsed_ms: Date.now() - startedAt,
    provider: {
      name: runtime.config.embedding.provider,
      api_base: runtime.config.embedding.api_base,
      model: runtime.config.embedding.model,
      dimensions: runtime.config.embedding.dimensions,
      healthy: providerHealthy,
    },
    index: {
      db_path: runtime.dbPath,
      files_indexed: stats.files,
      chunks_indexed: stats.chunks,
      last_sync: stats.lastSync ?? null,
    },
    routing: {
      recent_count: recentRouting.length,
      recent_outcomes: recentRouting,
    },
    hints: {
      reindex_tool: "Run reindex() in OpenCode if index is stale or empty.",
      debug_logs: "Set logging.level to debug in .opencode/semantic-search.json.",
    },
  };
}
