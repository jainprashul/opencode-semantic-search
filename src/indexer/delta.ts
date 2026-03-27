import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import picomatch from "picomatch";
import type { PluginConfig } from "../config";
import type { Embedder } from "../embedder/interface";
import type { Logger } from "../logger";
import type { SemanticStore } from "../store/sqlite";
import { garbageCollectDeletedFiles } from "./gc";
import { indexSingleFile } from "./incremental";
import { markSyncCompleted, markSyncStarted } from "./resume";

function sha256(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function readGitignore(worktree: string): string[] {
  try {
    const gitignorePath = path.join(worktree, ".gitignore");
    const content = fs.readFileSync(gitignorePath, "utf8");
    return content
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"));
  } catch {
    return [];
  }
}

async function listFiles(worktree: string, config: PluginConfig): Promise<string[]> {
  const includeMatchers = config.indexing.include.map((p) => picomatch(p, { dot: true }));
  const ignoreRules = config.indexing.respect_gitignore ? readGitignore(worktree) : [];
  const excludeMatchers = [...config.indexing.exclude, ...ignoreRules].map((p) => picomatch(p, { dot: true }));
  const files: string[] = [];
  const glob = new Bun.Glob("**/*");
  for await (const relativePath of glob.scan({ cwd: worktree, dot: true, onlyFiles: true })) {
    const included = includeMatchers.some((m) => m(relativePath));
    if (!included) continue;
    const excluded = excludeMatchers.some((m) => m(relativePath));
    if (excluded) continue;
    files.push(path.join(worktree, relativePath));
  }
  return files;
}

export async function deltaSync(
  worktree: string,
  store: SemanticStore,
  embedder: Embedder,
  config: PluginConfig,
  logger?: Logger
): Promise<void> {
  const startedAt = Date.now();
  let indexedCount = 0;
  markSyncStarted(store);
  try {
    const files = await listFiles(worktree, config);
    const previousStats = store.stats();
    const initialChunks = previousStats.chunks;
    const existing = new Set<string>(files);
    for (const filePath of files) {
      logger?.info("indexer.delta", {
        message: "Indexing file",
        extra: { filePath }
      });
      const text = await Bun.file(filePath).text();
      const contentHash = sha256(text);
      const row = store.db.query("SELECT content_hash FROM files WHERE path = ?").get(filePath) as { content_hash: string } | null;
      if (row?.content_hash === contentHash) continue;
      await indexSingleFile(filePath, store, embedder, config, logger);
      indexedCount += 1;
    }
    store.removeMissingFiles(existing);
    garbageCollectDeletedFiles(store);
    const updatedStats = store.stats();
    const chunkDelta = updatedStats.chunks - initialChunks;
    if (logger) {
      await logger.info("indexer.delta", {
        message: "Delta sync completed",
        extra: {
          scannedFiles: files.length,
          indexedFiles: indexedCount,
          chunkDelta,
          elapsedMs: Date.now() - startedAt
        }
      });
    }
  } finally {
    markSyncCompleted(store);
  }
}
