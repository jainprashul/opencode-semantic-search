import type { ToolContext } from "@opencode-ai/plugin";
import { tool } from "@opencode-ai/plugin";
import { buildDiagnosticBundle } from "../diagnostics/bundle";
import type { RuntimeContext } from "../runtime";

export async function executeDiagnosticBundle(
  runtime: RuntimeContext,
  ctx?: Pick<ToolContext, "metadata">
): Promise<string> {
  const startedAt = Date.now();
  ctx?.metadata?.({ title: "diagnostic_bundle", metadata: { phase: "collecting" } });
  const bundle = await buildDiagnosticBundle(runtime);
  const elapsedMs = Date.now() - startedAt;
  await runtime.logger.debug("tool.diagnostic_bundle", {
    message: "Diagnostic bundle requested",
    extra: { filesIndexed: bundle.index.files_indexed, chunks: bundle.index.chunks_indexed },
  });
  ctx?.metadata?.({
    title: "diagnostic_bundle",
    metadata: { phase: "done", elapsed_ms: elapsedMs, chunks: bundle.index.chunks_indexed },
  });
  return JSON.stringify(bundle, null, 2);
}

export function createDiagnosticBundleTool(runtime: RuntimeContext) {
  return tool({
    description:
      "Export a JSON diagnostic bundle for support and debugging: embedding provider health, index stats, DB path, and recent smart-grep routing outcomes. Same data as `bun run diagnostic:bundle` from the plugin repo.",
    args: {},
    async execute(_args, toolCtx) {
      return executeDiagnosticBundle(runtime, toolCtx);
    },
  });
}
