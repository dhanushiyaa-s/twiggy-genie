import { createMcpApp } from './app.js';
import { loadMcpConfig } from './config.js';

const config = loadMcpConfig();
const { app, sessionStore } = createMcpApp({ config });

const server = app.listen(config.port, () => {
  console.log(
    `Twiggy MCP Server listening on http://localhost:${config.port}/mcp (upstream: ${config.commerceApiUrl})`,
  );
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}; shutting down MCP Server...`);
  await sessionStore.closeAll();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
