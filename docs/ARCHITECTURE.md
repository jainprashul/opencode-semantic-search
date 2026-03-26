# Architecture

## Overview

`opencode-semantic-search` is an OpenCode plugin that adds semantic code search and a smart `grep` override.

Core properties:

- Runtime: Bun + TypeScript (ESM)
- Index storage: SQLite + `sqlite-vec` + FTS5
- Chunking: Tree-sitter boundary chunks with line-based fallback
- Ranking: vector similarity + BM25 + hybrid re-ranking

Main entrypoint: `index.ts`

## Runtime Components

- `index.ts`
  - Loads config from `<worktree>/.opencode/semantic-search.json`.
  - Creates runtime via `createRuntime`.
  - Registers tools: `semantic_search`, `index_status`, `reindex`, and `grep`.
  - Hooks lifecycle events:
    - `session.created` -> `deltaSync(...)`
    - `file.edited` -> `indexSingleFile(...)` (with 500 ms debounce)
    - `file.watcher.updated` -> `indexSingleFile(...)`
  - Guards indexing with a process-local lock (`indexingLock`) to avoid overlapping sync/index runs.

- `src/runtime.ts`
  - Computes project hash from worktree path (SHA-256, first 16 chars).
  - Opens DB at:
    - `<global_cache_dir>/<project-hash>/embeddings.db`
  - Initializes store and embedding provider.

- `src/config.ts`
  - Defines defaults and deep merge for user overrides.
  - Default embedder: Ollama (`http://localhost:11434/v1`, model `nomic-embed-text`, dimensions `768`).

## Data Flow

### 1) Indexing flow

1. `deltaSync` scans files matching include globs and not matching excludes / `.gitignore` (if enabled).
2. For each file:
   - Read file text.
   - Hash full content (`content_hash`).
   - Skip unchanged files.
   - Re-index changed files with `indexSingleFile`.
3. `indexSingleFile`:
   - Skips missing and oversized files (`max_file_size_kb`).
   - Clears existing chunks for that file.
   - Chunks file (`treeSitterChunk` or `fallbackChunk`).
   - Reuses embeddings by `chunk_hash` when possible.
   - Embeds remaining chunks in batches.
   - Writes `files`, `chunks`, `chunks_fts`, `chunk_vec`.
4. Removes deleted files and runs GC cleanup.
5. Updates sync state (`sync_in_progress`, `last_sync`).

### 2) Search flow (`semantic_search`)

1. Expands query text using lightweight keyword hints (`withQueryExpansion`).
2. Embeds query.
3. Runs:
   - Vector KNN search on `chunk_vec`
   - FTS search on `chunks_fts` (BM25 normalized)
4. Merges results by chunk id.
5. Computes hybrid score:
   - weighted vector score
   - weighted BM25 score
   - weighted reciprocal component
   - optional identifier boost if query tokens appear in chunk text
6. Applies threshold and returns top-k with context preview lines.

### 3) Smart grep routing (`grep`)

Router is in `src/tools/smart_grep.ts`.

- Routes to semantic search only when query looks conceptual:
  - enough words (`min_words_for_semantic`)
  - not regex-like
  - not single identifier token
- Falls back to raw `rg` when:
  - conceptual predicate fails
  - embedder healthcheck fails
  - index has zero chunks
  - semantic search returns empty and `fallback_to_grep_on_empty` is enabled

So behavior is intentionally hybrid and safe-by-default.

## Storage Model

Schema in `src/store/schema.sql` plus runtime vector table:

- `files`: path, content hash, indexed timestamp
- `chunks`: per-chunk text, line range, embedding JSON, hash
- `chunks_fts`: FTS5 index over chunk text
- `sync_state`: status flags and `last_sync`
- `sync_state.routing_recent`: ring buffer of latest smart-grep routing outcomes (for diagnostics bundle)
- `chunk_vec` (vec0 virtual table): vector index used for ANN lookup

## Index Lifecycle

- Initial: first `session.created` event performs full delta scan.
- Incremental:
  - `file.edited` and `file.watcher.updated` re-index touched file.
- Rebuild:
  - `reindex()` truncates `files/chunks/chunks_fts/chunk_vec` and runs `deltaSync`.
- Recovery:
  - Deleting a project DB file causes clean rebuild on next session/index run.

## Logging and diagnostics emitted by runtime

- On plugin startup, `client.app.log` emits:
  - service: `opencode-semantic-search`
  - level: `info`
  - message: `Plugin initialized`
  - extra: provider and model
- `index_status()` is the main operational diagnostics API for live health.
- `bun run diagnostic:bundle` prints provider health, index stats, DB path, and recent routing outcomes.
