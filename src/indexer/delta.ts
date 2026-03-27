import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ignore from "ignore";
import picomatch from "picomatch";
import type { PluginConfig } from "../config";
import type { Embedder } from "../embedder/interface";
import type { Logger } from "../logger";
import type { DeltaProgressPayload } from "../runtime";
import type { SemanticStore } from "../store/sqlite";
import { garbageCollectDeletedFiles } from "./gc";
import { indexSingleFile } from "./incremental";
import { markSyncCompleted, markSyncStarted } from "./resume";

function sha256(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

/** Paths from Bun.Glob use the platform separator; gitignore expects `/`. */
function toPosixRelative(relativePath: string): string {
  return path.sep === "\\" ? relativePath.replaceAll("\\", "/") : relativePath;
}

function loadRootGitignore(worktree: string): ReturnType<typeof ignore> | null {
  try {
    const gitignorePath = path.join(worktree, ".gitignore");
    const content = fs.readFileSync(gitignorePath, "utf8");
    return ignore().add(content);
  } catch {
    return null;
  }
}

async function listFiles(worktree: string, config: PluginConfig): Promise<string[]> {
  const includeMatchers = config.indexing.include.map((p) => picomatch(p, { dot: true }));
  const excludeMatchers = config.indexing.exclude.map((p) => picomatch(p, { dot: true }));
  const gitignoreFilter =
    config.indexing.respect_gitignore ? loadRootGitignore(worktree) : null;
  const files: string[] = [];
  const glob = new Bun.Glob("**/*");
  for await (const relativePath of glob.scan({ cwd: worktree, dot: true, onlyFiles: true })) {
    if (gitignoreFilter !== null && gitignoreFilter.ignores(toPosixRelative(relativePath))) {
      continue;
    }
    const included = includeMatchers.some((m) => m(relativePath));
    if (!included) continue;
    const excluded = excludeMatchers.some((m) => m(relativePath));
    if (excluded) continue;
    files.push(path.join(worktree, relativePath));
  }
  return files;
}

export interface DeltaSyncOptions {
  logger?: Logger;
  onProgress?: (update: DeltaProgressPayload) => void;
}

export async function deltaSync(
  worktree: string,
  store: SemanticStore,
  embedder: Embedder,
  config: PluginConfig,
  options?: DeltaSyncOptions
): Promise<void> {
  const logger = options?.logger;
  const onProgress = options?.onProgress;
  const startedAt = Date.now();
  let indexedCount = 0;
  markSyncStarted(store);
  try {
    onProgress?.({ phase: "scanning", current: 0, total: 0, label: "listing files" });
    const files = await listFiles(worktree, config);
    const previousStats = store.stats();
    const initialChunks = previousStats.chunks;
    const existing = new Set<string>(files);
    const total = files.length;
    onProgress?.({
      phase: "indexing",
      current: 0,
      total,
      label: total === 0 ? "no files matched" : `${total} files to scan`,
    });
    for (let i = 0; i < files.length; i++) {
      const filePath = files[i];
      if (!filePath) continue;
      onProgress?.({
        phase: "indexing",
        current: i + 1,
        total,
        label: path.basename(filePath),
      });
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
    onProgress?.({
      phase: "gc",
      current: total,
      total,
      label: "removing stale entries",
    });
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
    onProgress?.({ phase: "idle", current: 0, total: 0 });
    markSyncCompleted(store);
  }
}
