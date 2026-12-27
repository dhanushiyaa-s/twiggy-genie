import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../apps/commerce-api/src/app.js';
import type { CommerceApiConfig } from '../apps/commerce-api/src/config.js';
import { InMemoryTokenRevocationStore } from '../apps/commerce-api/src/security/tokens.js';
import { DELIVERY_FEE_INR, TAX_RATE } from '../apps/commerce-api/src/services/order.service.js';
import { disconnectDatabase, prisma } from '../packages/database/src/index.js';
import { ALLERGEN_CROSS_CONTACT_NOTICE, HIGH_VALUE_ORDER_THRESHOLD_INR } from '@twiggy/validation';

const testConfig: CommerceApiConfig = {
  port: 4000,
  jwtSecret: randomBytes(32).toString('hex'),
  jwtIssuer: 'twiggy-commerce-api-test',
  accessTokenTtlSeconds: 3600,
  evalTokenTtlSeconds: 1800,
  confirmationTtlMinutes: 10,
  bcryptRounds: 10,
  corsOrigin: true,
  nodeEnv: 'test',
};

const app = createApp({
  prisma,
  config: testConfig,
  revocationStore: new InMemoryTokenRevocationStore(),
});

const createdUserIds: string[] = [];

async function createEvalSession(input: {
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: 'Bengaluru' | 'Chennai' | 'Delhi' | 'Hyderabad' | 'Mumbai' | 'Pune';
  budget: number;
}): Promise<{ token: string; userId: string }> {
  const res = await request(app).post('/api/eval/token').send(input);
  expect(res.status).toBe(201);
  const token = res.body.token as string;
  const prof = await request(app).get('/api/profile').set('Authorization', `Bearer ${token}`);
  const userId = prof.body.user.id as string;
  createdUserIds.push(userId);
  return { token, userId };
}

beforeAll(() => {
  if (!process.env.DATABASE_URL) {
    process.loadEnvFile(join(process.cwd(), '.env'));
  }
});

afterAll(async () => {
  if (createdUserIds.length > 0) {
    // Delete orders first (Order.user is ON DELETE RESTRICT; cascades order_items)
    await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
    // Cascades carts, cart_items, order_confirmations
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await disconnectDatabase();
});

describe('Phase 6C & 6D: Complete Order Lifecycle & Security (live PostgreSQL)', () => {
  it('completes preview -> place -> list -> get -> cancel with exact pricing and clears cart', async () => {
    const { token } = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const d1 = await prisma.dish.findUniqueOrThrow({ where: { id: 'D0001' } });
    const expectedSubtotal = d1.price * 2;
    const expectedTaxes = Math.round(expectedSubtotal * TAX_RATE);
    const expectedTotal = expectedSubtotal + DELIVERY_FEE_INR + expectedTaxes;

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 2 });

    const previewRes = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`);
    expect(previewRes.status).toBe(200);
    const preview = previewRes.body.preview;
    expect(preview.subtotal).toBe(expectedSubtotal);
    expect(preview.deliveryFee).toBe(DELIVERY_FEE_INR);
    expect(preview.taxes).toBe(expectedTaxes);
    expect(preview.totalAmount).toBe(expectedTotal);
    expect(preview.withinBudget).toBe(true);
    expect(preview.requiresHighValueConfirmation).toBe(false);
    expect(preview.highValueChallengeToken).toBeUndefined();
    expect(preview.allergenNotice).toBe(ALLERGEN_CROSS_CONTACT_NOTICE);

    // Placing order creates immutable snapshot and clears cart
    const placeRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: preview.confirmationId });
    expect(placeRes.status).toBe(201);
    const order = placeRes.body.order;
    expect(order.status).toBe('placed');
    expect(order.totalAmount).toBe(expectedTotal);
    expect(order.highValueConfirmedAt).toBeNull();
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({
      dishId: 'D0001',
      dishName: d1.name,
      unitPrice: d1.price,
      quantity: 2,
      lineTotal: expectedSubtotal,
    });

    const cartAfter = await request(app).get('/api/cart').set('Authorization', `Bearer ${token}`);
    expect(cartAfter.body.cart.items).toHaveLength(0);
    expect(cartAfter.body.cart.restaurantId).toBeNull();

    // List and get order
    const listRes = await request(app).get('/api/orders').set('Authorization', `Bearer ${token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.orders.map((o: { id: string }) => o.id)).toEqual([order.id]);

    const getRes = await request(app)
      .get(`/api/orders/${order.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.order.id).toBe(order.id);

    // Cancel from placed succeeds
    const cancelRes = await request(app)
      .post(`/api/orders/${order.id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Changed my mind' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.order.status).toBe('cancelled');
    expect(cancelRes.body.order.cancelledAt).not.toBeNull();
    expect(cancelRes.body.order.cancelReason).toBe('Changed my mind');
    expect(cancelRes.body.order.canCancel).toBe(false);
  });

  it('enforces budget strictly on standard orders (<= Rs 2,000)', async () => {
    const { token } = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 200,
    });

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 }); // Rs 343 + fee + tax > 200

    const previewRes = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.preview.withinBudget).toBe(false);
    expect(previewRes.body.preview.requiresHighValueConfirmation).toBe(false);

    const placeRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: previewRes.body.preview.confirmationId });
    expect(placeRes.status).toBe(422);
    expect(placeRes.body.error.code).toBe('BUDGET_EXCEEDED');
  });

  it('enforces backend-managed high-value (> Rs 2,000) acknowledgement, blocks LLM booleans, prevents replay and races', async () => {
    const { token } = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 400, // Simulates Intent #5 office order exceeding both budget and Rs 2,000
    });

    // D0001 = Rs 343; 8 x 343 = 2744 > 2000
    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 8 });

    const previewRes = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`);
    expect(previewRes.status).toBe(200);
    const preview = previewRes.body.preview;
    expect(preview.totalAmount).toBeGreaterThan(HIGH_VALUE_ORDER_THRESHOLD_INR);
    expect(preview.requiresHighValueConfirmation).toBe(true);
    expect(preview.withinBudget).toBe(false);
    expect(typeof preview.highValueChallengeToken).toBe('string');

    // Spoofed boolean highValueConfirmed: true MUST NOT bypass backend check
    const earlyRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: preview.confirmationId, highValueConfirmed: true });
    expect(earlyRes.status).toBe(409);
    expect(earlyRes.body.error.code).toBe('HIGH_VALUE_RECONFIRMATION_REQUIRED');

    // Wrong challenge token rejected
    const badToken = await request(app)
      .post(`/api/confirmations/${preview.confirmationId}/acknowledge-high-value`)
      .set('Authorization', `Bearer ${token}`)
      .send({ method: 'second_turn_challenge', challengeToken: 'wrong-token-value-123456' });
    expect(badToken.status).toBe(403);
    expect(badToken.body.error.code).toBe('INVALID_CHALLENGE_TOKEN');

    // Simultaneous acknowledgement race (challenge vs UI vs duplicate challenge): exact 1 wins
    const ackRace = await Promise.all([
      request(app)
        .post(`/api/confirmations/${preview.confirmationId}/acknowledge-high-value`)
        .set('Authorization', `Bearer ${token}`)
        .send({ method: 'second_turn_challenge', challengeToken: preview.highValueChallengeToken }),
      request(app)
        .post(`/api/confirmations/${preview.confirmationId}/acknowledge-high-value`)
        .set('Authorization', `Bearer ${token}`)
        .send({ method: 'user_ui' }),
      request(app)
        .post(`/api/confirmations/${preview.confirmationId}/acknowledge-high-value`)
        .set('Authorization', `Bearer ${token}`)
        .send({ method: 'second_turn_challenge', challengeToken: preview.highValueChallengeToken }),
    ]);
    expect(ackRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(ackRace.filter((r) => r.status === 409)).toHaveLength(2);

    // Replay after ack rejected
    const replayAck = await request(app)
      .post(`/api/confirmations/${preview.confirmationId}/acknowledge-high-value`)
      .set('Authorization', `Bearer ${token}`)
      .send({ method: 'second_turn_challenge', challengeToken: preview.highValueChallengeToken });
    expect(replayAck.status).toBe(409);
    expect(replayAck.body.error.code).toBe('ALREADY_ACKNOWLEDGED');

    // Placement now succeeds with highValueConfirmedAt persisted in PostgreSQL
    const placed = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: preview.confirmationId });
    expect(placed.status).toBe(201);
    expect(placed.body.order.highValueConfirmedAt).not.toBeNull();
  });

  it('blocks confirmation replay, expired confirmations, cart changes, address changes, and superseded previews', async () => {
    const { token } = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 2000,
    });

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });

    // 1. Superseded preview invalidates first confirmation
    const p1 = await request(app).post('/api/orders/preview').set('Authorization', `Bearer ${token}`);
    const p2 = await request(app).post('/api/orders/preview').set('Authorization', `Bearer ${token}`);
    const useSuperseded = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: p1.body.preview.confirmationId });
    expect(useSuperseded.status).toBe(409);
    expect(useSuperseded.body.error.code).toBe('CART_CHANGED');

    // 2. Expired confirmation rejected
    await prisma.orderConfirmation.update({
      where: { id: p2.body.preview.confirmationId },
      data: { expiresAt: new Date(Date.now() - 5000) },
    });
    const useExpired = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: p2.body.preview.confirmationId });
    expect(useExpired.status).toBe(409);
    expect(useExpired.body.error.code).toBe('CONFIRMATION_EXPIRED');

    // 3. Cart changed after preview invalidates confirmation
    const p3 = await request(app).post('/api/orders/preview').set('Authorization', `Bearer ${token}`);
    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    const useAfterCartChange = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: p3.body.preview.confirmationId });
    expect(useAfterCartChange.status).toBe(409);
    expect(useAfterCartChange.body.error.code).toBe('CART_CHANGED');

    // 4. Address changed after preview breaks snapshot hash
    const p4 = await request(app).post('/api/orders/preview').set('Authorization', `Bearer ${token}`);
    await request(app)
      .patch('/api/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ address: '999 New Street, Koramangala' });
    const useAfterAddressChange = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: p4.body.preview.confirmationId });
    expect(useAfterAddressChange.status).toBe(409);
    expect(useAfterAddressChange.body.error.code).toBe('CART_CHANGED');

    // 5. Confirmation replay rejected even after re-adding identical cart
    const p5 = await request(app).post('/api/orders/preview').set('Authorization', `Bearer ${token}`);
    const okOrder = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: p5.body.preview.confirmationId });
    expect(okOrder.status).toBe(201);

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 2 });
    const replayOrder = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: p5.body.preview.confirmationId });
    expect(replayOrder.status).toBe(409);
    expect(replayOrder.body.error.code).toBe('CONFIRMATION_ALREADY_USED');
  });

  it('prevents duplicate orders under concurrent place_order requests', async () => {
    const { token, userId } = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 2000,
    });

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });

    const preview = await request(app).post('/api/orders/preview').set('Authorization', `Bearer ${token}`);
    const confId = preview.body.preview.confirmationId as string;

    const results = await Promise.all([
      request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send({ confirmationId: confId }),
      request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send({ confirmationId: confId }),
      request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send({ confirmationId: confId }),
    ]);

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const dbOrders = await prisma.order.findMany({ where: { userId } });
    expect(dbOrders).toHaveLength(1);
  });

  it('rejects order placement if restaurant closes between preview and placement', async () => {
    const { token } = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 2000,
    });

    const dish = await prisma.dish.findFirstOrThrow({
      where: { restaurantId: 'R001', vegType: 'veg' },
    });
    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: dish.id, quantity: 1 });

    const preview = await request(app).post('/api/orders/preview').set('Authorization', `Bearer ${token}`);
    expect(preview.status).toBe(200);

    try {
      await prisma.restaurant.update({ where: { id: 'R001' }, data: { isOpen: false } });
      const placed = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({ confirmationId: preview.body.preview.confirmationId });
      expect(placed.status).toBe(409);
      expect(placed.body.error.code).toBe('RESTAURANT_CLOSED');
    } finally {
      await prisma.restaurant.update({ where: { id: 'R001' }, data: { isOpen: true } });
    }
  });

  it('isolates confirmations and orders strictly between users and enforces cancellation lifecycle & concurrency', async () => {
    const userA = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 2000,
    });
    const userB = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 2000,
    });

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ dishId: 'D0001', quantity: 1 });

    const prevA = await request(app).post('/api/orders/preview').set('Authorization', `Bearer ${userA.token}`);
    // User B cannot place order using User A's confirmationId
    const hijack = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ confirmationId: prevA.body.preview.confirmationId });
    expect(hijack.status).toBe(404);
    expect(hijack.body.error.code).toBe('CONFIRMATION_INVALID');

    const placedA = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({ confirmationId: prevA.body.preview.confirmationId });
    expect(placedA.status).toBe(201);
    const orderId = placedA.body.order.id as string;

    // User B cannot view or cancel User A's order
    expect(
      (await request(app).get(`/api/orders/${orderId}`).set('Authorization', `Bearer ${userB.token}`)).status,
    ).toBe(404);
    expect(
      (await request(app).post(`/api/orders/${orderId}/cancel`).set('Authorization', `Bearer ${userB.token}`)).status,
    ).toBe(404);
    expect(
      (await request(app).get('/api/orders').set('Authorization', `Bearer ${userB.token}`)).body.orders,
    ).toHaveLength(0);

    // Concurrent double-cancel: exactly one succeeds, one gets 409 ORDER_NOT_CANCELLABLE
    const cancelRace = await Promise.all([
      request(app).post(`/api/orders/${orderId}/cancel`).set('Authorization', `Bearer ${userA.token}`),
      request(app).post(`/api/orders/${orderId}/cancel`).set('Authorization', `Bearer ${userA.token}`),
    ]);
    expect(cancelRace.filter((r) => r.status === 200)).toHaveLength(1);
    expect(cancelRace.filter((r) => r.status === 409)).toHaveLength(1);

    // Cannot cancel once preparing
    const prevB = await request(app).post('/api/orders/preview').set('Authorization', `Bearer ${userB.token}`);
    const placedB = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ confirmationId: prevB.body.preview.confirmationId });
    expect(placedB.status).toBe(201);
    await prisma.order.update({ where: { id: placedB.body.order.id }, data: { status: 'preparing' } });
    const cancelPreparing = await request(app)
      .post(`/api/orders/${placedB.body.order.id}/cancel`)
      .set('Authorization', `Bearer ${userB.token}`);
    expect(cancelPreparing.status).toBe(409);
    expect(cancelPreparing.body.error.code).toBe('ORDER_NOT_CANCELLABLE');

    // Missing random UUID order returns 404
    expect(
      (await request(app).get(`/api/orders/${randomUUID()}`).set('Authorization', `Bearer ${userB.token}`)).status,
    ).toBe(404);
  });
});
