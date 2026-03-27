import type { IndexingPhase, IndexingProgressState, RuntimeContext } from "./runtime";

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

function formatIndexingProgressMessage(p: IndexingProgressState): string {
  if (p.phase === "scanning") {
    return p.label ?? "Listing project files…";
  }
  if (p.phase === "gc") {
    return p.label ?? "Removing stale index entries…";
  }
  if (p.phase === "indexing") {
    const tail = p.label ? ` — ${p.label}` : "";
    if (p.total > 0) {
      return `File ${p.current}/${p.total}${tail}`;
    }
    return p.label ?? "Indexing…";
  }
  return "Indexing…";
}

export function resetIndexingToastThrottle(runtime: RuntimeContext): void {
  runtime.indexingToastLastMs = undefined;
  runtime.indexingToastLastPhase = undefined;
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
  const phaseChanged = lastPhase === undefined || lastPhase !== p.phase;

  if (!phaseChanged && now - lastAt < progressToastMinIntervalMs) {
    return;
  }

  runtime.indexingToastLastMs = now;
  runtime.indexingToastLastPhase = p.phase;

  const title =
    p.source === "reindex" ? "Reindex" : p.source === "background" ? "Semantic index" : "Indexing";

  void showTuiToast(runtime, {
    title,
    message: formatIndexingProgressMessage(p),
    variant: "info",
    duration: 3200,
  });
}
