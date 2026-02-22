import { LLMClient, LLMMessage, LLMResponse } from "./types.js";

export class OpenRouterClient implements LLMClient {
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async chat(opts: {
    model: string;
    maxTokens: number;
    system: string;
    messages: LLMMessage[];
  }): Promise<LLMResponse> {
    const messages = [
      { role: "system" as const, content: opts.system },
      ...opts.messages.map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      })),
    ];

    const requestBody = {
      model: opts.model,
      messages,
      max_tokens: opts.maxTokens,
    };

    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      "HTTP-Referer": "https://github.com/kror-cli",
      "X-Title": "Kror CLI",
      "Content-Type": "application/json",
    };

    let response;
    try {
      response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers,
        body: JSON.stringify(requestBody),
      });
    } catch (err: unknown) {
      throw new Error(`OpenRouter connection error: ${String(err)}`);
    }

    if (!response.ok) {
      const status = response.status;
      let errMsg = `HTTP ${status}`;
      try {
        const errData = await response.json() as { error?: { message?: string } };
        errMsg = errData.error?.message || errMsg;
        console.error(`[OpenRouter] Error response:`, errData);
      } catch {
        // ignore
      }

      if (status === 401) {
        throw new Error("OpenRouter API key is invalid or expired. Check OPENROUTER_API_KEY in your .env file.");
      }
      if (status === 402) {
        throw new Error("OpenRouter account has insufficient credits. Top up at https://openrouter.ai/credits");
      }
      throw new Error(`OpenRouter API error (${status}): ${errMsg}`);
    }

    let data;
    try {
      data = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    } catch {
      throw new Error("Failed to parse OpenRouter response");
    }

    const text = data.choices?.[0]?.message?.content;
    if (!text) {
      throw new Error("Empty response from OpenRouter");
    }

    return { text };
  }
}
