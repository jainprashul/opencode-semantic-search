import type { PluginConfig } from "../config";
import { chunked, withRetry, type Embedder } from "./interface";

interface EmbeddingResponse {
  data: Array<{ embedding: number[] }>;
}

export class OllamaEmbedder implements Embedder {
  constructor(private readonly config: PluginConfig) {}

  async healthcheck(): Promise<boolean> {
    try {
      const res = await fetch(this.config.embedding.api_base.replace(/\/v1$/, "/api/tags"));
      return res.ok;
    } catch {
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
      });
      for (const item of response.data) results.push(item.embedding);
    }
    return results;
  }
}
