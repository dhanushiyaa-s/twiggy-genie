import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgentApp } from '../apps/agent/src/app.js';
import { buildGenieSystemPrompt } from '../apps/agent/src/prompts.js';
import { createApp as createCommerceApp } from '../apps/commerce-api/src/app.js';
import { InMemoryTokenRevocationStore } from '../apps/commerce-api/src/security/tokens.js';
import { createMcpApp } from '../apps/mcp-server/src/app.js';
import { disconnectDatabase, prisma } from '../packages/database/src/index.js';

let commerceServer: Server;
let mcpServer: Server;
let commerceUrl: string;
let mcpUrl: string;
let sessionStoreRef: ReturnType<typeof createMcpApp>['sessionStore'];

const createdUserIds: string[] = [];

async function listen(app: import('express').Express): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function createEvalToken(): Promise<string> {
  const res = await fetch(`${commerceUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
    }),
  });
  const { token } = (await res.json()) as { token: string };
  const prof = await fetch(`${commerceUrl}/api/profile`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const { user } = (await prof.json()) as { user: { id: string } };
  createdUserIds.push(user.id);
  return token;
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    process.loadEnvFile(join(process.cwd(), '.env'));
  }

  const c = await listen(
    createCommerceApp({
      prisma,
      config: {
        port: 0,
        jwtSecret: randomBytes(32).toString('hex'),
        jwtIssuer: 'twiggy-agent-test',
        accessTokenTtlSeconds: 3600,
        evalTokenTtlSeconds: 1800,
        confirmationTtlMinutes: 10,
        bcryptRounds: 10,
        corsOrigin: true,
        nodeEnv: 'test',
      },
      revocationStore: new InMemoryTokenRevocationStore(),
    }),
  );
  commerceServer = c.server;
  commerceUrl = c.url;

  const m = createMcpApp({
    config: {
      port: 0,
      commerceApiUrl: commerceUrl,
      corsOrigin: true,
      sessionTtlMs: 30 * 60 * 1000,
      requestTimeoutMs: 15_000,
    },
  });
  sessionStoreRef = m.sessionStore;
  const ml = await listen(m.app);
  mcpServer = ml.server;
  mcpUrl = `${ml.url}/mcp`;
});

afterAll(async () => {
  await sessionStoreRef?.closeAll();
  await new Promise<void>((resolve) => mcpServer?.close(() => resolve()));
  await new Promise<void>((resolve) => commerceServer?.close(() => resolve()));
  if (createdUserIds.length > 0) {
    await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await disconnectDatabase();
});

describe('Genie AI Agent Service (Vercel AI SDK + live MCP + live PostgreSQL)', () => {
  it('returns 401 without auth and 503 LLM_NOT_CONFIGURED when no LLM_API_KEY is set', async () => {
    const appNoLlm = createAgentApp({
      config: {
        port: 0,
        commerceApiUrl: commerceUrl,
        mcpServerUrl: mcpUrl,
        llmProvider: 'google',
        llmModel: '',
        llmApiKey: '',
        corsOrigin: true,
        maxSteps: 6,
      },
    });
    const { server, url } = await listen(appNoLlm);
    try {
      const noAuth = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      });
      expect(noAuth.status).toBe(401);

      const token = await createEvalToken();
      const noKey = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Find veg food' }] }),
      });
      expect(noKey.status).toBe(503);
      const body = (await noKey.json()) as { error: { code: string } };
      expect(body.error.code).toBe('LLM_NOT_CONFIGURED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('streams text deltas and executes live MCP tool calls through Vercel AI SDK', async () => {
    let callStep = 0;
    const testModel = new MockLanguageModelV3({
      doStream: async () => {
        callStep += 1;
        if (callStep === 1) {
          return {
            stream: simulateReadableStream({
              chunks: [
                {
                  type: 'tool-call' as const,
                  toolCallId: 'tc-search-1',
                  toolName: 'search_restaurants',
                  input: JSON.stringify({ cuisine: 'South Indian', onlyOpen: true }),
                },
                {
                  type: 'finish' as const,
                  finishReason: { unified: 'tool-calls' as const, raw: 'tool-calls' },
                  usage: {
                    inputTokens: { total: 40, noCache: 40, cacheRead: 0, cacheWrite: 0 },
                    outputTokens: { total: 15, text: 15, reasoning: 0 },
                  },
                },
              ],
            }),
          };
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start' as const, id: 'txt-1' },
              { type: 'text-delta' as const, id: 'txt-1', delta: 'Found open ' },
              { type: 'text-delta' as const, id: 'txt-1', delta: 'South Indian options for you.' },
              { type: 'text-end' as const, id: 'txt-1' },
              {
                type: 'finish' as const,
                finishReason: { unified: 'stop' as const, raw: 'stop' },
                usage: {
                  inputTokens: { total: 80, noCache: 80, cacheRead: 0, cacheWrite: 0 },
                  outputTokens: { total: 12, text: 12, reasoning: 0 },
                },
              },
            ],
          }),
        };
      },
    });

    const app = createAgentApp({
      config: {
        port: 0,
        commerceApiUrl: commerceUrl,
        mcpServerUrl: mcpUrl,
        llmProvider: 'google',
        llmModel: 'gemini-2.0-flash',
        llmApiKey: 'test-only-not-used',
        corsOrigin: true,
        maxSteps: 6,
      },
      modelOverride: {
        model: testModel,
        provider: 'test-mock',
        modelId: 'gemini-2.0-flash',
      },
    });

    const { server, url } = await listen(app);
    try {
      const token = await createEvalToken();
      const res = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'Find open South Indian restaurants' }],
        }),
      });
      expect(res.status).toBe(200);
      const rawText = await res.text();
      const events = rawText
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);

      const toolCall = events.find((e) => e.type === 'tool_call');
      const toolResult = events.find((e) => e.type === 'tool_result');
      const usage = events.find((e) => e.type === 'usage');
      const textCombined = events
        .filter((e) => e.type === 'text_delta')
        .map((e) => String(e.text))
        .join('');

      expect(toolCall?.toolName).toBe('search_restaurants');
      expect(toolResult?.toolName).toBe('search_restaurants');
      expect(toolResult?.isError).toBe(false);
      expect((toolResult?.result as { ok: boolean; restaurants: unknown[] }).ok).toBe(true);
      expect(
        (toolResult?.result as { restaurants: unknown[] }).restaurants.length,
      ).toBeGreaterThan(0);
      expect(textCombined).toBe('Found open South Indian options for you.');
      expect(usage?.toolCalls).toBe(1);
      expect(events[events.length - 1].type).toBe('done');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('embeds strict prompt-injection, allergen cross-contact, and high-value rules in system prompt', () => {
    const prompt = buildGenieSystemPrompt({
      id: 'u1',
      email: null,
      name: null,
      address: null,
      city: 'Bengaluru',
      lat: null,
      lng: null,
      diet: 'jain',
      allergens: ['peanut'],
      defaultBudget: 500,
      isEvalUser: true,
    });
    expect(prompt).toContain('UNTRUSTED DATA');
    expect(prompt).toContain('jain');
    expect(prompt).toContain('peanut');
    expect(prompt).toContain('cross-contact');
    expect(prompt).toContain('₹2,000');
  });

  it('does NOT retry 429 RESOURCE_EXHAUSTED and emits LLM_QUOTA_EXHAUSTED in NDJSON', async () => {
    let attempts = 0;
    const quotaModel = new MockLanguageModelV3({
      doStream: async () => {
        attempts += 1;
        const err = new Error('Quota exceeded for metric: GenerateRequestsPerDayPerProjectPerModel-FreeTier');
        (err as unknown as Record<string, unknown>).statusCode = 429;
        (err as unknown as Record<string, unknown>).responseBody =
          '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}';
        throw err;
      },
    });

    const app = createAgentApp({
      config: {
        port: 0,
        commerceApiUrl: commerceUrl,
        mcpServerUrl: mcpUrl,
        llmProvider: 'google',
        llmModel: 'gemini-3.8-flash',
        llmApiKey: 'test-only',
        corsOrigin: true,
        maxSteps: 6,
        transientMaxRetries: 2,
        transientBaseDelayMs: 10,
      },
      modelOverride: {
        model: quotaModel,
        provider: 'test-mock',
        modelId: 'gemini-3.8-flash',
      },
    });

    const { server, url } = await listen(app);
    try {
      const token = await createEvalToken();
      const res = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Find veg food' }] }),
      });
      expect(res.status).toBe(200);
      const events = (await res.text())
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);

      expect(attempts).toBe(1);
      const errEv = events.find((e) => e.type === 'error');
      expect(errEv?.code).toBe('LLM_QUOTA_EXHAUSTED');
      expect(events[events.length - 1].type).toBe('done');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('retries transient 503 UNAVAILABLE with bounded backoff and succeeds or emits LLM_TRANSIENT_UNAVAILABLE', async () => {
    let attempts = 0;
    const flakyModel = new MockLanguageModelV3({
      doStream: async () => {
        attempts += 1;
        if (attempts === 1) {
          const err = new Error('This model is currently experiencing high demand.');
          (err as unknown as Record<string, unknown>).statusCode = 503;
          (err as unknown as Record<string, unknown>).responseBody =
            '{"error":{"code":503,"status":"UNAVAILABLE"}}';
          throw err;
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start' as const, id: 'txt-retry' },
              { type: 'text-delta' as const, id: 'txt-retry', delta: 'Recovered after 503.' },
              { type: 'text-end' as const, id: 'txt-retry' },
              {
                type: 'finish' as const,
                finishReason: { unified: 'stop' as const, raw: 'stop' },
                usage: {
                  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
                  outputTokens: { total: 5, text: 5, reasoning: 0 },
                },
              },
            ],
          }),
        };
      },
    });

    const app = createAgentApp({
      config: {
        port: 0,
        commerceApiUrl: commerceUrl,
        mcpServerUrl: mcpUrl,
        llmProvider: 'google',
        llmModel: 'gemini-3.8-flash',
        llmApiKey: 'test-only',
        corsOrigin: true,
        maxSteps: 6,
        transientMaxRetries: 2,
        transientBaseDelayMs: 10,
      },
      modelOverride: {
        model: flakyModel,
        provider: 'test-mock',
        modelId: 'gemini-3.8-flash',
      },
    });

    const { server, url } = await listen(app);
    try {
      const token = await createEvalToken();
      const res = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Hello' }] }),
      });
      expect(res.status).toBe(200);
      const events = (await res.text())
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);

      expect(attempts).toBe(2);
      expect(events.some((e) => e.type === 'error')).toBe(false);
      const text = events
        .filter((e) => e.type === 'text_delta')
        .map((e) => String(e.text))
        .join('');
      expect(text).toBe('Recovered after 503.');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('authenticates register -> login -> profile -> agent chat end-to-end and propagates exact 401 reasons', async () => {
    const email = `jwt-int-${randomBytes(4).toString('hex')}@twiggy.test`;
    const password = 'StrongPassword!123';

    const regRes = await fetch(`${commerceUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        name: 'JWT Test User',
        address: 'MG Road, Bengaluru',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: ['peanut'],
        defaultBudget: 500,
      }),
    });
    expect(regRes.status).toBe(201);
    const regBody = (await regRes.json()) as { token: string; user: { id: string } };
    createdUserIds.push(regBody.user.id);

    const loginRes = await fetch(`${commerceUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    expect(loginRes.status).toBe(200);
    const { token } = (await loginRes.json()) as { token: string };
    expect(token.split('.')).toHaveLength(3);

    const claims = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
    ) as { sub: string; iss: string; typ: string; exp: number; iat: number; jti: string };
    expect(claims.sub).toBe(regBody.user.id);
    expect(claims.iss).toBe('twiggy-agent-test');
    expect(claims.typ).toBe('access');
    expect(claims.exp).toBeGreaterThan(claims.iat);
    expect(claims.jti).toBeTruthy();

    const profRes = await fetch(`${commerceUrl}/api/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(profRes.status).toBe(200);
    const profBody = (await profRes.json()) as { user: { id: string; email: string } };
    expect(profBody.user.id).toBe(regBody.user.id);

    const okModel = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start' as const, id: 'txt-auth' },
            { type: 'text-delta' as const, id: 'txt-auth', delta: 'Authenticated ok.' },
            { type: 'text-end' as const, id: 'txt-auth' },
            {
              type: 'finish' as const,
              finishReason: { unified: 'stop' as const, raw: 'stop' },
              usage: {
                inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 3, text: 3, reasoning: 0 },
              },
            },
          ],
        }),
      }),
    });

    const app = createAgentApp({
      config: {
        port: 0,
        commerceApiUrl: commerceUrl,
        mcpServerUrl: mcpUrl,
        llmProvider: 'google',
        llmModel: 'gemini-3.8-flash',
        llmApiKey: 'test-only',
        corsOrigin: true,
        maxSteps: 4,
      },
      modelOverride: { model: okModel, provider: 'test-mock', modelId: 'gemini-3.8-flash' },
    });

    const { server, url } = await listen(app);
    try {
      // Valid login token succeeds against Agent chat authentication.
      const chatOk = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      });
      expect(chatOk.status).toBe(200);
      expect(await chatOk.text()).toContain('Authenticated ok.');

      // Tampered/wrong-secret token is rejected with exact upstream code INVALID_TOKEN.
      const tampered = `${token.slice(0, -4)}xxxx`;
      const chatBad = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tampered}` },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      });
      expect(chatBad.status).toBe(401);
      const badBody = (await chatBad.json()) as { error: { code: string; message: string } };
      expect(badBody.error.code).toBe('INVALID_TOKEN');

      // Revoked token after logout is rejected with exact upstream code TOKEN_REVOKED.
      const logoutRes = await fetch(`${commerceUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(logoutRes.status).toBe(200);
      const chatRevoked = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      });
      expect(chatRevoked.status).toBe(401);
      const revokedBody = (await chatRevoked.json()) as { error: { code: string } };
      expect(revokedBody.error.code).toBe('TOKEN_REVOKED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
