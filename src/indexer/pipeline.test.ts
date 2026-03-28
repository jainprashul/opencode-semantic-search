import fs from "node:fs";
import path from "node:path";
import { test, expect } from "bun:test";
import { defaultConfig } from "../config";
import type { Embedder } from "../embedder/interface";
import type { DeltaProgressPayload } from "../runtime";
import { SemanticStore } from "../store/sqlite";
import { chunked } from "../embedder/interface";
import { runIndexingPipeline } from "./pipeline";

const dim = defaultConfig.embedding.dimensions;

const mockEmbedder: Embedder = {
  async embed(texts: string[]) {
    return texts.map(() => new Array<number>(dim).fill(0.01));
  },
  async healthcheck() {
    return true;
  },
};

function schemaPath(): string {
  return path.join(import.meta.dir, "../store/schema.sql");
}

test("runIndexingPipeline writes one file and chunks", async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "sem-pipe-"));
  const dbPath = path.join(dir, "idx.sqlite");
  const store = new SemanticStore(dbPath, schemaPath());
  const filePath = path.join(dir, "hello.ts");
  fs.writeFileSync(filePath, "export const x = 1;\n");

  const result = await runIndexingPipeline([filePath], store, mockEmbedder, defaultConfig, {});
  expect(result.indexed).toBe(1);
  expect(result.failed.length).toBe(0);

  const stats = store.stats();
  expect(stats.files).toBe(1);
  expect(stats.chunks).toBeGreaterThan(0);
  store.close();
});

test("runIndexingPipeline handles multiple files with cross-file embedding batches", async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "sem-pipe-"));
  const dbPath = path.join(dir, "idx2.sqlite");
  const store = new SemanticStore(dbPath, schemaPath());
  const a = path.join(dir, "a.ts");
  const b = path.join(dir, "b.ts");
  fs.writeFileSync(a, "export const a = 1;\n");
  fs.writeFileSync(b, "export const b = 2;\n");

  const cfg = {
    ...defaultConfig,
    embedding: { ...defaultConfig.embedding, batch_size: 2 },
    indexing: { ...defaultConfig.indexing, concurrency: 2, embed_concurrency: 2 },
  };

  const result = await runIndexingPipeline([a, b], store, mockEmbedder, cfg, {});
  expect(result.indexed).toBe(2);
  expect(result.failed.length).toBe(0);
  expect(store.stats().files).toBe(2);
  store.close();
});

test("chunked batch size 0 does not hang (regression)", () => {
  const out = chunked([1, 2, 3, 4], 0);
  expect(out.length).toBeGreaterThan(0);
  expect(out.flat().length).toBe(4);
});

test("runIndexingPipeline writes each file once and progress is monotonic with cache-heavy mix", async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "sem-pipe-"));
  const files: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const fp = path.join(dir, `f-${i}.ts`);
    fs.writeFileSync(fp, `export const v${i} = ${i};\n`);
    files.push(fp);
  }

  const writeCalls: string[] = [];
  let chunkLookupCalls = 0;
  const fakeStore = {
    getChunkByHash(_chunkHash: string): { embedding: number[] } | null {
      chunkLookupCalls += 1;
      if (chunkLookupCalls <= 8) {
        return { embedding: new Array<number>(dim).fill(0.25) };
      }
      return null;
    },
    writeFileAndChunks(filePath: string): number {
      writeCalls.push(filePath);
      return writeCalls.length;
    },
  } as unknown as SemanticStore;

  const variableEmbedder: Embedder = {
    async embed(texts: string[]) {
      await Bun.sleep(5);
      return texts.map(() => new Array<number>(dim).fill(0.02));
    },
    async healthcheck() {
      return true;
    },
  };

  const progress: DeltaProgressPayload[] = [];
  const cfg = {
    ...defaultConfig,
    embedding: { ...defaultConfig.embedding, batch_size: 1 },
    indexing: { ...defaultConfig.indexing, concurrency: 1, embed_concurrency: 2 },
  };
  const result = await runIndexingPipeline(files, fakeStore, variableEmbedder, cfg, {
    onProgress(update) {
      progress.push(update);
    },
  });

  expect(result.failed.length).toBe(0);
  expect(result.indexed).toBe(10);
  expect(writeCalls.length).toBe(10);
  expect(new Set(writeCalls).size).toBe(10);
  const currentValues = progress.map((p) => p.current);
  for (let i = 1; i < currentValues.length; i += 1) {
    expect(currentValues[i]).toBeGreaterThanOrEqual(currentValues[i - 1] ?? 0);
  }
});
