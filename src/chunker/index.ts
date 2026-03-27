import path from "node:path";
import type { PluginConfig } from "../config";
import { enforceChunkSizeLimits, fallbackChunk, type Chunk } from "./fallback";
import { treeSitterChunk } from "./treesitter";

const astExtensions = new Set([".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".rs", ".java"]);

export async function chunkFile(filePath: string, text: string, config: PluginConfig): Promise<Chunk[]> {
  const { max_tokens: maxTokens, overlap_tokens: overlapTokens } = config.chunking;
  const maxContextTokens = config.embedding.max_context_tokens;
  const ext = path.extname(filePath).toLowerCase();
  const raw = astExtensions.has(ext)
    ? await treeSitterChunk(filePath, text, maxTokens, overlapTokens, maxContextTokens)
    : fallbackChunk(text, maxTokens, overlapTokens, maxContextTokens);
  return enforceChunkSizeLimits(raw, maxTokens, overlapTokens, maxContextTokens);
}
