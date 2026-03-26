import type { PluginConfig } from "../config";
import type { Logger } from "../logger";
import { chunked, withRetry, type Embedder } from "./interface";

interface EmbeddingResponse {
  data: Array<{ embedding: number[] }>;
}

export class OllamaEmbedder implements Embedder {
  constructor(
    private readonly config: PluginConfig,
    private readonly logger: Logger
  ) {}

  async healthcheck(): Promise<boolean> {
    try {
      const endpoint = this.config.embedding.api_base.replace(/\/v1$/, "/api/tags");
      const res = await fetch(endpoint);
      await this.logger.debug("embedder.ollama", {
        message: "Healthcheck completed",
        extra: { endpoint, status: res.status, ok: res.ok }
      });
      return res.ok;
    } catch (error) {
      await this.logger.warn("embedder.ollama", { message: "Healthcheck failed" });
      await this.logger.error("embedder.ollama", { message: "Healthcheck error", error });
      return false;
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    const results: number[][] = [];
    for (const batch of chunked(texts, this.config.embedding.batch_size)) {
      const response = await withRetry(async () => {
        const res = await fetch(`${this.config.embedding.api_base}/embeddings`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: this.config.embedding.model,
            input: batch,
          }),
        });
        if (!res.ok) throw new Error(`Embedding request failed: ${res.status}`);
        return (await res.json()) as EmbeddingResponse;
      }, 3, async (attempt, maxAttempts, error) => {
        await this.logger.warn("embedder.ollama", {
          message: "Embedding request retry",
          extra: {
            attempt,
            maxAttempts,
            endpoint: `${this.config.embedding.api_base}/embeddings`
          }
        });
        await this.logger.error("embedder.ollama", { message: "Embedding request attempt failed", error });
      });
      for (const item of response.data) results.push(item.embedding);
    }
    return results;
  }
}
