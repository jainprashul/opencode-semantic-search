---
date: 2026-03-27
topic: parallel-indexing-workers
---

# Parallel Processing for Chunking + Embedding + Index Writes

## What We're Building

Add configurable parallel processing to the indexing pipeline so chunking, embedding, and storage can run concurrently with higher throughput while keeping tool responsiveness stable.

The default behavior should be safe and balanced, but users can tune concurrency. Failures should use retries with backoff, continue best-effort, and report unresolved failures clearly at the end.

## Why This Approach

We considered a worker-first, fully parallel architecture because your goal is to balance speed, responsiveness, and practical reliability. A serial or mostly-serial pipeline is simpler but does not satisfy "parallelize everything possible" and leaves major throughput on the table.

Recommendation: start with a bounded multi-stage pipeline that supports parallel chunking and embedding workers plus serialized/batched DB writes. This gives most of the speedup with lower data-integrity risk than unconstrained parallel writes.

## Approaches Considered

### Approach A: Worker Pool + Queued DB Writer (Recommended)

Use a bounded queue per stage:
- Stage 1: file parsing/chunking workers
- Stage 2: embedding workers (provider rate-limit aware)
- Stage 3: single writer (or tiny write pool with transaction batching)

**Pros:**
- High throughput from parallel CPU/network work
- Better DB safety and deterministic write behavior
- Backpressure is straightforward with bounded queues

**Cons:**
- More orchestration complexity than serial flow
- Needs careful progress accounting and cancellation wiring

**Best when:** You want strong performance gains without risking DB contention chaos.

### Approach B: Fully Parallel Per-File Workers End-to-End

Each worker handles chunking, embedding, and writes independently.

**Pros:**
- Conceptually simple mental model per worker
- Fast path to "parallelize everything"

**Cons:**
- Higher chance of write lock contention in SQLite
- Harder to enforce global rate limits and fair retries
- More jitter in progress reporting

**Best when:** Storage backend is highly concurrent and lock contention is minimal.

### Approach C: Hybrid Async Concurrency (No Worker Threads)

Keep one process, use promise pools for concurrent chunking/embedding/writes.

**Pros:**
- Lower implementation complexity
- Easier debugging

**Cons:**
- CPU-heavy parsing can still block event loop
- Less isolation for expensive stage failures

**Best when:** CPU pressure is low and concurrency needs are mostly network-bound.

## Key Decisions

- **Default model:** configurable concurrency with a balanced default.
- **Parallel scope:** chunking, embedding, and indexing pipeline stages all participate.
- **Reliability policy:** retry with exponential backoff, continue on unresolved failures, summarize at end.
- **Backpressure:** bounded in-memory queues between stages to prevent runaway memory usage.
- **Write strategy:** preserve DB integrity via batched transactional writes rather than unconstrained concurrent writes.
- **Visibility:** expose per-stage progress (queued, running, completed, failed, retried) to `index_status` and `reindex`.

## Open Questions

- Should default concurrency be percentage-of-cores or a fixed integer cap?
- Should failed chunks/files be persisted for a later "retry failed only" command?
- Do we need provider-specific adaptive throttling (OpenAI/Ollama behavior differs)?

## Next Steps

1. Proceed to planning and define concrete pipeline contracts and config keys.
2. Map required changes across `src/indexer`, `src/chunker`, `src/store`, and tool status surfaces.
3. Implement in phases: orchestration first, then retries/telemetry, then tuning.
