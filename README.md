# OpenCode Semantic Search Plugin

Local-first semantic search plugin for OpenCode with:
- hybrid ranking (vector + BM25),
- startup delta indexing,
- smart `grep` override with fallback to ripgrep,
- `semantic_search`, `index_status`, and `reindex` tools.

## Install

```bash
bun install
```

## Use in OpenCode

Place or symlink this plugin into one of:
- `.opencode/plugins/` (project-level), or
- `~/.config/opencode/plugins/` (global).

Create optional config at `.opencode/semantic-search.json`:

```json
{
  "embedding": {
    "provider": "ollama",
    "api_base": "http://localhost:11434/v1",
    "model": "nomic-embed-text",
    "dimensions": 768
  }
}
```

## Ollama quickstart

```bash
ollama serve
ollama pull nomic-embed-text
```

## Commands (tools)

- `semantic_search(query, top_k?, threshold?, path?)`
- `index_status()`
- `reindex()`
- `grep(pattern, path?)` (override; semantic-first with fallback)

## Troubleshooting

- Ollama down: plugin falls back to keyword/grep path.
- Index stale: call `reindex()`.
- DB corruption: delete `~/.cache/opencode/semantic-search/<project-hash>/embeddings.db`.
- Bun compat: uses `bun:sqlite` + `sqlite-vec` fallback (not `better-sqlite3`).
