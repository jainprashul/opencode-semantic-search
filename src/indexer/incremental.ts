import crypto from "node:crypto";
import type { PluginConfig } from "../config";
import { chunkFile } from "../chunker";
import { withQueryExpansion, type Embedder } from "../embedder/interface";
import type { Logger } from "../logger";
import type { SemanticStore } from "../store/sqlite";

function sha256(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export async function indexSingleFile(
  filePath: string,
  store: SemanticStore,
  embedder: Embedder,
  config: PluginConfig,
  logger?: Logger
): Promise<void> {
  const startedAt = Date.now();
  const file = Bun.file(filePath);
  if (!(await file.exists())) {
    await logger?.debug("indexer.incremental", {
      message: "Skipped missing file",
      extra: { filePath }
    });
    return;
  }
  const stat = await file.stat();
  if (stat.size / 1024 > config.indexing.max_file_size_kb) {
    await logger?.debug("indexer.incremental", {
      message: "Skipped oversized file",
      extra: { filePath, sizeBytes: stat.size, maxFileSizeKb: config.indexing.max_file_size_kb }
    });
    return;
  }

  const text = await file.text();
  const fileHash = sha256(text);

  const chunks = await chunkFile(filePath, text, config);
  await logger?.debug("indexer.incremental", {
    message: "Chunked file for indexing",
    extra: { filePath, chunkCount: chunks.length }
  });

  const toEmbed: string[] = [];
  const meta = chunks.map((chunk) => {
    const chunkHash = sha256(chunk.text);
    const cached = store.getChunkByHash(chunkHash);
    if (!cached) {
      toEmbed.push(withQueryExpansion(chunk.text));
    }
    return { chunk, chunkHash, cached };
  });

  const embeddings = toEmbed.length > 0 ? await embedder.embed(toEmbed) : [];
  let cursor = 0;
  const writes: Array<{
    startLine: number;
    endLine: number;
    text: string;
    chunkHash: string;
    embedding: number[];
  }> = [];
  for (const m of meta) {
    if (m.cached) {
      writes.push({
        startLine: m.chunk.startLine,
        endLine: m.chunk.endLine,
        text: m.chunk.text,
        chunkHash: m.chunkHash,
        embedding: m.cached.embedding,
      });
      continue;
    }
    const embedding = embeddings[cursor] ?? [];
    cursor += 1;
    writes.push({
      startLine: m.chunk.startLine,
      endLine: m.chunk.endLine,
      text: m.chunk.text,
      chunkHash: m.chunkHash,
      embedding,
    });
  }

  store.writeFileAndChunks(filePath, fileHash, writes);

  if (toEmbed.length === 0) {
    await logger?.debug("indexer.incremental", {
      message: "No new embeddings needed",
      extra: { filePath, chunkCount: chunks.length, elapsedMs: Date.now() - startedAt }
    });
    return;
  }
  await logger?.info("indexer.incremental", {
    message: "Indexed file",
    extra: {
      filePath,
      chunkCount: chunks.length,
      embeddedChunks: toEmbed.length,
      elapsedMs: Date.now() - startedAt
    }
  });
}
