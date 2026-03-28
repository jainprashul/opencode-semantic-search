import type { PluginConfig } from "../config";
import { withQueryExpansion, type Embedder } from "../embedder/interface";
import type { SearchRow, SemanticStore } from "../store/sqlite";

export interface RankedResult {
  file: string;
  startLine: number;
  endLine: number;
  score: number;
  vectorScore: number;
  bm25Score: number;
  preview: string;
}

function identifierBoost(query: string, text: string, base: number, factor: number): number {
  const tokens = query
    .split(/\W+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const hasIdentifier = tokens.some((token) => text.includes(token));
  return hasIdentifier ? base * factor : base;
}

function rankRow(row: SearchRow, query: string, config: PluginConfig): number {
  const score =
    config.search.hybrid.weight_vector * row.vectorScore +
    config.search.hybrid.weight_bm25 * row.bm25Score +
    config.search.hybrid.weight_rrf * (1 / (1 + row.vectorScore + row.bm25Score));
  return identifierBoost(query, row.text, score, config.search.hybrid.identifier_boost);
}

export async function hybridSearch(
  store: SemanticStore,
  embedder: Embedder,
  query: string,
  topK: number,
  config: PluginConfig,
): Promise<RankedResult[]> {
  const [queryEmbedding] = await embedder.embed([withQueryExpansion(query)]);
  const multiplier = config.search.hybrid.candidate_multiplier ?? 1.5;
  const rows = store.searchHybrid(queryEmbedding ?? [], query, Math.ceil(topK * multiplier));
  const sorted = rows
    .map((row) => {
      const score = rankRow(row, query, config);
      return {
        file: row.filePath,
        startLine: row.startLine,
        endLine: row.endLine,
        score,
        vectorScore: row.vectorScore,
        bm25Score: row.bm25Score,
        preview: row.text,
      };
    })
    .filter((row) => row.score >= config.search.similarity_threshold)
    .sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const deduped = sorted.filter((r) => {
    const key = r.preview.trim().slice(0, 120);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return deduped.slice(0, topK);
}
