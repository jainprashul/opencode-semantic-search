# Debugging and Verification

This guide covers runtime diagnostics, troubleshooting, and concrete verification steps.

## Fast verification checklist

Run from plugin repo:

```bash
bun run check
bun run test:integration
bun run diagnostic:bundle
```

Expected outcomes:

- `bun run check` exits 0 with no TypeScript errors.
- `bun run test:integration` exits 0 and prints JSON success payloads, including `"ok":true`.
- `bun run diagnostic:bundle` exits 0 and prints a support bundle JSON with:
  - provider health and model metadata
  - index stats and DB path
  - recent smart-grep routing outcomes

In OpenCode:

1. Start dependencies:

```bash
ollama serve
opencode
```

1. Check plugin health:

- Call `index_status()`
- Expect JSON shape:
  - `provider_healthy: true`
  - `files_indexed > 0`
  - `total_chunks > 0`
  - `embedding_model` matches config

1. Verify semantic retrieval:

- Call `semantic_search("authentication flow")`
- Expect JSON array with `file`, `lines`, `score`, `vector_score`, `bm25_score`, `preview`.

1. Verify smart grep routing:

- Conceptual query: `grep("login retry flow")`
  - Expected: semantic-style scored output (`score=...` and line ranges).
- Exact query: `grep("handleLoginErrorRetry", fixed_strings=true)`
  - Expected: ripgrep-style `<file>:<line>:...` output.

## Diagnostics signals

## Runtime log

On plugin initialization, runtime emits an app log entry:

- service: `opencode-semantic-search`
- level: `info`
- message: `Plugin initialized`
- extra: `provider` and `model`

## Health endpoint equivalent

`index_status()` is the main live diagnostics tool and reports:

- index coverage (`files_indexed`, `total_chunks`)
- sync status (`last_sync`)
- embedder target (`embedding_model`, `embedding_endpoint`)
- embedder health (`provider_healthy`)

## Index location

Per-project DB path:

- `~/.cache/opencode/semantic-search/<project-hash>/embeddings.db`

`<project-hash>` is SHA-256(worktree path), truncated to 16 chars.

## Troubleshooting playbook

### No semantic results

Symptoms:

- `semantic_search(...)` returns empty.
- `grep("conceptual multi word query")` falls back to plain ripgrep output.

Checks:

1. `index_status()`:
   - if `provider_healthy` is `false`, fix embedder connectivity.
   - if `total_chunks` is `0`, index has not populated.
2. Ensure provider is reachable:
   - Ollama: `ollama serve` and `ollama pull <model>`
   - OpenAI: verify env var configured by `api_key_env`
3. Run `reindex()`.

### `grep` not using semantic route

This can be expected. Semantic route only happens for conceptual patterns.

It intentionally stays on ripgrep for:

- regex-like strings (`.*`, `[]`, etc.)
- single token identifiers
- short queries under `smart_grep.min_words_for_semantic`

It also falls back when embedder/index are unavailable.

### Empty/low index coverage

Checks:

- validate include/exclude globs in config
- verify file sizes are under `indexing.max_file_size_kb`
- if `respect_gitignore` is true, ensure `.gitignore` is not excluding needed source files

Action:

- adjust config
- run `reindex()`

### Mismatch after model change

If you changed embedding model/provider/dimensions, run `reindex()` to rebuild vectors.

### Corrupt or stale local DB

1. Stop active OpenCode session.
2. Delete project DB file under cache directory.
3. Restart OpenCode and let `session.created` indexing run, or call `reindex()`.

## Deep verification commands

From plugin repository:

```bash
# Type safety
bun run typecheck

# Indexing integration suite
bun run test:integration:index

# Smart grep routing integration suite
bun run test:integration:routing

# One-shot diagnostics bundle
bun run diagnostic:bundle
```

Expected:

- Each command exits 0.
- Integration scripts print JSON success summary to stdout.
- Diagnostic bundle prints one JSON object for easy copy/paste into support tickets.

## What to include in bug reports

- output of `index_status()`
- output of `bun run diagnostic:bundle`
- provider mode (`ollama` vs `openai`) and model
- relevant config (`.opencode/semantic-search.json`)
- whether `bun run test:integration` passes locally
- whether issue reproduces after `reindex()`
