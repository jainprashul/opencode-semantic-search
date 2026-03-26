import { tool } from "@opencode-ai/plugin";
import { hybridSearch } from "../search/hybrid";
import type { RuntimeContext } from "../runtime";

function looksConceptual(query: string, minWords: number): boolean {
  if (query.trim().split(/\s+/).length < minWords) return false;
  if (/[.*+?^${}()|[\]\\]/.test(query)) return false;
  if (/^[A-Za-z0-9_]+$/.test(query) && !query.includes(" ")) return false;
  return true;
}

async function runRipgrep(pattern: string, searchPath?: string): Promise<string> {
  const pathArg = searchPath && searchPath.length > 0 ? searchPath : ".";
  const output = await Bun.$`rg -n --hidden --glob '!node_modules/**' --glob '!.git/**' ${pattern} ${pathArg}`.text();
  return output;
}

export function createSmartGrepTool(runtime: RuntimeContext) {
  return tool({
    description:
      "Intelligent grep wrapper. Routes conceptual multi-word queries to semantic search and exact-match/regex queries to ripgrep. Falls back to ripgrep if semantic search is unavailable.",
    args: {
      pattern: tool.schema.string().describe("Pattern or conceptual search query"),
      path: tool.schema.string().optional().describe("Optional search path"),
    },
    async execute(args) {
      const pattern = args.pattern;
      const shouldUseSemantic = runtime.config.smart_grep.enabled && looksConceptual(pattern, runtime.config.smart_grep.min_words_for_semantic);
      if (!shouldUseSemantic) {
        return runRipgrep(pattern, args.path);
      }

      const providerHealthy = await runtime.embedder.healthcheck();
      const stats = runtime.store.stats();
      if (!providerHealthy || stats.chunks === 0) {
        return runRipgrep(pattern, args.path);
      }

      const semanticResults = await hybridSearch(runtime.store, runtime.embedder, pattern, runtime.config.search.top_k, runtime.config);
      const pathFilter = args.path;
      const filtered = typeof pathFilter === "string" ? semanticResults.filter((row) => row.file.startsWith(pathFilter)) : semanticResults;
      if (filtered.length === 0 && runtime.config.smart_grep.fallback_to_grep_on_empty) {
        return runRipgrep(pattern, args.path);
      }

      return filtered
        .map((row) => `${row.file}:${row.startLine}-${row.endLine} score=${row.score.toFixed(4)}\n${row.preview}`)
        .join("\n\n");
    },
  });
}
