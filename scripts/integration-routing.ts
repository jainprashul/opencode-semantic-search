import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultConfig } from "../src/config";
import type { Embedder } from "../src/embedder/interface";
import { noopLogger } from "../src/logger";
import { createIdleIndexingProgress, type RuntimeContext } from "../src/runtime";
import { SemanticStore } from "../src/store/sqlite";
import { createSmartGrepTool } from "../src/tools/smart_grep";

class FakeEmbedder implements Embedder {
  constructor(private readonly healthy: boolean) {}

  async healthcheck(): Promise<boolean> {
    return this.healthy;
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => {
      const seed = text.length % 19;
      return Array.from({ length: 768 }, (_, idx) => ((idx + seed) % 19) / 19);
    });
  }
}

async function buildRuntime(tempRoot: string, healthy: boolean): Promise<RuntimeContext> {
  const worktree = path.join(tempRoot, "repo");
  fs.mkdirSync(worktree, { recursive: true });
  const codePath = path.join(worktree, "service.ts");
  fs.writeFileSync(codePath, "export function handleLoginErrorRetry() { return true; }\n");

  const config = {
    ...defaultConfig,
    storage: { global_cache_dir: path.join(tempRoot, "cache") },
    search: {
      ...defaultConfig.search,
      similarity_threshold: 0,
    },
  };
  const schemaFile = path.join(process.cwd(), "src", "store", "schema.sql");
  const dbPath = path.join(config.storage.global_cache_dir, "route", "embeddings.db");
  const store = new SemanticStore(dbPath, schemaFile, noopLogger);
  const fileId = store.upsertFile(codePath, "hash-a");
  const embedding = Array.from({ length: 768 }, (_, idx) => (idx % 7) / 7);
  store.insertChunk(fileId, 1, 1, "handleLoginErrorRetry", "chunk-a", embedding);

  return {
    worktree,
    dbPath,
    config,
    store,
    embedder: new FakeEmbedder(healthy),
    logger: noopLogger,
    indexingLock: false,
    indexingProgress: createIdleIndexingProgress(),
  };
}

async function main(): Promise<void> {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-semsearch-routing-"));

  const healthyRuntime = await buildRuntime(path.join(tempRoot, "healthy"), true);
  const grepToolHealthy = createSmartGrepTool(healthyRuntime) as unknown as { execute: (args: Record<string, unknown>) => Promise<string> };
  const semanticResponse = await grepToolHealthy.execute({ pattern: "login error retry flow", path: healthyRuntime.worktree });
  if (!semanticResponse.includes("score=") && !semanticResponse.includes("service.ts")) {
    throw new Error("Expected semantic route to return scored result");
  }

  const unhealthyRuntime = await buildRuntime(path.join(tempRoot, "unhealthy"), false);
  const grepToolFallback = createSmartGrepTool(unhealthyRuntime) as unknown as { execute: (args: Record<string, unknown>) => Promise<string> };
  const fallbackResponse = await grepToolFallback.execute({ pattern: "handleLoginErrorRetry", path: unhealthyRuntime.worktree, fixed_strings: true });
  if (!fallbackResponse.includes("service.ts")) {
    throw new Error("Expected fallback ripgrep result when embedder is unhealthy");
  }

  console.log(JSON.stringify({ ok: true, semanticRoute: true, fallbackRoute: true }));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
