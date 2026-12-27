import type { IncomingMessage, ServerResponse } from 'node:http';
import { createAgentApp } from '../apps/agent/dist/app.js';
import { loadAgentConfig } from '../apps/agent/dist/config.js';

function resolveOrigin(req: IncomingMessage): string {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = typeof protoHeader === 'string' ? protoHeader.split(',')[0].trim() : 'https';
  const hostHeader = req.headers['x-forwarded-host'] ?? req.headers.host;
  const host = typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim() : '';
  return host ? `${proto}://${host}` : '';
}

/**
 * Vercel Serverless streaming handler for Twiggy Genie Agent.
 * Strips the `/agent` prefix and resolves same-origin `/commerce` and `/mcp`
 * URLs automatically when explicit non-localhost env URLs are not set.
 */
export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.url && req.url.startsWith('/agent')) {
    const stripped = req.url.slice('/agent'.length);
    req.url = stripped.startsWith('/') ? stripped : `/${stripped}`;
  }

  const origin = resolveOrigin(req);
  const baseConfig = loadAgentConfig();
  const envCommerce = process.env.COMMERCE_API_URL?.trim();
  const envMcp = process.env.MCP_SERVER_URL?.trim();

  const commerceApiUrl =
    envCommerce && !envCommerce.includes('localhost')
      ? envCommerce.replace(/\/+$/, '')
      : origin
        ? `${origin}/commerce`
        : baseConfig.commerceApiUrl;

  const mcpServerUrl =
    envMcp && !envMcp.includes('localhost')
      ? envMcp
      : origin
        ? `${origin}/mcp`
        : baseConfig.mcpServerUrl;

  const app = createAgentApp({
    config: {
      ...baseConfig,
      commerceApiUrl,
      mcpServerUrl,
    },
  });

  return app(req as never, res as never);
}
