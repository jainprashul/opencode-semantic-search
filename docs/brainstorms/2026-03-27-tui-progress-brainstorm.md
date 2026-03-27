---
date: 2026-03-27
topic: tui-progress-popups
---

# TUI Progress Popups: Tool Cards & Indexing Progress

## What We're Building

Live, animated tool-call cards and indexing progress displays inside OpenCode's TUI — using the plugin API's native `context.metadata()` mechanism. Every tool invocation and every indexing operation will update a visible card in real-time rather than silently completing in the background.

## The Key API Mechanism

`ToolContext.metadata({ title, metadata })` — called inside a tool's `execute()` — updates the OpenCode TUI card for that tool call live. Multiple calls during execution create an animated progress effect:

```
[reindex]  scanning files…               ← first metadata() call
[reindex]  indexing 47 / 312 files…      ← second call (polled)
[reindex]  indexing 212 / 312 files…     ← third call
[reindex]  done — 312 files, 4,821 chunks ← final result
```

## Three Surfaces

### 1. Tool Call Cards (all tools)

Each tool's `execute(args, context)` currently ignores `context`. We wire it in:

| Tool | Card title phases |
|------|-------------------|
| `semantic_search` | `embedding query…` → `searching 4821 chunks…` → `3 results (128ms)` |
| `grep` | `running ripgrep…` → `12 matches in 4 files` |
| `reindex` | `clearing index…` → `scanning files…` → `indexing N/Total…` → `done` |
| `index_status` | (instant — just rich formatted output, no phases needed) |
| `diagnostic_bundle` | `collecting diagnostics…` → `bundle ready` |

### 2. Indexing Progress Channel (RuntimeContext)

Add an `IndexingProgress` shape to `RuntimeContext`. Any subsystem (deltaSync, incremental, reindex tool) writes to it. The `reindex` tool polls it via `setInterval` + `context.metadata()`. `index_status` reads it to show background sync progress.

```ts
interface IndexingProgress {
  phase: "idle" | "scanning" | "indexing" | "gc" | "done";
  current: number;   // files processed so far
  total: number;     // total files found
  startedAt: number; // ms timestamp
  label?: string;    // e.g. current file basename
}
```

### 3. Rich `index_status` Output

Replace the raw JSON dump with a structured markdown card:

```
## Semantic Index Status

| Field           | Value                        |
|-----------------|------------------------------|
| Files indexed   | 312                          |
| Chunks          | 4,821                        |
| Last sync       | 2026-03-27 09:14:32          |
| Provider        | openai / text-embedding-3-s  |
| Embedder health | ✓ healthy                    |
| Background sync | indexing 47/312 files…       |  ← from IndexingProgress
```

## Why This Approach

Approach A (metadata-only, no runtime channel) couldn't surface background indexing progress — session startup delta sync has no `context`. Approach B adds a small `IndexingProgress` object to the runtime so background and tool-triggered indexing share the same progress state.

Cost: ~20 lines for the progress channel, plus wiring `context` into each tool.

## Key Decisions

- **No new dependencies** — `context.metadata()` is already in the plugin API
- **Polling in reindex tool** (`setInterval` ~500ms) — avoids threading the context deep into deltaSync; decoupled
- **`deltaSync` gets an optional `onProgress` callback** — `(current: number, total: number, label: string) => void` — called per file; both the runtime channel writer and the tool poller read it
- **`index_status` returns markdown** — not JSON — since it's a human-facing status card, not a structured data tool
- **Background sync progress visible via `index_status`** — users can call it any time to see where a background sync is

## Open Questions

- Does OpenCode render markdown tables inside tool result cards, or does it need plain text? (If plain text, use ASCII box-drawing instead)
- Should `semantic_search` show a progress bar during embedding (single embedding call, fast) or just the phases?
- Should the metadata card collapse/expand in OpenCode's UI, or is it always visible?

## Files to Touch

```
src/runtime.ts              ← add IndexingProgress interface + field
src/indexer/delta.ts        ← add onProgress callback param
src/tools/reindex.ts        ← wire context, poll progress
src/tools/semantic_search.ts ← wire context, phase metadata()
src/tools/smart_grep.ts     ← wire context, phase metadata()
src/tools/index_status.ts   ← rich markdown output + background progress
src/tools/diagnostic_bundle.ts ← wire context
```

## Next Steps

→ Proceed to implementation: wire `context` into all tools, add `IndexingProgress` to runtime, add `onProgress` to `deltaSync`, implement polling in `reindex`.
