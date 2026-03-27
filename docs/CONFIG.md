# Configuration Reference

Configuration file path:

- `<worktree>/.opencode/semantic-search.json`

Loader behavior:

- `src/config.ts` deep-merges user config over defaults.
- Invalid/missing JSON falls back silently to defaults.

## Default configuration

```json
{
  "logging": {
    "enabled": true,
    "level": "info",
    "verbose_paths": []
  },
  "embedding": {
    "provider": "ollama",
    "api_base": "http://localhost:11434/v1",
    "model": "nomic-embed-text",
    "dimensions": 768,
    "batch_size": 10,
    "query_prefix": "search_query: "
  },
  "chunking": {
    "max_tokens": 512,
    "overlap_tokens": 50
  },
  "indexing": {
    "include": ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx", "**/*.py", "**/*.go", "**/*.rs", "**/*.java"],
    "exclude": ["node_modules/**", "dist/**", ".git/**", "**/*.min.js"],
    "respect_gitignore": true,
    "max_file_size_kb": 500,
    "concurrency": 4
  },
  "search": {
    "top_k": 10,
    "similarity_threshold": 0.35,
    "context_lines": 3,
    "hybrid": {
      "weight_vector": 0.4,
      "weight_bm25": 0.3,
      "weight_rrf": 0.3,
      "identifier_boost": 1.5
    }
  },
  "smart_grep": {
    "enabled": true,
    "min_words_for_semantic": 2,
    "fallback_to_grep_on_empty": true
  },
  "storage": {
    "global_cache_dir": "~/.cache/opencode/semantic-search"
  }
}
```

Notes:

- `logging.level` supports `debug`, `info`, `warn`, `error`.
- `logging.verbose_paths` applies only to debug logs and filters path-based debug events.
- `indexing.concurrency` bounds parallel workers during delta sync (hash scan + `indexSingleFile`), default `4`.
- `embedding.query_prefix` is currently defined but not directly applied during embedding requests.
- `storage.global_cache_dir` is expanded from OS home by default in code.

## Provider examples

### Ollama (default)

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

### OpenAI

```json
{
  "embedding": {
    "provider": "openai",
    "api_base": "https://api.openai.com/v1",
    "model": "text-embedding-3-small",
    "api_key_env": "OPENAI_API_KEY",
    "dimensions": 1536
  }
}
```

If provider/model/dimensions change for an existing project index, run `reindex()`.

## Install script usage

Script: `install.sh`

```bash
bash install.sh [--global] [--ollama-model MODEL] [--openai-key-env VAR] [--skip-ollama]
```

Flags:

- `--global`
  - Installs plugin shim to `~/.config/opencode/plugins/opencode-semantic-search.ts`.
  - Use this for all-projects installation.
- `--ollama-model MODEL`
  - Model to pull when Ollama setup is enabled.
- `--openai-key-env VAR`
  - Uses OpenAI embedder config and skips Ollama checks.
  - Example: `--openai-key-env OPENAI_API_KEY`
- `--skip-ollama`
  - Skips Ollama checks/model pull.

Examples:

```bash
# default (project-local)
bash install.sh

# explicit global
bash install.sh --global

# OpenAI setup
bash install.sh --openai-key-env OPENAI_API_KEY

# custom Ollama model
bash install.sh --ollama-model nomic-embed-text
```

Installer side effects:

1. Validates prerequisites (`bun`, `rg`, optional `ollama`, optional `opencode`).
2. Runs `bun install --frozen-lockfile`.
3. Writes plugin shim that re-exports plugin from this repo path.
4. Optionally pulls Ollama model.
5. Writes `.opencode/semantic-search.json` only for local installs (currently not default).
6. For local installs, appends shim path to `.gitignore` when missing.
7. Runs `bun run test:integration`.

## Useful scripts

```bash
# Type check
bun run check

# Integration tests
bun run test:integration

# One-shot support bundle
bun run diagnostic:bundle
```
