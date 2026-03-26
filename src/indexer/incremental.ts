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
  const fileId = store.upsertFile(filePath, fileHash);
  store.clearChunksForFile(fileId);

  const chunks = await chunkFile(filePath, text, config);
  await logger?.debug("indexer.incremental", {
    message: "Chunked file for indexing",
    extra: { filePath, chunkCount: chunks.length }
  });
  const embeddingsInput: string[] = [];
  const chunkHashes: string[] = [];
  for (const chunk of chunks) {
    const chunkHash = sha256(chunk.text);
    chunkHashes.push(chunkHash);
    const cached = store.getChunkByHash(chunkHash);
    if (cached) {
      store.insertChunk(fileId, chunk.startLine, chunk.endLine, chunk.text, chunkHash, cached.embedding);
      continue;
    }
    embeddingsInput.push(withQueryExpansion(chunk.text));
  }

  if (embeddingsInput.length === 0) {
    await logger?.debug("indexer.incremental", {
      message: "No new embeddings needed",
      extra: { filePath, chunkCount: chunks.length, elapsedMs: Date.now() - startedAt }
    });
    return;
  }
  const embeddings = await embedder.embed(embeddingsInput);
  let cursor = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const chunkHash = chunkHashes[i];
    if (!chunk || !chunkHash) continue;
    const cached = store.getChunkByHash(chunkHash);
    if (cached) continue;
    const embedding = embeddings[cursor] ?? [];
    cursor += 1;
    store.insertChunk(fileId, chunk.startLine, chunk.endLine, chunk.text, chunkHash, embedding);
  }
  await logger?.info("indexer.incremental", {
    message: "Indexed file",
    extra: {
      filePath,
      chunkCount: chunks.length,
      embeddedChunks: embeddingsInput.length,
      elapsedMs: Date.now() - startedAt
    }
  });
}
