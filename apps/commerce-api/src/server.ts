import { disconnectDatabase, prisma } from '@twiggy/database';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { OrderLifecycleSimulator } from './services/order-simulator.js';

const config = loadConfig();
const app = createApp({ config });

const simulatorEnabled = (process.env.ORDER_SIMULATOR_ENABLED ?? 'true').toLowerCase() !== 'false';
const simulatorIntervalMs = Number(process.env.ORDER_SIMULATOR_INTERVAL_MS ?? 15_000);
const simulatorStepMs = Number(process.env.ORDER_SIMULATOR_STEP_MS ?? 30_000);

const simulator = simulatorEnabled
  ? new OrderLifecycleSimulator(prisma, {
      intervalMs: Number.isInteger(simulatorIntervalMs) && simulatorIntervalMs > 0 ? simulatorIntervalMs : 15_000,
      stepMs: Number.isInteger(simulatorStepMs) && simulatorStepMs > 0 ? simulatorStepMs : 30_000,
      onTransition: (t) => {
        console.log(
          `[order-simulator] Order ${t.orderId}: ${t.previousStatus} -> ${t.newStatus}`,
        );
      },
      onError: (err) => {
        console.error('[order-simulator] Tick error:', err);
      },
    })
  : null;

const server = app.listen(config.port, () => {
  console.log(`Twiggy Commerce API listening on http://localhost:${config.port}`);
  if (simulator) {
    simulator.start();
    console.log(
      `[order-simulator] Started (interval=${simulatorIntervalMs}ms, step=${simulatorStepMs}ms)`,
    );
  }
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}; shutting down Commerce API...`);
  simulator?.stop();
  server.close(async () => {
    await disconnectDatabase();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
