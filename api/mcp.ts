import type { IncomingMessage, ServerResponse } from 'node:http';
import { createMcpApp } from '../apps/mcp-server/dist/app.js';
import { loadMcpConfig } from '../apps/mcp-server/dist/config.js';

function resolveOrigin(req: IncomingMessage): string {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = typeof protoHeader === 'string' ? protoHeader.split(',')[0].trim() : 'https';
  const hostHeader = req.headers['x-forwarded-host'] ?? req.headers.host;
  const host = typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim() : '';
  return host ? `${proto}://${host}` : '';
}

/**
 * Vercel Serverless handler for Twiggy MCP Server (stateless Streamable HTTP).
 * No in-memory session state is assumed between invocations; every request
 * authenticates the caller's Bearer JWT against the Commerce API.
 */
export default function handler(req: IncomingMessage, res: ServerResponse) {
  const origin = resolveOrigin(req);
  const envUrl = process.env.COMMERCE_API_URL?.trim();
  const baseConfig = loadMcpConfig();
  const commerceApiUrl = envUrl && !envUrl.includes('localhost')
    ? envUrl.replace(/\/+$/, '')
    : origin
      ? `${origin}/commerce`
      : baseConfig.commerceApiUrl;

  const { app } = createMcpApp({
    stateless: true,
    config: {
      ...baseConfig,
      commerceApiUrl,
    },
  });

  if (req.url && !req.url.startsWith('/mcp') && !req.url.startsWith('/health')) {
    req.url = '/mcp';
  }
  return app(req as never, res as never);
}
