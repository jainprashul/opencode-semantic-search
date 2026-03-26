import type { PluginConfig } from "../config";
import { chunked, withRetry, type Embedder } from "./interface";

interface EmbeddingResponse {
  data: Array<{ embedding: number[] }>;
}

export class OpenAIEmbedder implements Embedder {
  constructor(private readonly config: PluginConfig) {}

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
      return res.ok || res.status === 401;
    } catch {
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
      });
      for (const row of data.data) out.push(row.embedding);
    }
    return out;
  }
}
