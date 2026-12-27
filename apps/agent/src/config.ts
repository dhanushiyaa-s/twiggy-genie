export interface AgentConfig {
  port: number;
  commerceApiUrl: string;
  mcpServerUrl: string;
  llmProvider: string;
  llmModel: string;
  llmApiKey: string;
  corsOrigin: string | true;
  maxSteps: number;
  requestTimeoutMs?: number;
  transientMaxRetries?: number;
  transientBaseDelayMs?: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer; received "${raw}".`);
  }
  return parsed;
}

export function loadAgentConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
  return {
    port: parsePositiveInt(env.AGENT_PORT ?? env.PORT, 4200, 'AGENT_PORT'),
    commerceApiUrl: (env.COMMERCE_API_URL?.trim() || 'http://localhost:4000').replace(/\/+$/, ''),
    mcpServerUrl: env.MCP_SERVER_URL?.trim() || 'http://localhost:4100/mcp',
    llmProvider: (env.LLM_PROVIDER?.trim() || '').toLowerCase(),
    llmModel: env.LLM_MODEL?.trim() || '',
    llmApiKey: env.LLM_API_KEY?.trim() || '',
    corsOrigin: env.CORS_ORIGIN?.trim() || true,
    maxSteps: parsePositiveInt(env.AGENT_MAX_STEPS, 8, 'AGENT_MAX_STEPS'),
    requestTimeoutMs: parsePositiveInt(env.AGENT_REQUEST_TIMEOUT_MS, 90_000, 'AGENT_REQUEST_TIMEOUT_MS'),
    transientMaxRetries: parsePositiveInt(env.AGENT_TRANSIENT_MAX_RETRIES, 2, 'AGENT_TRANSIENT_MAX_RETRIES'),
    transientBaseDelayMs: parsePositiveInt(env.AGENT_TRANSIENT_BASE_DELAY_MS, 2000, 'AGENT_TRANSIENT_BASE_DELAY_MS'),
  };
}
