import { fallbackChunk, type Chunk } from "./fallback";

interface AstLikeNode {
  startPosition?: { row: number };
  endPosition?: { row: number };
  text?: string;
  namedChildren?: AstLikeNode[];
  type?: string;
}

function isBoundaryNode(nodeType: string | undefined): boolean {
  if (!nodeType) return false;
  return (
    nodeType.includes("function") ||
    nodeType.includes("class") ||
    nodeType.includes("method") ||
    nodeType.includes("interface") ||
    nodeType.includes("impl")
  );
}

export async function treeSitterChunk(text: string, maxTokens: number, overlapTokens: number): Promise<Chunk[]> {
  // Bun-compatible, best-effort AST mode. If parsing fails, fallback chunking is used.
  try {
    const maybeParserModule = await import("web-tree-sitter");
    if (!maybeParserModule) return fallbackChunk(text, maxTokens, overlapTokens);
    // We intentionally avoid runtime grammar downloads here; fallback remains deterministic.
    // Placeholder for future grammar loading via wasm grammars configured by extension.
    return fallbackChunk(text, maxTokens, overlapTokens);
  } catch {
    return fallbackChunk(text, maxTokens, overlapTokens);
  }
}

export function extractBoundaryChunks(root: AstLikeNode, source: string): Chunk[] {
  const chunks: Chunk[] = [];
  const walk = (node: AstLikeNode): void => {
    if (isBoundaryNode(node.type) && node.text) {
      chunks.push({
        startLine: (node.startPosition?.row ?? 0) + 1,
        endLine: (node.endPosition?.row ?? 0) + 1,
        text: node.text,
      });
    }
    for (const child of node.namedChildren ?? []) walk(child);
  };
  walk(root);
  return chunks.length > 0 ? chunks : fallbackChunk(source, 512, 50);
}
