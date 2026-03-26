# opencode-semantic-search

Local-first semantic search plugin for [OpenCode](https://opencode.ai) — brings Cursor-style codebase understanding to your terminal AI workflow.

## What it does

- **Smart `grep` override** — routes conceptual queries to semantic search; exact patterns go to ripgrep. Zero config change to your workflow.
- **Hybrid ranking** — combines vector ANN, BM25 keyword scoring, and Reciprocal Rank Fusion for high-precision results.
- **True AST chunking** — uses Tree-sitter WASM grammars to split code at function/class boundaries rather than arbitrary line counts.
- **Delta indexing** — on session start, only changed files are re-embedded. Fast, incremental, crash-safe.
- **Local-first** — runs against Ollama by default; no data leaves your machine.

## Quick start

### 1. Prerequisites

- [Bun](https://bun.sh) 1.1+
- [OpenCode](https://opencode.ai) (latest)
- [ripgrep](https://github.com/BurntSushi/ripgrep) (`brew install ripgrep` / `apt install ripgrep`)
- [Ollama](https://ollama.com) (or an OpenAI API key)

### 2. Install

```bash
git clone https://github.com/yourorg/opencode-semantic-search-plugin
cd opencode-semantic-search-plugin

# Project-local install (recommended)
bash install.sh

# Global install — available in every OpenCode session
bash install.sh --global
```

The script handles dependencies, the plugin shim, the Ollama model pull, and a default config. See [SETUP.md](SETUP.md) for all options.

### 3. Start OpenCode

```bash
# Make sure Ollama is running (if using local embeddings)
ollama serve

# Open your project
cd /your/project
opencode
```

The plugin indexes your codebase in the background. Ask the assistant anything — it will use semantic search automatically.

## Tools

| Tool | Description |
|---|---|
| `grep(pattern, ...)` | **Smart override** — semantic-first for concepts, ripgrep for exact matches |
| `semantic_search(query, ...)` | Direct semantic search by intent/concept |
| `index_status()` | Indexing coverage, provider health, database stats |
| `reindex()` | Force a full index rebuild |

## Configuration

Create `.opencode/semantic-search.json` in your project root:

```json
{
  "embedding": {
    "provider": "ollama",
    "model": "nomic-embed-text",
    "dimensions": 768
  }
}
```

For OpenAI or self-hosted endpoints, see [SETUP.md § Embedding Provider Setup](SETUP.md#4-embedding-provider-setup).

## Integration tests

```bash
bun run test:integration
```

Runs two suites: indexing correctness and smart grep routing verification.

## Documentation

Full setup instructions, configuration reference, troubleshooting, and upgrade notes:

**[SETUP.md](SETUP.md)**

## Troubleshooting

| Problem | Fix |
|---|---|
| No semantic results | `ollama serve` + `ollama pull nomic-embed-text`, then call `reindex()` |
| Index empty | Check `index_status()` — wait for startup sync or call `reindex()` |
| Wrong dimensions after model change | Call `reindex()` to rebuild |
| DB corruption | Delete `~/.cache/opencode/semantic-search/<hash>/embeddings.db` |
| `rg` not found | Install ripgrep: `brew install ripgrep` or `apt install ripgrep` |
| Plugin not loading | Check shim path in `.opencode/plugins/`, run `bun run check` |
