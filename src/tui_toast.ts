import path from "node:path";
import type { IndexingProgressState, RuntimeContext } from "./runtime";

const progressToastMinIntervalMs = 2200;

/**
 * OpenCode TUI: POST /tui/show-toast (`client.tui.showToast` on the SDK).
 * Complements tool `context.metadata()` (inline tool-call cards) with transient toast pop-ups.
 */
export async function showTuiToast(
  runtime: RuntimeContext,
  input: {
    title?: string;
    message: string;
    variant: "info" | "success" | "warning" | "error";
    duration?: number;
  }
): Promise<void> {
  const client = runtime.opencodeClient;
  if (!client?.tui?.showToast) {
    return;
  }
  const directory = runtime.projectDirectory ?? runtime.worktree;
  try {
    await client.tui.showToast({
      body: {
        title: input.title,
        message: input.message,
        variant: input.variant,
        duration: input.duration ?? 4500,
      },
      query: { directory },
    });
  } catch {
    // No TUI (headless), wrong directory, or API unavailable
  }
}

function formatElapsedSuffix(startedAt: number): string {
  if (startedAt <= 0) return "";
  const sec = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  return sec > 0 ? ` · ${sec}s` : "";
}

/** Maps internal progress labels to short toast text (avoid stacking file counts + batch labels). */
function formatIndexingProgressMessage(p: IndexingProgressState): string {
  const elapsed = formatElapsedSuffix(p.startedAt);

  if (p.phase === "scanning") {
    if (p.label === "listing files") {
      return `Listing files…${elapsed}`;
    }
    return `${p.label ?? "Listing files…"}${elapsed}`;
  }
  if (p.phase === "gc") {
    return `Cleaning up…${elapsed}`;
  }
  if (p.phase === "indexing") {
    const label = p.label ?? "";
    if (label.startsWith("scan:")) {
      const file = label.slice("scan:".length).trim();
      if (p.total > 0) {
        return `${p.current}/${p.total} · ${file}${elapsed}`;
      }
      return file ? `${file}${elapsed}` : `Scanning…${elapsed}`;
    }
    if (/^\d+ files to scan$/.test(label)) {
      return p.total > 0 ? `Scanning ${p.total} files…${elapsed}` : `Scanning…${elapsed}`;
    }
    if (label === "no files matched") {
      return `No files to index${elapsed}`;
    }
    if (label === "chunking files…") {
      return p.total > 0 ? `Preparing ${p.current}/${p.total}…${elapsed}` : `Preparing…${elapsed}`;
    }
    if (label === "embedding…") {
      return p.total > 0 ? `Embedding ${p.current}/${p.total}…${elapsed}` : `Embedding…${elapsed}`;
    }
    if (label.startsWith("embedding batch ")) {
      const m = /^embedding batch (\d+)\/(\d+)$/.exec(label);
      if (m?.[1] !== undefined && m[2] !== undefined) {
        return `Embedding ${m[1]}/${m[2]}…${elapsed}`;
      }
      return `Embedding…${elapsed}`;
    }
    if (label === "saving index…") {
      return p.total > 0 ? `Saving ${p.current}/${p.total}…${elapsed}` : `Saving…${elapsed}`;
    }
    if (label.startsWith("saved ")) {
      const head = label.split(" · ")[0] ?? label;
      const rest = head.replace(/^saved\s+/u, "");
      return rest ? `Saving ${rest}${elapsed}` : `Saving…${elapsed}`;
    }
    if (label.startsWith("writing ") && label !== "writing…") {
      return p.total > 0 ? `Saving ${p.current}/${p.total}…${elapsed}` : `Saving…${elapsed}`;
    }
    if (p.total > 0 && label.length > 0) {
      return `${p.current}/${p.total} · ${label}${elapsed}`;
    }
    if (p.total > 0) {
      return `${p.current}/${p.total}${elapsed}`;
    }
    return `${label || "Working…"}${elapsed}`;
  }
  return `Working…${elapsed}`;
}

export function resetIndexingToastThrottle(runtime: RuntimeContext): void {
  runtime.indexingToastLastMs = undefined;
  runtime.indexingToastLastPhase = undefined;
  runtime.indexingToastLastLabel = undefined;
}

/**
 * Shows a throttled info toast while delta sync or incremental indexing runs.
 * Always emits on phase transitions; otherwise at most once per {@link progressToastMinIntervalMs}.
 */
export function notifyIndexingProgressToast(runtime: RuntimeContext): void {
  const p = runtime.indexingProgress;
  if (p.phase === "idle") {
    return;
  }

  const now = Date.now();
  const lastAt = runtime.indexingToastLastMs ?? 0;
  const lastPhase = runtime.indexingToastLastPhase;
  const lastLabel = runtime.indexingToastLastLabel;
  const phaseChanged = lastPhase === undefined || lastPhase !== p.phase;
  const labelKey = p.label ?? "";
  const labelChanged = lastLabel === undefined || lastLabel !== labelKey;

  if (!phaseChanged && !labelChanged && now - lastAt < progressToastMinIntervalMs) {
    return;
  }

  runtime.indexingToastLastMs = now;
  runtime.indexingToastLastPhase = p.phase;
  runtime.indexingToastLastLabel = labelKey;

  const title =
    p.source === "reindex" ? "Reindex" : p.source === "background" ? "Semantic index" : "Indexing";

  void showTuiToast(runtime, {
    title,
    message: formatIndexingProgressMessage(p),
    variant: "info",
    duration: 3800,
  });
}

export interface IndexingCompleteToastInput {
  title: string;
  files: number;
  chunks: number;
  elapsedMs: number;
  /** Set when the parallel pipeline reported per-file failures. */
  failedFiles?: string[];
  /** `reindex` uses success styling when fully OK; background sync uses info. */
  flavor: "background" | "reindex";
}

/**
 * Completion popup after delta sync / reindex: warns when any files failed in the indexing pipeline.
 */
export function showIndexingCompleteToast(runtime: RuntimeContext, input: IndexingCompleteToastInput): void {
  const failed = input.failedFiles?.filter((p) => p.length > 0) ?? [];
  const n = failed.length;
  const sec = Math.max(0, Math.round(input.elapsedMs / 1000));
  if (n > 0) {
    const examples =
      n <= 3
        ? failed.map((fp) => path.basename(fp)).join(", ")
        : `${failed
            .slice(0, 3)
            .map((fp) => path.basename(fp))
            .join(", ")} (+${n - 3} more)`;
    void showTuiToast(runtime, {
      title: input.title,
      message: `${n} failed: ${examples} · ${sec}s`,
      variant: "warning",
      duration: 7000,
    });
    return;
  }
  void showTuiToast(runtime, {
    title: input.title,
    message: `${input.files} files · ${input.chunks} chunks · ${sec}s`,
    variant: input.flavor === "reindex" ? "success" : "info",
    duration: 4500,
  });
}
