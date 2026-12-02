import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { wrapLanguageModel, type LanguageModel } from 'ai';
import type { ResolvedConfig } from '../config.js';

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

export function createModel(
  config: ResolvedConfig,
  role: ModelRole,
  recordUsage: (role: ModelRole, inputTokens?: number, outputTokens?: number) => void,
): LanguageModel {
  return wrapLanguageModel({
    model: createProviderModel(config, role),
    middleware: {
      specificationVersion: 'v4',
      async wrapGenerate({ doGenerate }) {
        let inputTokens: number | undefined;
        let outputTokens: number | undefined;
        try {
          const result = await doGenerate();
          inputTokens = result.usage.inputTokens.total;
          outputTokens = result.usage.outputTokens.total;
          return result;
        } finally {
          recordUsage(role, inputTokens, outputTokens);
        }
      },
    },
  });
}

function createProviderModel(config: ResolvedConfig, role: ModelRole) {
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
