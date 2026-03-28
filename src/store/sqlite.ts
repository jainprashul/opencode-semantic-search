import { Database } from "bun:sqlite";
import { load as loadSqliteVec } from "sqlite-vec";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Logger } from "../logger";

export interface SearchRow {
  chunkId: number;
  filePath: string;
  startLine: number;
  endLine: number;
  text: string;
  vectorScore: number;
  bm25Score: number;
}

export function projectHash(worktree: string): string {
  return crypto.createHash("sha256").update(worktree).digest("hex").slice(0, 16);
}

function loadSchema(db: Database, schemaFile: string): void {
  const sql = fs.readFileSync(schemaFile, "utf8");
  db.exec(sql);
}

export class SemanticStore {
  public readonly db: Database;
  private readonly logger?: Logger;

  constructor(dbPath: string, schemaFile: string, logger?: Logger) {
    this.logger = logger;
    try {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      this.db = new Database(dbPath, { create: true });
      this.db.exec("PRAGMA journal_mode=WAL;");
      this.db.exec("PRAGMA busy_timeout=5000;");
      this.db.exec("PRAGMA foreign_keys=ON;");
      loadSqliteVec(this.db as never);
      loadSchema(this.db, schemaFile);
      this.db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS chunk_vec USING vec0(chunk_id INTEGER, embedding FLOAT[768]);");
      void this.logger?.info("store.sqlite", {
        message: "Database initialized",
        extra: { dbPath }
      });
    } catch (error) {
      void this.logger?.error("store.sqlite", {
        message: "Database open/init failed",
        extra: { dbPath, schemaFile },
        error
      });
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }

  getSyncState(key: string): string | null {
    const row = this.db.query("SELECT value FROM sync_state WHERE key = ?").get(key) as { value: string } | null;
    return row?.value ?? null;
  }

  setSyncState(key: string, value: string): void {
    this.db.query("INSERT INTO sync_state(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
  }

  upsertFile(filePath: string, contentHash: string): number {
    const now = Date.now();
    this.db.query(
      "INSERT INTO files(path, content_hash, indexed_at) VALUES(?, ?, ?) ON CONFLICT(path) DO UPDATE SET content_hash=excluded.content_hash, indexed_at=excluded.indexed_at",
    ).run(filePath, contentHash, now);
    const row = this.db.query("SELECT id FROM files WHERE path = ?").get(filePath) as { id: number };
    return row.id;
  }

  removeMissingFiles(existing: Set<string>): void {
    const rows = this.db.query("SELECT path FROM files").all() as Array<{ path: string }>;
    for (const row of rows) {
      if (existing.has(row.path)) continue;
      this.db.query("DELETE FROM files WHERE path = ?").run(row.path);
    }
  }

  clearChunksForFile(fileId: number): void {
    const chunkRows = this.db.query("SELECT id FROM chunks WHERE file_id = ?").all(fileId) as Array<{ id: number }>;
    for (const row of chunkRows) {
      this.db.query("DELETE FROM chunks_fts WHERE chunk_id = ?").run(row.id);
      this.db.query("DELETE FROM chunk_vec WHERE chunk_id = ?").run(row.id);
    }
    this.db.query("DELETE FROM chunks WHERE file_id = ?").run(fileId);
  }

  /**
   * Replace all chunks for a file atomically: clear existing rows then insert new ones.
   * Use for indexing so concurrent workers do not interleave deletes/inserts.
   */
  writeFileChunks(
    fileId: number,
    writes: Array<{ startLine: number; endLine: number; text: string; chunkHash: string; embedding: number[] }>
  ): void {
    const tx = this.db.transaction(() => {
      this.clearChunksForFile(fileId);
      for (const w of writes) {
        this.insertChunk(fileId, w.startLine, w.endLine, w.text, w.chunkHash, w.embedding);
      }
    });
    tx();
  }

  /**
   * Upsert the file record AND replace all its chunks in one atomic transaction.
   * Prevents the atomicity gap where `upsertFile` commits a new content_hash before
   * `writeFileChunks` succeeds — which would permanently hide the file from future
   * delta scans if the chunk write later fails.
   */
  writeFileAndChunks(
    filePath: string,
    contentHash: string,
    writes: Array<{ startLine: number; endLine: number; text: string; chunkHash: string; embedding: number[] }>
  ): number {
    let fileId = 0;
    const tx = this.db.transaction(() => {
      fileId = this.upsertFile(filePath, contentHash);
      this.clearChunksForFile(fileId);
      for (const w of writes) {
        this.insertChunk(fileId, w.startLine, w.endLine, w.text, w.chunkHash, w.embedding);
      }
    });
    tx();
    return fileId;
  }

  insertChunk(fileId: number, startLine: number, endLine: number, text: string, chunkHash: string, embedding: number[]): number {
    this.db
      .query("INSERT OR REPLACE INTO chunks(file_id, start_line, end_line, text, chunk_hash, embedding) VALUES(?, ?, ?, ?, ?, ?)")
      .run(fileId, startLine, endLine, text, chunkHash, JSON.stringify(embedding));
    const row = this.db.query("SELECT id FROM chunks WHERE chunk_hash = ?").get(chunkHash) as { id: number };
    const vecLiteral = JSON.stringify(embedding);
    this.db.query("INSERT OR REPLACE INTO chunk_vec(chunk_id, embedding) VALUES(?, ?)").run(row.id, vecLiteral);
    this.db.query("INSERT OR REPLACE INTO chunks_fts(rowid, text, chunk_id) VALUES(?, ?, ?)").run(row.id, text, row.id);
    return row.id;
  }

  getChunkByHash(chunkHash: string): { embedding: number[] } | null {
    const row = this.db.query("SELECT embedding FROM chunks WHERE chunk_hash = ?").get(chunkHash) as { embedding: string } | null;
    if (!row) return null;
    return { embedding: JSON.parse(row.embedding) as number[] };
  }

  stats(): { files: number; chunks: number; lastSync: string | null } {
    const files = (this.db.query("SELECT COUNT(*) AS c FROM files").get() as { c: number }).c;
    const chunks = (this.db.query("SELECT COUNT(*) AS c FROM chunks").get() as { c: number }).c;
    const lastSync = this.getSyncState("last_sync");
    return { files, chunks, lastSync };
  }

  searchHybrid(queryEmbedding: number[], queryText: string, topK: number): SearchRow[] {
    const vecRows = this.db
      .query(
        `
      SELECT c.id as chunkId, f.path as filePath, c.start_line as startLine, c.end_line as endLine, c.text as text,
             (1.0 / (1.0 + distance)) as vectorScore
      FROM chunk_vec v
      JOIN chunks c ON c.id = v.chunk_id
      JOIN files f ON f.id = c.file_id
      WHERE v.embedding MATCH ?
        AND v.k = ?
      ORDER BY distance
      `,
      )
      .all(JSON.stringify(queryEmbedding), topK) as Array<Omit<SearchRow, "bm25Score">>;

    const bm25Rows = this.db
      .query(
        `
      SELECT c.id as chunkId, f.path as filePath, c.start_line as startLine, c.end_line as endLine, c.text as text,
             bm25(chunks_fts) as score
      FROM chunks_fts
      JOIN chunks c ON c.id = chunks_fts.chunk_id
      JOIN files f ON f.id = c.file_id
      WHERE chunks_fts MATCH ?
      ORDER BY score
      LIMIT ?
      `,
      )
      .all(queryText, topK) as Array<{ chunkId: number; filePath: string; startLine: number; endLine: number; text: string; score: number }>;

    const merged = new Map<number, SearchRow>();
    for (const row of vecRows) merged.set(row.chunkId, { ...row, bm25Score: 0 });
    for (const row of bm25Rows) {
      const existing = merged.get(row.chunkId);
      const normalizedBm25 = 1 / (1 + Math.max(0, row.score));
      if (!existing) {
        merged.set(row.chunkId, {
          chunkId: row.chunkId,
          filePath: row.filePath,
          startLine: row.startLine,
          endLine: row.endLine,
          text: row.text,
          vectorScore: 0,
          bm25Score: normalizedBm25,
        });
      } else {
        existing.bm25Score = normalizedBm25;
      }
    }
    return [...merged.values()];
  }
}
