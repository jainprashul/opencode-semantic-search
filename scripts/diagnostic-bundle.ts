import { loadConfig } from "../src/config";
import { getRecentRoutingOutcomes } from "../src/diagnostics/routing";
import { createLogger } from "../src/logger";
import { createRuntime } from "../src/runtime";

function parseWorktreeArg(argv: string[]): string {
  const flag = argv.find((item) => item.startsWith("--worktree="));
  if (flag) return flag.replace("--worktree=", "");
  const idx = argv.indexOf("--worktree");
  if (idx >= 0) {
    const candidate = argv[idx + 1];
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  }
  return process.cwd();
}

async function main(): Promise<void> {
  const worktree = parseWorktreeArg(process.argv.slice(2));
  const config = await loadConfig(worktree);
  const logger = createLogger({
    enabled: false,
    level: "error",
  });
  const runtime = await createRuntime(worktree, config, logger);

  try {
    const startedAt = Date.now();
    const stats = runtime.store.stats();
    const providerHealthy = await runtime.embedder.healthcheck();
    const recentRouting = getRecentRoutingOutcomes(runtime.store);

    const bundle = {
      ok: true,
      worktree,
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
        last_sync: stats.lastSync,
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

    console.log(JSON.stringify(bundle, null, 2));
  } finally {
    runtime.store.close();
  }
}

void main();
