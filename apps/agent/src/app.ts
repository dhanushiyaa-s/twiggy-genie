import { stepCountIs, streamText, type LanguageModel, type ModelMessage } from 'ai';
import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import type { UserProfile } from '@twiggy/shared-types';
import { type AgentConfig, loadAgentConfig } from './config.js';
import { connectMcpBridge } from './mcp-bridge.js';
import { buildGenieSystemPrompt } from './prompts.js';
import {
  LlmNotConfiguredError,
  estimateCostUsd,
  resolveLanguageModel,
} from './provider.js';
import { classifyLlmError, withBoundedTransientRetry } from './retry.js';

const ChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(4000),
});

const ChatRequestSchema = z.object({
  messages: z.array(ChatMessageSchema).min(1).max(40),
});

export interface CreateAgentAppOptions {
  config?: AgentConfig;
  /** Optional model override strictly for automated tests (never used in server.ts). */
  modelOverride?: { model: LanguageModel; provider: string; modelId: string };
}

function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
  return match ? match[1] : null;
}

async function fetchAuthenticatedUser(
  commerceApiUrl: string,
  token: string,
): Promise<
  { ok: true; user: UserProfile } | { ok: false; status: number; code: string; message: string }
> {
  try {
    const res = await fetch(`${commerceApiUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (!res.ok) {
      let upstreamCode: string | undefined;
      let upstreamMessage: string | undefined;
      try {
        const body = (await res.json()) as { error?: { code?: unknown; message?: unknown } };
        if (typeof body?.error?.code === 'string') upstreamCode = body.error.code;
        if (typeof body?.error?.message === 'string') upstreamMessage = body.error.message;
      } catch {
        // Upstream returned non-JSON body (e.g. edge/proxy error).
      }
      const status = res.status;
      return {
        ok: false,
        status,
        code: upstreamCode ?? (status === 401 ? 'UNAUTHORIZED' : 'UPSTREAM_ERROR'),
        message:
          upstreamMessage ??
          (status === 401 ? 'Invalid or expired bearer token.' : 'Failed to verify user profile.'),
      };
    }
    const body = (await res.json()) as { user: UserProfile };
    return { ok: true, user: body.user };
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'UPSTREAM_ERROR',
      message: 'Unable to reach Commerce API.',
    };
  }
}

export function createAgentApp(options: CreateAgentAppOptions = {}): Express {
  const config = options.config ?? loadAgentConfig();
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'genie-agent',
      llmConfigured: Boolean(options.modelOverride || config.llmApiKey),
      llmProvider: options.modelOverride?.provider ?? (config.llmProvider || null),
      llmModel: options.modelOverride?.modelId ?? (config.llmModel || null),
      mcpServerUrl: config.mcpServerUrl,
    });
  });

  /**
   * Streams Genie agent responses and live MCP tool execution events as NDJSON:
   * - { type: "text_delta", text }
   * - { type: "tool_call", toolCallId, toolName, args }
   * - { type: "tool_result", toolCallId, toolName, result, isError }
   * - { type: "usage", promptTokens, completionTokens, totalTokens, estimatedCostUsd, latencyMs, toolCalls }
   * - { type: "done" }
   * - { type: "error", code, message }
   */
  app.post('/api/chat', async (req: Request, res: Response) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'Missing Authorization: Bearer <token> header.' },
      });
      return;
    }

    const parsed = ChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid chat request payload.',
          details: parsed.error.issues,
        },
      });
      return;
    }

    const auth = await fetchAuthenticatedUser(config.commerceApiUrl, token);
    if (!auth.ok) {
      res.status(auth.status).json({
        error: { code: auth.code, message: auth.message },
      });
      return;
    }

    let resolved: { model: LanguageModel; provider: string; modelId: string };
    try {
      resolved = options.modelOverride ?? resolveLanguageModel(config);
    } catch (err) {
      const msg = err instanceof LlmNotConfiguredError ? err.message : 'LLM configuration error.';
      res.status(503).json({
        error: { code: 'LLM_NOT_CONFIGURED', message: msg },
      });
      return;
    }

    const startTime = Date.now();
    let toolCallsCount = 0;

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeEvent = (event: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(event)}\n`);
      }
    };

    const clientAbort = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) {
        clientAbort.abort();
      }
    });
    const timeoutSignal = AbortSignal.timeout(config.requestTimeoutMs ?? 90_000);
    const requestSignal = AbortSignal.any([clientAbort.signal, timeoutSignal]);

    let bridge: Awaited<ReturnType<typeof connectMcpBridge>> | null = null;
    try {
      bridge = await connectMcpBridge(config.mcpServerUrl, token, (event) => {
        if (event.type === 'tool_call') toolCallsCount += 1;
        writeEvent(event as unknown as Record<string, unknown>);
      });

      const systemPrompt = buildGenieSystemPrompt(auth.user);
      const retryModel = withBoundedTransientRetry(resolved.model, {
        maxRetries: config.transientMaxRetries ?? 2,
        baseDelayMs: config.transientBaseDelayMs ?? 2000,
      });

      const result = streamText({
        model: retryModel,
        system: systemPrompt,
        messages: parsed.data.messages as ModelMessage[],
        tools: bridge.tools,
        stopWhen: stepCountIs(config.maxSteps),
        maxRetries: 0,
        abortSignal: requestSignal,
      });

      let streamFailed = false;
      for await (const part of result.fullStream) {
        if (part.type === 'text-delta') {
          writeEvent({ type: 'text_delta', text: part.text });
        } else if (part.type === 'abort') {
          streamFailed = true;
          writeEvent({
            type: 'error',
            code: 'LLM_TIMEOUT',
            message: timeoutSignal.aborted
              ? `LLM request timed out after ${config.requestTimeoutMs ?? 90_000}ms.`
              : 'LLM request was aborted.',
          });
        } else if (part.type === 'error') {
          streamFailed = true;
          const classified = classifyLlmError(part.error);
          writeEvent({ type: 'error', code: classified.code, message: classified.message });
        }
      }

      if (!streamFailed && timeoutSignal.aborted) {
        streamFailed = true;
        writeEvent({
          type: 'error',
          code: 'LLM_TIMEOUT',
          message: `LLM request timed out after ${config.requestTimeoutMs ?? 90_000}ms.`,
        });
      }

      if (!streamFailed) {
        const usage = await result.totalUsage;
        const promptTokens = usage?.inputTokens ?? 0;
        const completionTokens = usage?.outputTokens ?? 0;
        const totalTokens = usage?.totalTokens ?? promptTokens + completionTokens;
        const latencyMs = Date.now() - startTime;

        writeEvent({
          type: 'usage',
          provider: resolved.provider,
          model: resolved.modelId,
          promptTokens,
          completionTokens,
          totalTokens,
          estimatedCostUsd: estimateCostUsd(resolved.modelId, promptTokens, completionTokens),
          latencyMs,
          toolCalls: toolCallsCount,
        });
      }
      writeEvent({ type: 'done' });
    } catch (err) {
      console.error('Genie agent stream error:', err);
      writeEvent({
        type: 'error',
        code: 'AGENT_ERROR',
        message: err instanceof Error ? err.message : 'Agent execution failed.',
      });
    } finally {
      await bridge?.close();
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
  });

  return app;
}
