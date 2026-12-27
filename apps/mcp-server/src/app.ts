import type { IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import helmet from 'helmet';
import { CommerceApiClient } from './commerce-client.js';
import { type McpServerConfig, loadMcpConfig } from './config.js';
import { McpSessionStore } from './session-store.js';
import { createTwiggyMcpServer } from './tools.js';

export interface CreateMcpAppOptions {
  config?: McpServerConfig;
  commerceClient?: CommerceApiClient;
  sessionStore?: McpSessionStore;
  /**
   * When true, runs stateless Streamable HTTP (no Mcp-Session-Id persistence)
   * suitable for serverless deployments such as Vercel Functions.
   */
  stateless?: boolean;
}

function sendJsonRpcError(
  res: Response,
  status: number,
  code: number,
  message: string,
  extraHeaders?: Record<string, string>,
): void {
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.status(status).json({
    jsonrpc: '2.0',
    error: { code, message },
    id: null,
  });
}

function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
  return match ? match[1] : null;
}

function getSessionIdHeader(req: Request): string | undefined {
  const raw = req.headers['mcp-session-id'];
  if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim();
  return undefined;
}

export function createMcpApp(options: CreateMcpAppOptions = {}): {
  app: Express;
  sessionStore: McpSessionStore;
} {
  const config = options.config ?? loadMcpConfig();
  const commerceClient =
    options.commerceClient ?? new CommerceApiClient(config.commerceApiUrl, config.requestTimeoutMs);
  const sessionStore = options.sessionStore ?? new McpSessionStore(config.sessionTtlMs);

  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigin,
      exposedHeaders: ['Mcp-Session-Id'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'Last-Event-ID'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'mcp-server',
      mode: options.stateless ? 'stateless' : 'stateful',
      activeSessions: sessionStore.size(),
    });
  });

  async function authenticateRequest(
    req: Request,
    res: Response,
  ): Promise<{ userId: string; token: string } | null> {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      sendJsonRpcError(
        res,
        401,
        -32001,
        'Authentication required: provide a valid Authorization: Bearer <token> header.',
        { 'WWW-Authenticate': 'Bearer' },
      );
      return null;
    }

    const authResult = await commerceClient.verifyBearerToken(token);
    if (!authResult.ok) {
      const status = authResult.status === 401 ? 401 : authResult.status;
      sendJsonRpcError(
        res,
        status,
        -32001,
        authResult.error.message || 'Invalid or expired authentication token.',
        status === 401 ? { 'WWW-Authenticate': 'Bearer' } : undefined,
      );
      return null;
    }

    return { userId: authResult.data.user.id, token };
  }

  app.post('/mcp', async (req: Request, res: Response) => {
    const auth = await authenticateRequest(req, res);
    if (!auth) return;

    if (options.stateless) {
      const server = createTwiggyMcpServer(commerceClient, {
        getBearerToken: () => auth.token,
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(req as unknown as IncomingMessage, res, req.body);
      } catch (err) {
        console.error('MCP stateless POST handler error:', err);
        if (!res.headersSent) {
          sendJsonRpcError(res, 500, -32603, 'Internal MCP server error.');
        }
      }
      return;
    }

    const sessionId = getSessionIdHeader(req);
    if (sessionId) {
      const session = sessionStore.get(sessionId);
      if (!session) {
        sendJsonRpcError(res, 404, -32000, 'MCP session not found or expired.');
        return;
      }
      // Enforce strict per-user session binding (prevents cross-user session hijacking)
      if (session.userId !== auth.userId) {
        sendJsonRpcError(res, 403, -32003, 'Session belongs to a different authenticated user.');
        return;
      }
      session.bearerTokenRef.current = auth.token;
      try {
        await session.transport.handleRequest(req as unknown as IncomingMessage, res, req.body);
      } catch (err) {
        console.error('MCP POST handler error:', err);
        if (!res.headersSent) {
          sendJsonRpcError(res, 500, -32603, 'Internal MCP server error.');
        }
      }
      return;
    }

    if (!isInitializeRequest(req.body)) {
      sendJsonRpcError(
        res,
        400,
        -32000,
        'Bad Request: Mcp-Session-Id header is required for non-initialize requests.',
      );
      return;
    }

    const bearerTokenRef = { current: auth.token };
    const server = createTwiggyMcpServer(commerceClient, {
      getBearerToken: () => bearerTokenRef.current,
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (initializedSessionId) => {
        sessionStore.set({
          sessionId: initializedSessionId,
          userId: auth.userId,
          transport,
          server,
          bearerTokenRef,
          lastSeenAt: Date.now(),
        });
      },
    });

    transport.onclose = () => {
      if (transport.sessionId) {
        void sessionStore.delete(transport.sessionId);
      }
    };

    try {
      await server.connect(transport);
      await transport.handleRequest(req as unknown as IncomingMessage, res, req.body);
    } catch (err) {
      console.error('MCP initialize handler error:', err);
      if (!res.headersSent) {
        sendJsonRpcError(res, 500, -32603, 'Failed to initialize MCP session.');
      }
    }
  });

  app.get('/mcp', async (req: Request, res: Response) => {
    if (options.stateless) {
      sendJsonRpcError(res, 405, -32000, 'Method not allowed in stateless MCP mode.');
      return;
    }
    const auth = await authenticateRequest(req, res);
    if (!auth) return;

    const sessionId = getSessionIdHeader(req);
    if (!sessionId) {
      sendJsonRpcError(res, 400, -32000, 'Missing Mcp-Session-Id header.');
      return;
    }
    const session = sessionStore.get(sessionId);
    if (!session) {
      sendJsonRpcError(res, 404, -32000, 'MCP session not found or expired.');
      return;
    }
    if (session.userId !== auth.userId) {
      sendJsonRpcError(res, 403, -32003, 'Session belongs to a different authenticated user.');
      return;
    }

    session.bearerTokenRef.current = auth.token;
    try {
      await session.transport.handleRequest(req as unknown as IncomingMessage, res);
    } catch (err) {
      console.error('MCP GET handler error:', err);
      if (!res.headersSent) {
        sendJsonRpcError(res, 500, -32603, 'Internal MCP stream error.');
      }
    }
  });

  app.delete('/mcp', async (req: Request, res: Response) => {
    if (options.stateless) {
      sendJsonRpcError(res, 405, -32000, 'Method not allowed in stateless MCP mode.');
      return;
    }
    const auth = await authenticateRequest(req, res);
    if (!auth) return;

    const sessionId = getSessionIdHeader(req);
    if (!sessionId) {
      sendJsonRpcError(res, 400, -32000, 'Missing Mcp-Session-Id header.');
      return;
    }
    const session = sessionStore.get(sessionId);
    if (!session) {
      sendJsonRpcError(res, 404, -32000, 'MCP session not found or expired.');
      return;
    }
    if (session.userId !== auth.userId) {
      sendJsonRpcError(res, 403, -32003, 'Session belongs to a different authenticated user.');
      return;
    }

    session.bearerTokenRef.current = auth.token;
    try {
      await session.transport.handleRequest(req as unknown as IncomingMessage, res);
    } finally {
      await sessionStore.delete(sessionId);
    }
  });

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
      },
    });
  });

  return { app, sessionStore };
}
