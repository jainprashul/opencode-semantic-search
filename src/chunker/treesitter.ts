import { fallbackChunk, type Chunk } from "./fallback";
import path from "node:path";
import { Language, Parser } from "web-tree-sitter";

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

const EXT_TO_WASM: Record<string, string> = {
  ".ts": "tree-sitter-typescript.wasm",
  ".tsx": "tree-sitter-tsx.wasm",
  ".js": "tree-sitter-javascript.wasm",
  ".jsx": "tree-sitter-javascript.wasm",
  ".py": "tree-sitter-python.wasm",
  ".go": "tree-sitter-go.wasm",
  ".rs": "tree-sitter-rust.wasm",
  ".java": "tree-sitter-java.wasm",
};

let parserReady = false;
const languageCache = new Map<string, Language>();

const pluginRoot = path.resolve(import.meta.dir, "../..");

async function initParser(): Promise<void> {
  if (parserReady) return;
  const wasmPath = path.join(pluginRoot, "node_modules", "web-tree-sitter", "web-tree-sitter.wasm");
  await Parser.init({
    locateFile: () => wasmPath,
  });
  parserReady = true;
}

async function loadLanguageForExtension(extension: string): Promise<Language | null> {
  const wasmFile = EXT_TO_WASM[extension];
  if (!wasmFile) return null;
  const cached = languageCache.get(wasmFile);
  if (cached) return cached;
  const wasmPath = path.join(pluginRoot, "node_modules", "@vscode", "tree-sitter-wasm", "wasm", wasmFile);
  const lang = await Language.load(wasmPath);
  languageCache.set(wasmFile, lang);
  return lang;
}

function maybeCollectBoundary(node: AstLikeNode): boolean {
  return isBoundaryNode(node.type) && Boolean(node.text);
}

function collectBoundaryChunks(root: AstLikeNode): Chunk[] {
  const out: Chunk[] = [];
  const walk = (node: AstLikeNode): void => {
    if (maybeCollectBoundary(node)) {
      out.push({
        startLine: (node.startPosition?.row ?? 0) + 1,
        endLine: (node.endPosition?.row ?? 0) + 1,
        text: node.text ?? "",
      });
    }
    for (const child of node.namedChildren ?? []) walk(child);
  };
  walk(root);
  return out;
}

export async function treeSitterChunk(
  filePath: string,
  text: string,
  maxTokens: number,
  overlapTokens: number,
  maxContextTokens: number
): Promise<Chunk[]> {
  try {
    await initParser();
    const ext = path.extname(filePath).toLowerCase();
    const language = await loadLanguageForExtension(ext);
    if (!language) return fallbackChunk(text, maxTokens, overlapTokens, maxContextTokens);
    const parser = new Parser();
    parser.setLanguage(language);
    const tree = parser.parse(text);
    const boundaries = tree?.rootNode ? collectBoundaryChunks(tree.rootNode as unknown as AstLikeNode) : [];
    parser.delete();
    tree?.delete();
    if (boundaries.length === 0) return fallbackChunk(text, maxTokens, overlapTokens, maxContextTokens);
    return boundaries;
  } catch {
    return fallbackChunk(text, maxTokens, overlapTokens, maxContextTokens);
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
  return chunks.length > 0 ? chunks : fallbackChunk(source, 512, 50, 8192);
}
