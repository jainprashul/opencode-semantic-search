import type { PluginConfig } from "../config";

export interface Embedder {
  embed(texts: string[]): Promise<number[][]>;
  healthcheck(): Promise<boolean>;
}

export function withQueryExpansion(input: string): string {
  const lower = input.toLowerCase();
  if (lower.includes("auth")) return `${input} authentication authorize login session token`;
  if (lower.includes("db") || lower.includes("database")) return `${input} database connection pool query migration`;
  if (lower.includes("payment")) return `${input} payment checkout invoice charge transaction`;
  return input;
}

export async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let attempt = 0;
  let waitMs = 1000;
  let lastErr: unknown;
  while (attempt < maxAttempts) {
    try {
      return await fn();
    } catch (error) {
      lastErr = error;
      attempt += 1;
      if (attempt >= maxAttempts) break;
      await Bun.sleep(waitMs);
      waitMs *= 4;
    }
  }
  throw lastErr;
}

export function chunked<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function createEmbedder(config: PluginConfig): Promise<Embedder> {
  if (config.embedding.provider === "openai") {
    const { OpenAIEmbedder } = await import("./openai");
    return new OpenAIEmbedder(config);
  }
  const { OllamaEmbedder } = await import("./ollama");
  return new OllamaEmbedder(config);
}
