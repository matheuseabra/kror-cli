export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LLMResponse {
  text: string;
}

export interface LLMClient {
  chat(opts: {
    model: string;
    maxTokens: number;
    system: string;
    messages: LLMMessage[];
  }): Promise<LLMResponse>;
}

export type LLMProvider = "openrouter" | "anthropic" | "openai";

export const DEFAULT_PROVIDER: LLMProvider = "openrouter";
export const DEFAULT_MODEL = "anthropic/claude-sonnet-4" ;
