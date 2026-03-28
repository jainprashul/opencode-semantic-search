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
import { mapPool } from "./pool";
import { runIndexingPipeline, type IndexingPipelineFailure } from "./pipeline";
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
  let lastFailedFiles: string[] | undefined;
  markSyncStarted(store);
  try {
    onProgress?.({ phase: "scanning", current: 0, total: 0, label: "listing files" });
    const files = await listFiles(worktree, config);
    await logger?.info("indexer.delta", {
      message: "Listed files for index",
      extra: { count: files.length },
    });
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
    const unchanged = files.length - toIndex.length;
    await logger?.info("indexer.delta", {
      message: "Hash scan finished",
      extra: {
        totalFiles: files.length,
        dirtyFiles: toIndex.length,
        unchanged,
      },
    });
    const pipelineResult = await runIndexingPipeline(toIndex, store, embedder, config, {
      logger,
      onProgress,
    });
    indexedCount = pipelineResult.indexed;
    lastFailedFiles =
      pipelineResult.failed.length > 0
        ? pipelineResult.failed.map((f: IndexingPipelineFailure) => f.filePath)
        : undefined;
    onProgress?.({
      phase: "gc",
      current: total,
      total,
      label: "removing stale entries",
    });
    await logger?.info("indexer.delta", {
      message: "Garbage collection started",
      extra: { trackedFiles: existing.size },
    });
    store.removeMissingFiles(existing);
    garbageCollectDeletedFiles(store);
    const updatedStats = store.stats();
    const chunkDelta = updatedStats.chunks - initialChunks;
    if (logger) {
      const failedCount = pipelineResult.failed.length;
      if (failedCount > 0) {
        await logger.warn("indexer.delta", {
          message: "Some files failed during indexing pipeline",
          extra: {
            failedCount,
            failedPaths: pipelineResult.failed.map((f) => f.filePath),
          },
        });
      }
      await logger.info("indexer.delta", {
        message: "Delta sync completed",
        extra: {
          scannedFiles: files.length,
          dirtyFiles: toIndex.length,
          filesWritten: indexedCount,
          chunkDelta,
          elapsedMs: Date.now() - startedAt,
          pipelineFailed: failedCount,
        },
      });
    }
  } finally {
    onProgress?.({ phase: "idle", current: 0, total: 0, failedFiles: lastFailedFiles });
    markSyncCompleted(store);
  }
}
