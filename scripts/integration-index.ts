import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultConfig } from "../src/config";
import type { Embedder } from "../src/embedder/interface";
import { deltaSync } from "../src/indexer/delta";
import { hybridSearch } from "../src/search/hybrid";
import { SemanticStore } from "../src/store/sqlite";

class FakeEmbedder implements Embedder {
  async healthcheck(): Promise<boolean> {
    return true;
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => {
      const base = text.length % 13;
      return Array.from({ length: 768 }, (_, idx) => ((idx + base) % 17) / 17);
    });
  }
}

async function main(): Promise<void> {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-semsearch-index-"));
  const worktree = path.join(tempRoot, "repo");
  fs.mkdirSync(worktree, { recursive: true });

  const fileA = path.join(worktree, "auth.ts");
  const fileB = path.join(worktree, "db.ts");
  fs.writeFileSync(fileA, "export function verifyToken(token: string) { return token.length > 10; }\n");
  fs.writeFileSync(fileB, "export async function connectDatabase() { return 'ok'; }\n");

  const config = {
    ...defaultConfig,
    storage: { global_cache_dir: path.join(tempRoot, "cache") },
    indexing: {
      ...defaultConfig.indexing,
      include: ["**/*.ts"],
      exclude: [".git/**", "node_modules/**"],
    },
  };

  const schemaFile = path.join(process.cwd(), "src", "store", "schema.sql");
  const dbPath = path.join(config.storage.global_cache_dir, "itest", "embeddings.db");
  const store = new SemanticStore(dbPath, schemaFile);
  const embedder = new FakeEmbedder();

  await deltaSync(worktree, store, embedder, config);
  const stats = store.stats();
  if (stats.files < 2 || stats.chunks < 2) {
    throw new Error(`Indexing failed: files=${stats.files}, chunks=${stats.chunks}`);
  }

  const results = await hybridSearch(store, embedder, "authentication flow", 5, config);
  if (results.length === 0) {
    throw new Error("Search failed: expected at least one result");
  }

  console.log(
    JSON.stringify({
      ok: true,
      files: stats.files,
      chunks: stats.chunks,
      firstResult: results[0]?.file ?? null,
    }),
  );

  store.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
