import type { ToolContext } from "@opencode-ai/plugin";
import { tool } from "@opencode-ai/plugin";
import { hybridSearch } from "../search/hybrid";
import type { RuntimeContext } from "../runtime";
import { buildContextPreview } from "../search/context";

export interface SemanticSearchToolArgs {
  query: string;
  top_k?: number;
  threshold?: number;
  path?: string;
}

export async function executeSemanticSearch(
  runtime: RuntimeContext,
  args: SemanticSearchToolArgs,
  ctx?: Pick<ToolContext, "metadata">
): Promise<string> {
  const startedAt = Date.now();
  const topK = args.top_k ?? runtime.config.search.top_k;
  const originalThreshold = runtime.config.search.similarity_threshold;
  if (typeof args.threshold === "number") runtime.config.search.similarity_threshold = args.threshold;
  await runtime.logger.info("tool.semantic_search", {
    message: "Semantic search requested",
    extra: {
      queryLength: args.query.length,
      topK,
      threshold: args.threshold ?? originalThreshold,
      path: args.path
    }
  });
  try {
    ctx?.metadata?.({
      title: "semantic_search",
      metadata: { phase: "embedding_query" },
    });
    const chunkCount = runtime.store.stats().chunks;
    ctx?.metadata?.({
      title: "semantic_search",
      metadata: { phase: "searching_index", indexed_chunks: chunkCount },
    });
    const ranked = await hybridSearch(runtime.store, runtime.embedder, args.query, topK, runtime.config);
    const pathFilter = args.path;
    const filtered = typeof pathFilter === "string" ? ranked.filter((row) => row.file.startsWith(pathFilter)) : ranked;
    const enriched = filtered.map(async (row) => {
      const fullText = await Bun.file(row.file).text();
      return { row, fullText };
    });
    const resolved = await Promise.all(enriched);
    const elapsedMs = Date.now() - startedAt;
    await runtime.logger.info("tool.semantic_search", {
      message: "Semantic search completed",
      extra: {
        results: resolved.length,
        elapsedMs,
      },
    });
    ctx?.metadata?.({
      title: "semantic_search",
      metadata: { phase: "done", results: resolved.length, elapsed_ms: elapsedMs },
    });
    return JSON.stringify(
      resolved.map(({ row, fullText }) => ({
        file: row.file,
        lines: `${row.startLine}-${row.endLine}`,
        score: Number(row.score.toFixed(4)),
        vector_score: Number(row.vectorScore.toFixed(4)),
        bm25_score: Number(row.bm25Score.toFixed(4)),
        preview: buildContextPreview(fullText, row.startLine, row.endLine, runtime.config.search.context_lines).preview,
      })),
    );
  } finally {
    runtime.config.search.similarity_threshold = originalThreshold;
  }
}

export function createSemanticSearchTool(runtime: RuntimeContext) {
  return tool({
    description:
      "Search code by meaning and concept, not exact text. Use this for multi-word conceptual queries like authentication flow, retry logic, or payment handling. Prefer over grep for behavior-level search.",
    args: {
      query: tool.schema.string().describe("Natural language search query"),
      top_k: tool.schema.number().optional().describe("Number of results"),
      threshold: tool.schema.number().optional().describe("Minimum score threshold"),
      path: tool.schema.string().optional().describe("Optional path filter prefix"),
    },
    async execute(args, toolCtx) {
      return executeSemanticSearch(runtime, args, toolCtx);
    },
  });
}
