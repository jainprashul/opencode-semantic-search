import { homedir } from "node:os";
import path from "node:path";

export type EmbeddingProvider = "ollama" | "openai";

export interface PluginConfig {
  logging: {
    enabled: boolean;
    level: "debug" | "info" | "warn" | "error";
    verbose_paths?: string[];
  };
  embedding: {
    provider: EmbeddingProvider;
    api_base: string;
    model: string;
    api_key_env?: string;
    dimensions: number;
    batch_size: number;
    query_prefix: string;
    /** Hard ceiling for a single embedding input (e.g. nomic-embed-text 8192). Splits oversized chunks. */
    max_context_tokens: number;
  };
  chunking: {
    max_tokens: number;
    overlap_tokens: number;
  };
  indexing: {
    include: string[];
    exclude: string[];
    respect_gitignore: boolean;
    max_file_size_kb: number;
    concurrency: number;
  };
  search: {
    top_k: number;
    similarity_threshold: number;
    context_lines: number;
    hybrid: {
      weight_vector: number;
      weight_bm25: number;
      weight_rrf: number;
      identifier_boost: number;
    };
  };
  smart_grep: {
    enabled: boolean;
    min_words_for_semantic: number;
    fallback_to_grep_on_empty: boolean;
  };
  storage: {
    global_cache_dir: string;
  };
}

export const defaultConfig: PluginConfig = {
  logging: {
    enabled: true,
    level: "info",
    verbose_paths: [],
  },
  embedding: {
    provider: "ollama",
    api_base: "http://localhost:11434/v1",
    model: "nomic-embed-text",
    dimensions: 768,
    batch_size: 10,
    query_prefix: "search_query: ",
    max_context_tokens: 8192,
  },
  chunking: {
    max_tokens: 512,
    overlap_tokens: 50,
  },
  indexing: {
    include: ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx", "**/*.py", "**/*.go", "**/*.rs", "**/*.java"],
    exclude: ["node_modules/**", "dist/**", ".git/**", "**/*.min.js"],
    respect_gitignore: true,
    max_file_size_kb: 500,
    concurrency: 4,
  },
  search: {
    top_k: 10,
    similarity_threshold: 0.35,
    context_lines: 3,
    hybrid: {
      weight_vector: 0.4,
      weight_bm25: 0.3,
      weight_rrf: 0.3,
      identifier_boost: 1.5,
    },
  },
  smart_grep: {
    enabled: true,
    min_words_for_semantic: 2,
    fallback_to_grep_on_empty: true,
  },
  storage: {
    global_cache_dir: path.join(homedir(), ".cache", "opencode", "semantic-search"),
  },
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mergeDeep<T>(target: T, source: unknown): T {
  if (!isObject(target) || !isObject(source)) return target;
  const result = { ...target } as Record<string, unknown>;
  for (const [key, value] of Object.entries(source)) {
    const existing = result[key];
    if (isObject(existing) && isObject(value)) {
      result[key] = mergeDeep(existing, value);
      continue;
    }
    result[key] = value;
  }
  return result as T;
}

const globalConfigPath = (): string =>
  path.join(homedir(), ".config", "opencode", "semantic-search.json");

async function readJsonConfig(filePath: string): Promise<unknown> {
  try {
    const file = Bun.file(filePath);
    if (await file.exists()) {
      return JSON.parse(await file.text());
    }
  } catch {
    // ignore missing or invalid file
  }
  return {};
}

export async function loadConfig(worktree: string): Promise<PluginConfig> {
  const globalParsed = await readJsonConfig(globalConfigPath());
  const projectPath = path.join(worktree, ".opencode", "semantic-search.json");
  const projectParsed = await readJsonConfig(projectPath);
  let merged = mergeDeep(defaultConfig, globalParsed);
  merged = mergeDeep(merged, projectParsed);
  return merged;
}
