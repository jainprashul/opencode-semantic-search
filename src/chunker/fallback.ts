export interface Chunk {
  startLine: number;
  endLine: number;
  text: string;
}

/** Conservative char budget so estimated tokens stay under `maxContextTokens` (≈3 chars/token worst case). */
export function maxEmbeddingChunkChars(
  chunkingMaxTokens: number,
  maxContextTokens: number
): number {
  const fromChunking = Math.max(256, chunkingMaxTokens * 4);
  const hardCeiling = maxContextTokens * 3;
  return Math.min(fromChunking, hardCeiling);
}

export function fallbackChunk(
  text: string,
  maxTokens: number,
  overlapTokens: number,
  maxContextTokens = 8192
): Chunk[] {
  const lines = text.split("\n");
  const chunks: Chunk[] = [];
  const approxChars = maxEmbeddingChunkChars(maxTokens, maxContextTokens);
  const overlapChars = Math.max(0, overlapTokens * 4);

  let startLine = 1;
  let cursor = 0;
  while (cursor < text.length) {
    const end = Math.min(text.length, cursor + approxChars);
    const body = text.slice(cursor, end);
    const consumedLines = body.split("\n").length;
    chunks.push({
      startLine,
      endLine: Math.min(lines.length, startLine + consumedLines - 1),
      text: body,
    });
    if (end >= text.length) break;
    cursor = Math.max(0, end - overlapChars);
    startLine = Math.min(lines.length, startLine + consumedLines - 1);
  }
  return chunks;
}

/** Splits one chunk if it exceeds the embedding char budget (e.g. large tree-sitter boundaries). */
export function splitChunkToMaxSize(
  chunk: Chunk,
  maxTokens: number,
  overlapTokens: number,
  maxContextTokens: number
): Chunk[] {
  const approxChars = maxEmbeddingChunkChars(maxTokens, maxContextTokens);
  if (chunk.text.length <= approxChars) {
    return [chunk];
  }
  const parts = fallbackChunk(chunk.text, maxTokens, overlapTokens, maxContextTokens);
  const lineOffset = chunk.startLine - 1;
  return parts.map((p) => ({
    startLine: p.startLine + lineOffset,
    endLine: p.endLine + lineOffset,
    text: p.text,
  }));
}

export function enforceChunkSizeLimits(
  chunks: Chunk[],
  maxTokens: number,
  overlapTokens: number,
  maxContextTokens: number
): Chunk[] {
  const out: Chunk[] = [];
  for (const c of chunks) {
    out.push(...splitChunkToMaxSize(c, maxTokens, overlapTokens, maxContextTokens));
  }
  return out;
}
