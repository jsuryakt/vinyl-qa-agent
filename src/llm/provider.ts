import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import type { ProviderName, ResolvedConfig } from '../config.js';
import { PROVIDERS } from '../config.js';

/**
 * Provider-agnostic model factory.
 *
 * Everything downstream takes a `LanguageModel`, so switching from OpenAI to
 * Anthropic, Gemini, OpenRouter, Ollama or LM Studio is a config change:
 *
 *   LLM_PROVIDER=anthropic LLM_MODEL=claude-sonnet-4-5 npm run qa -- ...
 *   LLM_PROVIDER=openai-compatible LLM_BASE_URL=http://localhost:11434/v1 LLM_MODEL=qwen3 ...
 */

export type ModelRole = 'planner' | 'executor' | 'judge';

export function createModel(config: ResolvedConfig, role: ModelRole): LanguageModel {
  const { provider, model, judgeModel, apiKey, baseUrl } = config.llm;
  const modelId = role === 'judge' ? judgeModel : model;

  switch (provider) {
    case 'openai': {
      const openai = createOpenAI({ apiKey, baseURL: baseUrl });
      // `.chat()` keeps us on the Chat Completions surface, which is what
      // OpenAI-compatible gateways implement. GPT-4.1/GPT-5 tool calls and
      // structured outputs work there.
      return openai.chat(modelId as never);
    }
    case 'openai-compatible': {
      const compatible = createOpenAI({
        name: 'openai-compatible',
        apiKey: apiKey ?? 'not-required',
        baseURL: baseUrl,
      });
      return compatible.chat(modelId as never);
    }
    case 'anthropic': {
      const anthropic = createAnthropic({ apiKey, baseURL: baseUrl });
      return anthropic(modelId as never);
    }
    case 'google': {
      const google = createGoogleGenerativeAI({ apiKey, baseURL: baseUrl });
      return google(modelId as never);
    }
    default:
      throw new Error(`Unsupported provider: ${provider satisfies never}`);
  }
}

export function providerLabel(provider: ProviderName): string {
  return PROVIDERS[provider]?.label ?? provider;
}

/**
 * Rough vision capability check, used to warn when VISION=true is requested
 * with a text-only model. Deliberately a warning, not a hard failure: custom
 * endpoints may host multimodal models we have never heard of.
 */
export function supportsVision(provider: ProviderName, model: string): boolean {
  const id = model.toLowerCase();
  if (provider === 'openai' || provider === 'openai-compatible') {
    return /(gpt-4o|gpt-4\.1|gpt-5|o3|o4|claude|gemini|llava|vision|qwen2?\.?5?-?vl)/.test(id);
  }
  if (provider === 'anthropic') return /claude/.test(id);
  if (provider === 'google') return /gemini/.test(id);
  return false;
}
