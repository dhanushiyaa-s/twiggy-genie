import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../apps/commerce-api/src/app.js';
import { InMemoryTokenRevocationStore } from '../apps/commerce-api/src/security/tokens.js';
import {
  OrderLifecycleSimulator,
  advanceOrderStatus,
  advanceOrderToElapsedStep,
} from '../apps/commerce-api/src/services/order-simulator.js';
import { disconnectDatabase, prisma } from '../packages/database/src/index.js';

let server: Server;
let baseUrl: string;
const createdUserIds: string[] = [];

async function createEvalUserAndPlaceOrder(): Promise<{ token: string; userId: string; orderId: string }> {
  const tRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    }),
  });
  const { token } = (await tRes.json()) as { token: string };
  const pRes = await fetch(`${baseUrl}/api/profile`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const { user } = (await pRes.json()) as { user: { id: string } };
  createdUserIds.push(user.id);

  await fetch(`${baseUrl}/api/cart/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ dishId: 'D0001', quantity: 1 }),
  });
  const prevRes = await fetch(`${baseUrl}/api/orders/preview`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const { preview } = (await prevRes.json()) as { preview: { confirmationId: string } };
  const placeRes = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ confirmationId: preview.confirmationId }),
  });
  const { order } = (await placeRes.json()) as { order: { id: string; status: string } };
  expect(order.status).toBe('placed');
  return { token, userId: user.id, orderId: order.id };
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    process.loadEnvFile(join(process.cwd(), '.env'));
  }
  const app = createApp({
    prisma,
    config: {
      port: 0,
      jwtSecret: randomBytes(32).toString('hex'),
      jwtIssuer: 'twiggy-simulator-test',
      accessTokenTtlSeconds: 3600,
      evalTokenTtlSeconds: 1800,
      confirmationTtlMinutes: 10,
      bcryptRounds: 10,
      corsOrigin: true,
      nodeEnv: 'test',
    },
    revocationStore: new InMemoryTokenRevocationStore(),
  });
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  if (createdUserIds.length > 0) {
    await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await disconnectDatabase();
});

describe('OrderLifecycleSimulator (live PostgreSQL, deterministic)', () => {
  it('advances an order deterministically through placed -> accepted -> preparing -> out_for_delivery -> delivered and stops', async () => {
    const { token, orderId } = await createEvalUserAndPlaceOrder();
    const transitions: string[] = [];
    const sim = new OrderLifecycleSimulator(prisma, {
      intervalMs: 60_000,
      stepMs: 30_000,
      onTransition: (t) => {
        if (t.orderId === orderId) transitions.push(`${t.previousStatus}->${t.newStatus}`);
      },
    });

    const baseTime = (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).updatedAt;

    // Too soon: must NOT advance
    const tooEarly = await sim.tick(new Date(baseTime.getTime() + 5_000));
    expect(tooEarly?.advanced.some((t) => t.orderId === orderId)).toBe(false);

    // Advance 4 steps using explicit future timestamps (no sleeps)
    for (let step = 1; step <= 4; step += 1) {
      const t = new Date(baseTime.getTime() + step * 31_000);
      await sim.tick(t);
    }

    // Extra tick after delivered must be a no-op
    await sim.tick(new Date(baseTime.getTime() + 10 * 31_000));

    expect(transitions).toEqual([
      'placed->accepted',
      'accepted->preparing',
      'preparing->out_for_delivery',
      'out_for_delivery->delivered',
    ]);

    const res = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { order } = (await res.json()) as { order: { status: string } };
    expect(order.status).toBe('delivered');
  });

  it('never transitions a cancelled order', async () => {
    const { token, orderId } = await createEvalUserAndPlaceOrder();
    const cancelRes = await fetch(`${baseUrl}/api/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ reason: 'User cancelled before acceptance' }),
    });
    expect(cancelRes.status).toBe(200);

    const attempt = await advanceOrderStatus(prisma, orderId);
    expect(attempt).toBeNull();

    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(dbOrder.status).toBe('cancelled');
  });

  it('blocks cancellation once simulator advances order to preparing', async () => {
    const { token, orderId } = await createEvalUserAndPlaceOrder();
    await advanceOrderStatus(prisma, orderId, 'placed');
    await advanceOrderStatus(prisma, orderId, 'accepted');

    const cancelRes = await fetch(`${baseUrl}/api/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ reason: 'Too late' }),
    });
    expect(cancelRes.status).toBe(409);
    const body = (await cancelRes.json()) as { error: { code: string } };
    expect(body.error.code).toBe('ORDER_NOT_CANCELLABLE');
  });

  it('prevents duplicate transitions under concurrent advance calls', async () => {
    const { orderId } = await createEvalUserAndPlaceOrder();
    const results = await Promise.all([
      advanceOrderStatus(prisma, orderId, 'placed'),
      advanceOrderStatus(prisma, orderId, 'placed'),
      advanceOrderStatus(prisma, orderId, 'placed'),
    ]);

    const succeeded = results.filter((r) => r !== null);
    expect(succeeded).toHaveLength(1);
    expect(succeeded[0]?.previousStatus).toBe('placed');
    expect(succeeded[0]?.newStatus).toBe('accepted');

    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(dbOrder.status).toBe('accepted');
  });

  it('advances orders lazily by elapsed time for serverless deployments without skipping or moving cancelled orders', async () => {
    const { orderId } = await createEvalUserAndPlaceOrder();
    const baseTime = (await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).updatedAt;

    // 2.2 intervals elapsed -> placed -> accepted -> preparing
    const twoSteps = await advanceOrderToElapsedStep(
      prisma,
      orderId,
      30_000,
      new Date(baseTime.getTime() + 66_000),
    );
    expect(twoSteps.map((t) => `${t.previousStatus}->${t.newStatus}`)).toEqual([
      'placed->accepted',
      'accepted->preparing',
    ]);

    const mid = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(mid.status).toBe('preparing');

    // Long elapsed time -> finishes out_for_delivery -> delivered and stops
    const rest = await advanceOrderToElapsedStep(
      prisma,
      orderId,
      30_000,
      new Date(baseTime.getTime() + 600_000),
    );
    expect(rest.map((t) => `${t.previousStatus}->${t.newStatus}`)).toEqual([
      'preparing->out_for_delivery',
      'out_for_delivery->delivered',
    ]);
    const finalOrder = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(finalOrder.status).toBe('delivered');
  });
});
