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

/**
 * Run up to `concurrency` tasks in parallel; results match `items` order.
 * Used for file reads/hash checks and for `indexSingleFile` (embedding + DB writes).
 */
async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    while (true) {
      const i = nextIndex;
      nextIndex += 1;
      if (i >= items.length) return;
      const item = items[i];
      if (item === undefined) return;
      results[i] = await mapper(item, i);
    }
  };
  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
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
    const concurrency = Math.max(1, config.indexing.concurrency);
    onProgress?.({
      phase: "indexing",
      current: 0,
      total,
      label: total === 0 ? "no files matched" : `${total} files to scan`,
    });
    let scanned = 0;
    const dirtyFlags = await mapPool(files, concurrency, async (filePath) => {
      const text = await Bun.file(filePath).text();
      const contentHash = sha256(text);
      const row = store.db.query("SELECT content_hash FROM files WHERE path = ?").get(filePath) as { content_hash: string } | null;
      scanned += 1;
      onProgress?.({
        phase: "indexing",
        current: scanned,
        total,
        label: `scan: ${path.basename(filePath)}`,
      });
      return row?.content_hash !== contentHash ? filePath : null;
    });
    const toIndex = dirtyFlags.filter((p): p is string => p !== null);
    let indexed = 0;
    await mapPool(toIndex, concurrency, async (filePath) => {
      await logger?.info("indexer.delta", {
        message: "Indexing file",
        extra: { filePath }
      });
      await indexSingleFile(filePath, store, embedder, config, logger);
      indexed += 1;
      indexedCount += 1;
      onProgress?.({
        phase: "indexing",
        current: indexed,
        total: toIndex.length,
        label: `${path.basename(filePath)}`,
      });
    });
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
