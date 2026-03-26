import crypto from "node:crypto";
import path from "node:path";
import type { PluginConfig } from "./config";
import { createEmbedder, type Embedder } from "./embedder/interface";
import type { Logger } from "./logger";
import { SemanticStore } from "./store/sqlite";

export interface RuntimeContext {
  worktree: string;
  dbPath: string;
  config: PluginConfig;
  store: SemanticStore;
  embedder: Embedder;
  logger: Logger;
  indexingLock: boolean;
}

export async function createRuntime(worktree: string, config: PluginConfig, logger: Logger): Promise<RuntimeContext> {
  const digest = crypto.createHash("sha256").update(worktree).digest("hex").slice(0, 16);
  const dbPath = path.join(config.storage.global_cache_dir, digest, "embeddings.db");
  const schemaFile = path.join(path.dirname(new URL(import.meta.url).pathname), "store", "schema.sql");
  const store = new SemanticStore(dbPath, schemaFile, logger);
  const embedder = await createEmbedder(config, logger);
  return {
    worktree,
    dbPath,
    config,
    store,
    embedder,
    logger,
    indexingLock: false,
  };
}
