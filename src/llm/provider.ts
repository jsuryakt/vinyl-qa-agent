import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { wrapLanguageModel, type LanguageModel } from 'ai';
import type { ModelRole, ResolvedConfig } from '../config.js';

/**
 * Provider-agnostic model factory.
 *
 * Everything downstream takes a `LanguageModel`, so switching from OpenAI to
 * Anthropic, Gemini, OpenRouter, Ollama or LM Studio is a config change:
 *
 *   LLM_PROVIDER=anthropic LLM_MODEL=claude-sonnet-4-5 npm run qa -- ...
 *   LLM_PROVIDER=openai-compatible LLM_BASE_URL=http://localhost:11434/v1 LLM_MODEL=qwen3 ...
 */

export function createModel(
  config: ResolvedConfig,
  role: ModelRole,
  recordUsage: (role: ModelRole, inputTokens?: number, outputTokens?: number) => void,
): LanguageModel {
  const modelId = config.llm.models[role];
  // GPT-6 reasoning and tool calls run together on the Responses API.
  const useResponses = config.llm.provider === 'openai' && /^gpt-6[.-]/.test(modelId);
  return wrapLanguageModel({
    model: createProviderModel(config.llm, modelId, useResponses),
    middleware: {
      specificationVersion: 'v4',
      async transformParams({ params }) {
        if (!useResponses) return params;
        return {
          ...params,
          temperature: undefined,
          reasoning: 'low',
          providerOptions: {
            ...params.providerOptions,
            openai: {
              ...params.providerOptions?.openai,
              store: false,
              reasoningSummary: null,
              parallelToolCalls: false,
            },
          },
        };
      },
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

function createProviderModel({ provider, apiKey, baseUrl }: ResolvedConfig['llm'], modelId: string, useResponses: boolean) {
  switch (provider) {
    case 'openai': {
      const openai = createOpenAI({ apiKey, baseURL: baseUrl });
      return useResponses ? openai.responses(modelId) : openai.chat(modelId);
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
