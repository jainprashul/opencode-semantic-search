import type { PluginConfig } from "../config";
import type { Logger } from "../logger";
import { chunked, withRetry, type Embedder } from "./interface";

interface EmbeddingResponse {
  data: Array<{ embedding: number[] }>;
}

export class OpenAIEmbedder implements Embedder {
  constructor(
    private readonly config: PluginConfig,
    private readonly logger: Logger
  ) {}

  private get headers(): Record<string, string> {
    const token = this.config.embedding.api_key_env ? process.env[this.config.embedding.api_key_env] : undefined;
    return {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
  }

  async healthcheck(): Promise<boolean> {
    try {
      const res = await fetch(`${this.config.embedding.api_base}/models`, { headers: this.headers });
      await this.logger.debug("embedder.openai", {
        message: "Healthcheck completed",
        extra: { status: res.status, ok: res.ok }
      });
      return res.ok || res.status === 401;
    } catch (error) {
      await this.logger.warn("embedder.openai", {
        message: "Healthcheck failed",
        extra: { endpoint: `${this.config.embedding.api_base}/models` }
      });
      await this.logger.error("embedder.openai", { message: "Healthcheck error", error });
      return false;
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (const batch of chunked(texts, this.config.embedding.batch_size)) {
      const body = {
        model: this.config.embedding.model,
        input: batch,
      };
      const data = await withRetry(async () => {
        const res = await fetch(`${this.config.embedding.api_base}/embeddings`, {
          method: "POST",
          headers: this.headers,
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`Embedding request failed: ${res.status}`);
        return (await res.json()) as EmbeddingResponse;
      }, 3, async (attempt, maxAttempts, error) => {
        await this.logger.warn("embedder.openai", {
          message: "Embedding request retry",
          extra: {
            attempt,
            maxAttempts,
            endpoint: `${this.config.embedding.api_base}/embeddings`
          }
        });
        await this.logger.error("embedder.openai", { message: "Embedding request attempt failed", error });
      });
      for (const row of data.data) out.push(row.embedding);
    }
    return out;
  }
}
