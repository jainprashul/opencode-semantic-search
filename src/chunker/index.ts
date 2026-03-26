import path from "node:path";
import type { PluginConfig } from "../config";
import { fallbackChunk, type Chunk } from "./fallback";
import { treeSitterChunk } from "./treesitter";

const astExtensions = new Set([".ts", ".tsx", ".js", ".jsx", ".py", ".go", ".rs", ".java"]);

export async function chunkFile(filePath: string, text: string, config: PluginConfig): Promise<Chunk[]> {
  const ext = path.extname(filePath).toLowerCase();
  if (astExtensions.has(ext)) {
    return treeSitterChunk(filePath, text, config.chunking.max_tokens, config.chunking.overlap_tokens);
  }
  return fallbackChunk(text, config.chunking.max_tokens, config.chunking.overlap_tokens);
}
