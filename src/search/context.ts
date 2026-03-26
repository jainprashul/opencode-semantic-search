export interface ContextSlice {
  startLine: number;
  endLine: number;
  preview: string;
}

export function buildContextPreview(fullText: string, startLine: number, endLine: number, contextLines: number): ContextSlice {
  const lines = fullText.split("\n");
  const from = Math.max(1, startLine - contextLines);
  const to = Math.min(lines.length, endLine + contextLines);
  const preview = lines.slice(from - 1, to).join("\n");
  return {
    startLine: from,
    endLine: to,
    preview,
  };
}
