import type { IncomingMessage, ServerResponse } from 'node:http';
import { prisma } from '@twiggy/database';
import { advanceEligibleOrders } from '../../apps/commerce-api/dist/services/order-simulator.js';

/**
 * Serverless-compatible scheduled order progression endpoint (Vercel Cron).
 * Also complemented by atomic lazy progression on GET /api/orders and GET /api/orders/:id.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret) {
    const authHeader = req.headers.authorization;
    if (authHeader !== `Bearer ${cronSecret}`) {
      res.statusCode = 401;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Invalid cron secret.' } }));
      return;
    }
  }

  const rawStep = Number(process.env.ORDER_SIMULATOR_STEP_MS ?? 30_000);
  const stepMs = Number.isInteger(rawStep) && rawStep > 0 ? rawStep : 30_000;
  const result = await advanceEligibleOrders(prisma, { stepMs });

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      ok: true,
      checkedAt: result.checkedAt.toISOString(),
      advancedCount: result.advanced.length,
      skipped: result.skipped,
      advanced: result.advanced,
    }),
  );
}
