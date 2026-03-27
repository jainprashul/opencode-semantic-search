---
date: 2026-03-26
topic: sem-commands
---
# Semantic search: tool APIs + slash command aliases
## What we're building
Users get **two ways** to drive the same behavior inside OpenCode:
1. **Tool APIs** (already present): `semantic_search`, `index_status`, `reindex`, `grep` (smart override).
2. **Slash aliases** in two styles:
   - **Umbrella:** `/sem <action> [args]` — one prefix, easy to remember.
   - **Explicit:** `/sem-status`, `/sem-diag`, … — fast to type without a subcommand.
## Why this approach
- **Tool APIs** stay the canonical contract for the model and automation.
- **Slash aliases** improve human ergonomics and debugging without opening a terminal.
- **Both styles** for umbrella vs explicit reduce friction for different users; maintenance cost is a small shared routing table plus duplicate command names.
## Key decisions
- **Single implementation path:** each slash resolves to the same logic as the matching tool (no duplicated business logic — call shared helpers or invoke the same functions the tools use).
- **Hook:** use OpenCode plugin `command.execute.before` to intercept registered command names and emit `parts` (help text or tool result summaries) — verify exact `command` / `arguments` shape against OpenCode docs when implementing.
- **Scope v1:** focus on diagnostics and index ops first; optional `/sem search` / `/sem grep` if argument parsing is straightforward.
## Command matrix (draft)
| Intent | Tool API | Umbrella | Explicit |
|--------|----------|----------|----------|
| Help / list | — | `/sem`, `/sem help` | `/sem-help` (optional) |
| Index + provider health | `index_status()` | `/sem status` | `/sem-status` |
| Full rebuild | `reindex()` | `/sem reindex` | `/sem-reindex` |
| Support bundle (JSON) | `diagnostic_bundle` (to add) or script parity | `/sem diag` | `/sem-diag` |
| Conceptual search | `semantic_search(query)` | `/sem search <query>` | `/sem-search <query>` |
| Smart grep | `grep(...)` | `/sem grep` (optional; may mirror args) | — |
**Note:** Exact command strings registered with OpenCode (with or without leading `/`) must be confirmed in the host app during implementation.
## Open questions
- How does OpenCode register custom slash commands (plugin manifest vs project config)? Confirm before wiring names.
- Should `diagnostic_bundle` be a **tool** (callable by model + slash) or **command-only** (lighter surface)?
## Next steps
- Implement shared routing module + `command.execute.before` hook.
- Register umbrella + explicit command names; add tests or manual checklist for each alias.
- Document in README / SETUP under “OpenCode commands”.
