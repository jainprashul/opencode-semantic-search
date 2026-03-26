export interface Chunk {
  startLine: number;
  endLine: number;
  text: string;
}

export function fallbackChunk(text: string, maxTokens: number, overlapTokens: number): Chunk[] {
  const lines = text.split("\n");
  const chunks: Chunk[] = [];
  const approxChars = Math.max(256, maxTokens * 4);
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
