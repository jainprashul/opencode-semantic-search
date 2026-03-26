import { tool } from "@opencode-ai/plugin";
import { appendRoutingOutcome } from "../diagnostics/routing";
import { hybridSearch } from "../search/hybrid";
import type { RuntimeContext } from "../runtime";

function looksConceptual(query: string, minWords: number): boolean {
  if (query.trim().split(/\s+/).length < minWords) return false;
  if (/[.*+?^${}()|[\]\\]/.test(query)) return false;
  if (/^[A-Za-z0-9_]+$/.test(query) && !query.includes(" ")) return false;
  return true;
}

interface GrepArgs {
  pattern?: string;
  query?: string;
  path?: string;
  glob?: string;
  case_sensitive?: boolean;
  word?: boolean;
  fixed_strings?: boolean;
  max_count?: number;
  files_with_matches?: boolean;
  multiline?: boolean;
}

function pickPattern(args: GrepArgs): string {
  const pattern = args.pattern ?? args.query;
  if (!pattern || pattern.trim().length === 0) return "";
  return pattern;
}

function buildRipgrepArgs(args: GrepArgs): string[] {
  const rgArgs: string[] = ["-n", "--hidden", "--glob", "!node_modules/**", "--glob", "!.git/**"];
  if (args.case_sensitive === false) rgArgs.push("-i");
  if (args.word) rgArgs.push("-w");
  if (args.fixed_strings) rgArgs.push("-F");
  if (args.files_with_matches) rgArgs.push("-l");
  if (args.multiline) rgArgs.push("-U");
  if (typeof args.max_count === "number") rgArgs.push("-m", `${args.max_count}`);
  if (typeof args.glob === "string" && args.glob.length > 0) rgArgs.push("--glob", args.glob);
  return rgArgs;
}

function toPatternPreview(pattern: string): string {
  const normalized = pattern.replace(/\s+/g, " ").trim();
  return normalized.length > 100 ? `${normalized.slice(0, 100)}...` : normalized;
}

async function runRipgrep(args: GrepArgs): Promise<string> {
  const pattern = pickPattern(args);
  if (!pattern) return "";
  const pathArg = args.path && args.path.length > 0 ? args.path : ".";
  const rgArgs = buildRipgrepArgs(args);
  const proc = Bun.spawn({
    cmd: ["rg", ...rgArgs, pattern, pathArg],
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;
  if (exitCode === 0 || exitCode === 1) return stdout.trim();
  throw new Error(stderr || `rg failed with exit code ${exitCode}`);
}

export function createSmartGrepTool(runtime: RuntimeContext) {
  return tool({
    description:
      "Intelligent grep wrapper. Routes conceptual multi-word queries to semantic search and exact-match/regex queries to ripgrep. Falls back to ripgrep if semantic search is unavailable.",
    args: {
      pattern: tool.schema.string().optional().describe("Pattern or conceptual search query"),
      query: tool.schema.string().optional().describe("Alternative grep query field"),
      path: tool.schema.string().optional().describe("Optional search path"),
      glob: tool.schema.string().optional().describe("Optional glob filter"),
      case_sensitive: tool.schema.boolean().optional().describe("Enable case-sensitive matching"),
      word: tool.schema.boolean().optional().describe("Match whole words"),
      fixed_strings: tool.schema.boolean().optional().describe("Treat pattern as literal string"),
      max_count: tool.schema.number().optional().describe("Max matching lines per file"),
      files_with_matches: tool.schema.boolean().optional().describe("Return matching file names only"),
      multiline: tool.schema.boolean().optional().describe("Enable multiline regex"),
    },
    async execute(args) {
      const pattern = pickPattern(args);
      if (!pattern) return "";
      await runtime.logger.debug("tool.smart_grep", {
        message: "Received grep request",
        extra: { patternLength: pattern.length, path: args.path, glob: args.glob }
      });
      const shouldUseSemantic = runtime.config.smart_grep.enabled && looksConceptual(pattern, runtime.config.smart_grep.min_words_for_semantic);
      if (!shouldUseSemantic) {
        appendRoutingOutcome(runtime.store, {
          at: new Date().toISOString(),
          route: "ripgrep",
          reason: "non-conceptual-or-disabled",
          patternPreview: toPatternPreview(pattern),
        });
        await runtime.logger.info("tool.smart_grep", {
          message: "Routing to ripgrep",
          extra: { reason: "non-conceptual-or-disabled" }
        });
        return runRipgrep(args);
      }

      const providerHealthy = await runtime.embedder.healthcheck();
      const stats = runtime.store.stats();
      if (!providerHealthy || stats.chunks === 0) {
        const reason = !providerHealthy ? "embedder-unhealthy" : "empty-index";
        appendRoutingOutcome(runtime.store, {
          at: new Date().toISOString(),
          route: "ripgrep",
          reason,
          patternPreview: toPatternPreview(pattern),
          providerHealthy,
          indexedChunks: stats.chunks,
        });
        await runtime.logger.warn("tool.smart_grep", {
          message: "Falling back to ripgrep",
          extra: {
            reason,
            providerHealthy,
            indexedChunks: stats.chunks
          }
        });
        return runRipgrep(args);
      }

      const semanticResults = await hybridSearch(runtime.store, runtime.embedder, pattern, runtime.config.search.top_k, runtime.config);
      const pathFilter = args.path;
      const filtered = typeof pathFilter === "string" ? semanticResults.filter((row) => row.file.startsWith(pathFilter)) : semanticResults;
      if (filtered.length === 0 && runtime.config.smart_grep.fallback_to_grep_on_empty) {
        appendRoutingOutcome(runtime.store, {
          at: new Date().toISOString(),
          route: "ripgrep",
          reason: "semantic-empty-results",
          patternPreview: toPatternPreview(pattern),
          results: 0,
        });
        await runtime.logger.info("tool.smart_grep", {
          message: "Falling back to ripgrep",
          extra: { reason: "semantic-empty-results" }
        });
        return runRipgrep(args);
      }

      appendRoutingOutcome(runtime.store, {
        at: new Date().toISOString(),
        route: "semantic",
        reason: "conceptual-query",
        patternPreview: toPatternPreview(pattern),
        results: filtered.length,
      });
      await runtime.logger.info("tool.smart_grep", {
        message: "Routing to semantic results",
        extra: { results: filtered.length }
      });
      return filtered
        .map((row) => `${row.file}:${row.startLine}-${row.endLine} score=${row.score.toFixed(4)}\n${row.preview}`)
        .join("\n\n");
    },
  });
}
