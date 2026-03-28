# AGENTS.md — Guide for Coding Agents

This file provides conventions and commands for agents working in this repository.

## Project Overview

A semantic search plugin for [OpenCode AI](https://github.com/opencode-ai/opencode). It indexes code files using tree-sitter chunking and embeddings (OpenAI / Ollama), stores vectors in SQLite (sqlite-vec), and exposes search tools via the plugin API.

**Runtime:** Bun (not Node.js)
**Language:** TypeScript, ESM (`"type": "module"`)
**Entry point:** `index.ts`

## Commands

```bash
# Type-check the entire project
bun run typecheck        # alias: bun run check

# Run the plugin (typically via OpenCode host)
bun run index.ts

# Install dependencies
bun install
```

- **No build step** — Bun runs TypeScript directly.
- **No test framework** is configured. If you add tests, prefer `bun test` (built-in runner) with `*.test.ts` files co-located in `src/`.
- **No linter/formatter** is configured. Follow the existing style (see below).

## Project Structure

```
index.ts                  # Plugin entrypoint — wires tools + events
src/
  config.ts               # Plugin config schema + loader
  runtime.ts              # Runtime setup helpers
  types.d.ts              # Ambient type declarations
  embedder/               # Embedding providers (openai.ts, ollama.ts, interface.ts)
  chunker/                # Code chunking (tree-sitter + line-based fallback)
  search/                 # Hybrid search (vector + BM25 ranking, context building)
  store/                  # SQLite wrapper, schema.sql, FTS integration
  indexer/                # Incremental indexing, delta scanning, GC, resume
  tools/                  # Plugin tools: semantic_search, smart_grep, reindex, index_status
```

## Code Style

### Formatting
- **Double quotes** for strings (`"foo"`, not `'foo'`)
- **Semicolons** at end of statements
- **No trailing commas** in function params (match existing code)
- ~100 char soft line limit; wrap long signatures naturally

### Imports
- Use `import type { ... }` for type-only imports (enforced by `verbatimModuleSyntax` in tsconfig)
- Use `import { ... } from "..."` for value imports
- Bare specifiers for npm packages; relative paths for local modules
- No barrel files — import directly from the module that exports

### Types
- `strict: true` is on — all code must type-check cleanly
- Prefer explicit return types on exported functions
- Use `interface` for object shapes, `type` for unions/intersections
- Avoid `any` — use `unknown` + narrowing, or specific types
- `noUncheckedIndexedAccess: true` — always guard indexed access

### Naming
- **Files:** `snake_case.ts` (e.g., `semantic_search.ts`, `smart_grep.ts`)
- **Variables/functions:** `camelCase`
- **Types/interfaces/classes:** `PascalCase`
- **Constants:** `camelCase` (no SCREAMING_CASE unless truly global config)
- **SQL files:** `snake_case.sql`

### Functions & Error Handling
- Prefer `async/await` over raw Promises
- Use early returns to reduce nesting
- Wrap fallible operations in try/catch; log errors with context
- Fallback-first pattern is common — degrade gracefully (e.g., tree-sitter → line chunking, semantic → ripgrep)

### General Patterns
- Small, focused modules — one concern per file
- Factory functions for provider selection (see `createEmbedder` in `src/embedder/interface.ts`)
- Class-based wrappers for stateful resources (see `SqliteStore` in `src/store/sqlite.ts`)
- Config-driven behavior via `src/config.ts` defaults + deep merge
- Keep utility functions local to the file that uses them; don't create shared util files unless truly shared

## TypeScript Config Highlights

Key `tsconfig.json` settings to be aware of:

| Setting | Value | Impact |
|---|---|---|
| `strict` | `true` | Full strict mode |
| `verbatimModuleSyntax` | `true` | Must use `import type` for type imports |
| `noUncheckedIndexedAccess` | `true` | Index signatures return `T | undefined` |
| `noFallthroughCasesInSwitch` | `true` | No silent switch fallthrough |
| `noImplicitOverride` | `true` | Must use `override` keyword |
| `moduleResolution` | `bundler` | Modern ESM resolution |

Run `bun run typecheck` before submitting changes to catch all of the above.

## Adding a New Tool

1. Create `src/tools/your_tool.ts` exporting a tool definition
2. Register it in the tools map in `index.ts`
3. Follow the pattern of existing tools (see `semantic_search.ts` for reference)

## Dependencies

- `@opencode-ai/plugin` — Plugin API (types + runtime)
- `web-tree-sitter` + `tree-sitter-wasms` — Syntax-aware code chunking
- `sqlite-vec` — Vector similarity search in SQLite
- `picomatch` — Glob pattern matching

## Common Pitfalls

- **`verbatimModuleSyntax`** — importing a type without `import type` will fail at runtime. Always check: is this value used at runtime, or only in type positions?
- **`noUncheckedIndexedAccess`** — `arr[0]` returns `T | undefined`. Always guard with `if` or use `?.` before accessing properties.
- **Bun, not Node** — don't use `node:` prefixed imports unless the module requires it. Prefer standard ESM imports.
- **No barrel re-exports** — each module exports its own API. Import from the specific file, not an `index.ts` barrel.
- **Config merging** — config uses deep merge. Partial configs are fine; missing keys fall back to defaults in `src/config.ts`.

## Working with the Plugin API

- Tools are defined as objects with `name`, `description`, `parameters`, and `execute` — see `@opencode-ai/plugin` types.
- Event handlers (`onFileChanged`, etc.) are registered in `index.ts`.
- The plugin receives a context object with access to the host filesystem and shell — use these instead of raw `fs`/`child_process`.
- **TUI feedback:** `ToolContext.metadata()` updates inline tool-call cards during `execute`. For transient OpenCode TUI pop-ups, use the SDK HTTP client (`runtime.opencodeClient.tui.showToast` → POST `/tui/show-toast`); the plugin uses `src/tui_toast.ts` for throttled **progress** toasts during indexing (phase changes + ~2.2s cadence) and for **completion** toasts (session sync summary, reindex done).

## SQL Conventions

- Schema lives in `src/store/schema.sql` — edit there, then the `SqliteStore` class applies it on init.
- Use parameterized queries (`db.query(sql).all(params)`) — never interpolate user input into SQL.
- FTS5 tables mirror the main tables; keep column names in sync.

## Debugging Tips

- Run `bun run typecheck` first — catches most issues before runtime.
- The plugin logs to stderr via the host; add `console.error(...)` for quick debugging.
- SQLite DB is stored in the OpenCode data directory — inspect with `sqlite3` CLI if needed.
- For embedding issues, test the provider directly (e.g., curl the Ollama/OpenAI endpoint) before debugging the plugin layer.

## Verification Checklist

Before submitting changes:

1. `bun run typecheck` — must pass with zero errors
2. Review `import type` usage — runtime imports must not be type-only
3. Guard all indexed access (`arr[i]`, `obj[key]`) for `undefined`
4. Confirm new files follow `snake_case.ts` naming
5. If adding a tool, verify it's registered in `index.ts`

## Learned User Preferences

- For codebase search, prefer the plugin’s semantic path for conceptual or multi-word queries; rely on the ripgrep fallback for exact symbols, tight literals, or when the index or embedder is unavailable.

## Learned Workspace Facts

- OpenCode does not load plugins from `package.json` alone; a TypeScript shim under the project `.opencode/plugins/` directory or under `~/.config/opencode/plugins/` must import this plugin’s entry so the host merges its tools (see `README.md` / `SETUP.md`). End users can run `bunx opencode-semantic-search@latest` (after npm publish) or `bash install.sh` from a clone to generate that shim.
- Tools registered on the plugin object use the keys `semantic_search`, `grep` (smart grep implementation in `src/tools/smart_grep.ts`), `index_status`, `reindex`, and `diagnostic_bundle`. Slash aliases (`/sem-status`, `/sem-search`, etc.) are purely LLM-driven: users add Markdown stubs under `.opencode/commands/` whose bodies tell the assistant which tool to call (see SETUP.md). The `command.execute.before` hook is not used because it does not suppress the LLM invocation in the current plugin API version.
- Resolve bundled assets (e.g. tree-sitter WASM and packages under this plugin’s `node_modules`) from the plugin install directory (e.g. paths anchored with `import.meta.dir`), not `process.cwd()`, because the OpenCode host’s working directory is the user’s open project.
- Config loading merges in order: built-in defaults, then optional `~/.config/opencode/semantic-search.json`, then optional `<worktree>/.opencode/semantic-search.json` (project overrides global for overlapping keys).
- Restart OpenCode after changing merged `semantic-search.json` so the plugin reloads options (e.g. `indexing.embed_concurrency`, embedding settings); config is not hot-reloaded from disk while the host is running.
- The logger supports a `log_file` config option (`logging.log_file` in `semantic-search.json`); it defaults to `~/.cache/opencode/semantic-search/plugin.log` and appends newline-delimited JSON entries. Set it to `null` or `""` in a config override to disable file logging.
- The plugin uses `experimental.chat.system.transform` (fires on every LLM turn) to inject a live `## Semantic Code Search` block into the system prompt with index stats and usage guidance, in addition to `experimental.session.compacting` (fires only during context compaction). Both hooks live in `index.ts`.
