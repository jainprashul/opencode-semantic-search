import crypto from "node:crypto";
import path from "node:path";
import type { OpencodeClient } from "@opencode-ai/sdk";
import type { PluginConfig } from "./config";
import { createEmbedder, type Embedder } from "./embedder/interface";
import type { Logger } from "./logger";
import { SemanticStore } from "./store/sqlite";
import { notifyIndexingProgressToast, resetIndexingToastThrottle } from "./tui_toast";

export type IndexingPhase = "idle" | "scanning" | "indexing" | "gc";

export interface IndexingProgressState {
  phase: IndexingPhase;
  current: number;
  total: number;
  startedAt: number;
  label?: string;
  source?: "background" | "reindex";
  /** Paths that failed during the last indexing run (when reported on idle). */
  failedFiles?: string[];
}

export interface DeltaProgressPayload {
  phase: IndexingPhase;
  current: number;
  total: number;
  label?: string;
  failedFiles?: string[];
}

export interface RuntimeContext {
  worktree: string;
  dbPath: string;
  config: PluginConfig;
  store: SemanticStore;
  embedder: Embedder;
  logger: Logger;
  indexingLock: boolean;
  indexingProgress: IndexingProgressState;
  /** Set by the OpenCode plugin host — enables `src/tui_toast.ts` showTuiToast. */
  opencodeClient?: OpencodeClient;
  /** OpenCode project `directory` — used as TUI API `query.directory` when showing toasts. */
  projectDirectory?: string;
  /** Throttle state for `notifyIndexingProgressToast` in `src/tui_toast.ts`. */
  indexingToastLastMs?: number;
  indexingToastLastPhase?: IndexingPhase;
  indexingToastLastLabel?: string;
}

export function createIdleIndexingProgress(): IndexingProgressState {
  return { phase: "idle", current: 0, total: 0, startedAt: Date.now() };
}

export function applyDeltaProgress(
  runtime: RuntimeContext,
  payload: DeltaProgressPayload,
  source: "background" | "reindex"
): void {
  const prev = runtime.indexingProgress;
  const startedAt =
    payload.phase === "scanning" && prev.phase === "idle" ? Date.now() : prev.startedAt;
  runtime.indexingProgress = {
    phase: payload.phase,
    current: payload.current,
    total: payload.total,
    startedAt,
    label: payload.label,
    source: payload.phase === "idle" ? undefined : source,
    failedFiles: payload.failedFiles,
  };
  if (payload.phase === "idle") {
    resetIndexingToastThrottle(runtime);
  } else {
    notifyIndexingProgressToast(runtime);
  }
}

export function setIncrementalIndexingProgress(runtime: RuntimeContext, filePath: string): void {
  runtime.indexingProgress = {
    phase: "indexing",
    current: 1,
    total: 1,
    startedAt: Date.now(),
    label: path.basename(filePath),
    source: "background",
  };
  notifyIndexingProgressToast(runtime);
}

export function clearIndexingProgress(runtime: RuntimeContext): void {
  runtime.indexingProgress = createIdleIndexingProgress();
  resetIndexingToastThrottle(runtime);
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
    indexingProgress: createIdleIndexingProgress(),
  };
}
