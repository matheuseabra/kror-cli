import { LLMClient, LLMProvider, DEFAULT_PROVIDER } from "./types.js";
import { OpenRouterClient } from "./openrouter.js";
import { AnthropicClient } from "./anthropic.js";
import { OpenAIClient } from "./openai.js";

export function createLLMClient(
  provider: LLMProvider = DEFAULT_PROVIDER,
  apiKey: string
): LLMClient {
  switch (provider) {
    case "openrouter":
      return new OpenRouterClient(apiKey);
    case "anthropic":
      return new AnthropicClient(apiKey);
    case "openai":
      return new OpenAIClient(apiKey);
    default:
      throw new Error(`Unknown LLM provider: ${provider}`);
  }
}

export { LLMClient, LLMMessage, LLMResponse, LLMProvider, DEFAULT_PROVIDER, DEFAULT_MODEL } from "./types.js";
