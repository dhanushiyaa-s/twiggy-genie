export interface McpServerConfig {
  port: number;
  commerceApiUrl: string;
  corsOrigin: string | true;
  sessionTtlMs: number;
  requestTimeoutMs: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer; received "${raw}".`);
  }
  return parsed;
}

export function loadMcpConfig(env: NodeJS.ProcessEnv = process.env): McpServerConfig {
  const commerceApiUrl = (env.COMMERCE_API_URL?.trim() || 'http://localhost:4000').replace(
    /\/+$/,
    '',
  );

  return {
    port: parsePositiveInt(env.MCP_PORT ?? env.PORT, 4100, 'MCP_PORT'),
    commerceApiUrl,
    corsOrigin: env.CORS_ORIGIN?.trim() || true,
    sessionTtlMs: parsePositiveInt(env.MCP_SESSION_TTL_MS, 30 * 60 * 1000, 'MCP_SESSION_TTL_MS'),
    requestTimeoutMs: parsePositiveInt(
      env.MCP_COMMERCE_TIMEOUT_MS,
      15_000,
      'MCP_COMMERCE_TIMEOUT_MS',
    ),
  };
}
