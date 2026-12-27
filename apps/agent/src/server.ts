import { createAgentApp } from './app.js';
import { loadAgentConfig } from './config.js';

const config = loadAgentConfig();
const app = createAgentApp({ config });

const server = app.listen(config.port, () => {
  console.log(
    `Twiggy Genie Agent listening on http://localhost:${config.port} (MCP: ${config.mcpServerUrl}, LLM configured: ${Boolean(config.llmApiKey)})`,
  );
});

function shutdown(signal: string): void {
  console.log(`Received ${signal}; shutting down Genie Agent...`);
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
