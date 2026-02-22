import Anthropic from "@anthropic-ai/sdk";
import { LLMClient, LLMMessage, LLMResponse } from "./types.js";

export class AnthropicClient implements LLMClient {
  private client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }

  async chat(opts: {
    model: string;
    maxTokens: number;
    system: string;
    messages: LLMMessage[];
  }): Promise<LLMResponse> {
    // Strip "anthropic/" prefix if present (OpenRouter format)
    const model = opts.model.replace(/^anthropic\//, "");

    const messages: Anthropic.MessageParam[] = opts.messages.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

    let msg;
    try {
      msg = await this.client.messages.create({
        model,
        max_tokens: opts.maxTokens,
        system: opts.system,
        messages,
      });
    } catch (err: unknown) {
      const status = (err as { status?: number }).status;
      const errMsg = (err as { message?: string }).message || String(err);
      if (status === 401) {
        throw new Error("Anthropic API key is invalid or expired. Check ANTHROPIC_API_KEY in your .env file.");
      }
      if (status === 429) {
        throw new Error("Anthropic rate limit exceeded. Wait a moment and try again.");
      }
      throw new Error(`Anthropic API error (${status || "unknown"}): ${errMsg}`);
    }

    const text = (msg.content[0] as Anthropic.TextBlock).text;
    return { text };
  }
}
