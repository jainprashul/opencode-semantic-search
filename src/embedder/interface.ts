import type { PluginConfig } from "../config";
import type { Logger } from "../logger";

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

export async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  onRetry?: (attempt: number, maxAttempts: number, error: unknown) => Promise<void> | void
): Promise<T> {
  let attempt = 0;
  let waitMs = 1000;
  let lastErr: unknown;
  while (attempt < maxAttempts) {
    try {
      return await fn();
    } catch (error) {
      lastErr = error;
      attempt += 1;
      if (onRetry) await onRetry(attempt, maxAttempts, error);
      if (attempt >= maxAttempts) break;
      await Bun.sleep(waitMs);
      waitMs *= 4;
    }
  }
  throw lastErr;
}

export function chunked<T>(items: T[], size: number): T[][] {
  const chunkSize = Math.max(1, size);
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) out.push(items.slice(i, i + chunkSize));
  return out;
}

export async function createEmbedder(config: PluginConfig, logger: Logger): Promise<Embedder> {
  if (config.embedding.provider === "openai") {
    const { OpenAIEmbedder } = await import("./openai");
    await logger.info("embedder", {
      message: "Using OpenAI embedder",
      extra: { provider: config.embedding.provider, model: config.embedding.model }
    });
    return new OpenAIEmbedder(config, logger);
  }
  const { OllamaEmbedder } = await import("./ollama");
  await logger.info("embedder", {
    message: "Using Ollama embedder",
    extra: { provider: config.embedding.provider, model: config.embedding.model }
  });
  return new OllamaEmbedder(config, logger);
}
