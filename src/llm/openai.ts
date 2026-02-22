import OpenAI from "openai";
import { LLMClient, LLMMessage, LLMResponse } from "./types.js";

export class OpenAIClient implements LLMClient {
  private client: OpenAI;

  constructor(apiKey: string) {
    this.client = new OpenAI({ apiKey });
  }

  async chat(opts: {
    model: string;
    maxTokens: number;
    system: string;
    messages: LLMMessage[];
  }): Promise<LLMResponse> {
    const messages: OpenAI.ChatCompletionMessageParam[] = [
      { role: "system", content: opts.system },
      ...opts.messages.map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      })),
    ];

    let response;
    try {
      response = await this.client.chat.completions.create({
        model: opts.model,
        max_tokens: opts.maxTokens,
        messages,
      });
    } catch (err: unknown) {
      const status = (err as { status?: number }).status;
      const msg = (err as { message?: string }).message || String(err);
      if (status === 401) {
        throw new Error("OpenAI API key is invalid or expired. Check OPENAI_API_KEY in your .env file.");
      }
      if (status === 429) {
        throw new Error("OpenAI rate limit exceeded. Wait a moment and try again.");
      }
      throw new Error(`OpenAI API error (${status || "unknown"}): ${msg}`);
    }

    const text = response.choices[0]?.message?.content;
    if (!text) {
      throw new Error("Empty response from OpenAI");
    }

    return { text };
  }
}
