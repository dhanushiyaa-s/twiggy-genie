import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import type { AgentConfig } from './config.js';

export type SupportedLlmProvider = 'openai' | 'anthropic' | 'google';

export class LlmNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmNotConfiguredError';
  }
}

export const DEFAULT_MODELS: Readonly<Record<SupportedLlmProvider, string>> = {
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-sonnet-latest',
  google: 'gemini-2.0-flash',
};

/** Approximate per-1M-token pricing (USD) for evaluation cost reporting. */
const TOKEN_PRICING_PER_1M: Readonly<Record<string, { input: number; output: number }>> = {
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10 },
  'claude-3-5-sonnet-latest': { input: 3, output: 15 },
  'claude-3-5-haiku-latest': { input: 0.8, output: 4 },
  'gemini-2.0-flash': { input: 0.1, output: 0.4 },
  'gemini-3.5-flash-lite': { input: 0.1, output: 0.4 },
  'gemini-3.8-flash': { input: 0.15, output: 0.6 },
  'gemini-1.5-pro': { input: 1.25, output: 5 },
};

export function estimateCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
): number {
  const rate = TOKEN_PRICING_PER_1M[model] ?? { input: 0.5, output: 1.5 };
  return Number(
    ((promptTokens / 1_000_000) * rate.input + (completionTokens / 1_000_000) * rate.output).toFixed(
      6,
    ),
  );
}

export function resolveLanguageModel(
  config: Pick<AgentConfig, 'llmProvider' | 'llmModel' | 'llmApiKey'>,
): { model: LanguageModel; provider: SupportedLlmProvider; modelId: string } {
  if (!config.llmApiKey) {
    throw new LlmNotConfiguredError(
      'LLM_API_KEY is not configured. Set LLM_PROVIDER (openai | anthropic | google), LLM_API_KEY, and optional LLM_MODEL in your .env file to enable live Genie AI chat.',
    );
  }

  const rawProvider = config.llmProvider || 'google';
  if (rawProvider !== 'openai' && rawProvider !== 'anthropic' && rawProvider !== 'google') {
    throw new LlmNotConfiguredError(
      `Unsupported LLM_PROVIDER "${config.llmProvider}". Supported values: openai, anthropic, google.`,
    );
  }

  const provider = rawProvider as SupportedLlmProvider;
  const modelId = config.llmModel || DEFAULT_MODELS[provider];

  if (provider === 'openai') {
    const openai = createOpenAI({ apiKey: config.llmApiKey });
    return { model: openai(modelId), provider, modelId };
  }
  if (provider === 'anthropic') {
    const anthropic = createAnthropic({ apiKey: config.llmApiKey });
    return { model: anthropic(modelId), provider, modelId };
  }
  const google = createGoogleGenerativeAI({ apiKey: config.llmApiKey });
  return { model: google(modelId), provider, modelId };
}
