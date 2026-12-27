import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../apps/commerce-api/src/app.js';
import type { CommerceApiConfig } from '../apps/commerce-api/src/config.js';
import { InMemoryTokenRevocationStore } from '../apps/commerce-api/src/security/tokens.js';
import { disconnectDatabase, prisma } from '../packages/database/src/index.js';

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
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  await disconnectDatabase();
});

describe('Phase 6B: Cart Management, Single-Restaurant Guard & Concurrency (live PostgreSQL)', () => {
  it('requires authentication on all cart endpoints', async () => {
    expect((await request(app).get('/api/cart')).status).toBe(401);
    expect((await request(app).post('/api/cart/items').send({ dishId: 'D0001', quantity: 1 })).status).toBe(401);
    expect((await request(app).delete('/api/cart')).status).toBe(401);
  });

  it('adds items using authoritative DB prices, ignores client price/restaurantId, and increments repeated adds', async () => {
    const { token } = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });

    const d1 = await prisma.dish.findUniqueOrThrow({ where: { id: 'D0001' } });
    expect(d1.vegType).toBe('veg');
    expect(d1.restaurantId).toBe('R001');

    // Attempt to tamper with price and restaurantId in request body
    const add1 = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 2, price: 1, restaurantId: 'R002' });
    expect(add1.status).toBe(200);
    expect(add1.body.cart.restaurantId).toBe('R001');
    expect(add1.body.cart.items).toHaveLength(1);
    expect(add1.body.cart.items[0].unitPrice).toBe(d1.price);
    expect(add1.body.cart.items[0].quantity).toBe(2);
    expect(add1.body.cart.items[0].lineTotal).toBe(d1.price * 2);
    expect(add1.body.cart.subtotal).toBe(d1.price * 2);

    // Repeated addition increments quantity
    const add2 = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    expect(add2.status).toBe(200);
    expect(add2.body.cart.items).toHaveLength(1);
    expect(add2.body.cart.items[0].quantity).toBe(3);
    expect(add2.body.cart.subtotal).toBe(d1.price * 3);
    expect(add2.body.cart.itemCount).toBe(3);
  });

  it('rejects zero, negative, float, and excessive quantities', async () => {
    const { token } = await createEvalSession({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });

    for (const qty of [0, -2, 1.5, 51]) {
      const res = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${token}`)
        .send({ dishId: 'D0001', quantity: qty });
      expect(res.status).toBe(400);
    }
  });

  it('enforces single restaurant per cart and never silently replaces existing items', async () => {
    const { token } = await createEvalSession({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });

    const otherRestDish = await prisma.dish.findFirstOrThrow({
      where: {
        restaurantId: { not: 'R001' },
        restaurant: { isOpen: true },
      },
    });

    const first = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    expect(first.status).toBe(200);

    const conflict = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: otherRestDish.id, quantity: 1 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('CART_RESTAURANT_CONFLICT');
    expect(conflict.body.error.requiredAction).toBe('CLEAR_CART_FIRST');
    expect(conflict.body.error.currentRestaurantId).toBe('R001');
    expect(conflict.body.error.requestedRestaurantId).toBe(otherRestDish.restaurantId);

    // Existing cart remains completely untouched
    const view = await request(app).get('/api/cart').set('Authorization', `Bearer ${token}`);
    expect(view.status).toBe(200);
    expect(view.body.cart.restaurantId).toBe('R001');
    expect(view.body.cart.items).toHaveLength(1);
    expect(view.body.cart.items[0].dishId).toBe('D0001');
  });

  it('isolates carts strictly between users and blocks cross-user item updates/deletes', async () => {
    const userA = await createEvalSession({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const userB = await createEvalSession({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });

    const addedA = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({ dishId: 'D0001', quantity: 2 });
    expect(addedA.status).toBe(200);
    const itemIdA = addedA.body.cart.items[0].id as string;

    // User B sees empty cart
    const viewB = await request(app).get('/api/cart').set('Authorization', `Bearer ${userB.token}`);
    expect(viewB.status).toBe(200);
    expect(viewB.body.cart.items).toHaveLength(0);

    // User B cannot update or delete User A's cart item
    const patchB = await request(app)
      .patch(`/api/cart/items/${itemIdA}`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ quantity: 5 });
    expect(patchB.status).toBe(404);

    const delB = await request(app)
      .delete(`/api/cart/items/${itemIdA}`)
      .set('Authorization', `Bearer ${userB.token}`);
    expect(delB.status).toBe(404);

    // User A's item is unchanged
    const viewA = await request(app).get('/api/cart').set('Authorization', `Bearer ${userA.token}`);
    expect(viewA.body.cart.items[0].quantity).toBe(2);
  });

  it('updates quantities, resets restaurantId on final item removal, and clears cart cleanly', async () => {
    const { token } = await createEvalSession({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });

    const add1 = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    const item1Id = add1.body.cart.items[0].id as string;

    const patched = await request(app)
      .patch(`/api/cart/items/${item1Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ quantity: 3 });
    expect(patched.status).toBe(200);
    expect(patched.body.cart.items[0].quantity).toBe(3);

    // Invalid quantity on PATCH
    const badPatch = await request(app)
      .patch(`/api/cart/items/${item1Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ quantity: 0 });
    expect(badPatch.status).toBe(400);

    // Deleting final item resets restaurantId to null
    const deleted = await request(app)
      .delete(`/api/cart/items/${item1Id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.cart.restaurantId).toBeNull();
    expect(deleted.body.cart.items).toHaveLength(0);
    expect(deleted.body.cart.subtotal).toBe(0);

    // Now user can add from a different open restaurant
    const otherDish = await prisma.dish.findFirstOrThrow({
      where: { restaurantId: 'R002', restaurant: { isOpen: true } },
    });
    const addOther = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: otherDish.id, quantity: 1 });
    expect(addOther.status).toBe(200);
    expect(addOther.body.cart.restaurantId).toBe('R002');

    // Clear cart resets everything
    const cleared = await request(app).delete('/api/cart').set('Authorization', `Bearer ${token}`);
    expect(cleared.status).toBe(200);
    expect(cleared.body.cart.restaurantId).toBeNull();
    expect(cleared.body.cart.items).toHaveLength(0);
  });

  it('rejects closed restaurants, dietary violations, and allergen violations', async () => {
    // 1. Closed restaurant R013
    const closedDish = await prisma.dish.findFirstOrThrow({
      where: { restaurantId: 'R013' },
    });
    const nonveg = await createEvalSession({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const closedRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${nonveg.token}`)
      .send({ dishId: closedDish.id, quantity: 1 });
    expect(closedRes.status).toBe(409);
    expect(closedRes.body.error.code).toBe('RESTAURANT_CLOSED');

    // 2. Diet violation (veg user adding nonveg dish)
    const nonvegDish = await prisma.dish.findFirstOrThrow({
      where: { vegType: 'nonveg', restaurant: { isOpen: true } },
    });
    const veg = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const dietRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${veg.token}`)
      .send({ dishId: nonvegDish.id, quantity: 1 });
    expect(dietRes.status).toBe(422);
    expect(dietRes.body.error.code).toBe('DIET_VIOLATION');

    // 3. Jain violation (jain user adding non-jain veg dish D0001)
    const jain = await createEvalSession({
      diet: 'jain',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const jainRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${jain.token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    expect(jainRes.status).toBe(422);
    expect(jainRes.body.error.code).toBe('DIET_VIOLATION');

    // 4. Allergen violation (peanut-allergic user adding peanut dish)
    const peanutDish = await prisma.dish.findFirstOrThrow({
      where: { allergens: { has: 'peanut' }, restaurant: { isOpen: true } },
    });
    const peanutUser = await createEvalSession({
      diet: 'nonveg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
      budget: 1000,
    });
    const allergenRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${peanutUser.token}`)
      .send({ dishId: peanutDish.id, quantity: 1 });
    expect(allergenRes.status).toBe(422);
    expect(allergenRes.body.error.code).toBe('ALLERGEN_VIOLATION');
    expect(allergenRes.body.error.details.conflictingAllergens).toEqual(['peanut']);
  });

  it('handles concurrent same-dish additions and cross-restaurant race conditions safely', async () => {
    // A. Concurrent same-dish increments: 5 parallel adds of qty=2 must yield exactly qty=10
    const userA = await createEvalSession({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 5000,
    });
    const sameDishResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/cart/items')
          .set('Authorization', `Bearer ${userA.token}`)
          .send({ dishId: 'D0001', quantity: 2 }),
      ),
    );
    expect(sameDishResults.every((r) => r.status === 200)).toBe(true);
    const finalA = await request(app).get('/api/cart').set('Authorization', `Bearer ${userA.token}`);
    expect(finalA.body.cart.items).toHaveLength(1);
    expect(finalA.body.cart.items[0].quantity).toBe(10);

    // B. Concurrent cross-restaurant race into empty cart: exactly one wins, other gets CART_RESTAURANT_CONFLICT
    const userB = await createEvalSession({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 5000,
    });
    const otherDish = await prisma.dish.findFirstOrThrow({
      where: { restaurantId: 'R002', restaurant: { isOpen: true } },
    });
    const raceResults = await Promise.all([
      request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${userB.token}`)
        .send({ dishId: 'D0001', quantity: 1 }),
      request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${userB.token}`)
        .send({ dishId: otherDish.id, quantity: 1 }),
    ]);
    const okCount = raceResults.filter((r) => r.status === 200).length;
    const conflictRes = raceResults.find((r) => r.status === 409);
    expect(okCount).toBe(1);
    expect(conflictRes).toBeDefined();
    expect(conflictRes!.body.error.code).toBe('CART_RESTAURANT_CONFLICT');
    expect(conflictRes!.body.error.requiredAction).toBe('CLEAR_CART_FIRST');
  });

  it('invalidates unused order confirmations whenever the cart mutates (not on rejected mutations)', async () => {
    const { token, userId } = await createEvalSession({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });

    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });

    // Seed a synthetic unused confirmation directly in DB to verify invalidation hook
    // (preview_order endpoint is Phase 6C, not implemented yet)
    const conf = await prisma.orderConfirmation.create({
      data: {
        userId,
        restaurantId: 'R001',
        cartSnapshotHash: 'test-hash-phase-6b',
        snapshotJson: { items: [] },
        subtotal: 343,
        deliveryFee: 40,
        taxes: 17,
        totalAmount: 400,
        budgetLimit: 1000,
        withinBudget: true,
        requiresHighValueConfirmation: false,
        deliveryAddress: 'Bengaluru (Default City Centre)',
        deliveryCity: 'Bengaluru',
        etaMinutes: 25,
        expiresAt: new Date(Date.now() + 600_000),
      },
    });

    // Rejected cross-restaurant add must NOT invalidate the active confirmation
    const otherDish = await prisma.dish.findFirstOrThrow({
      where: { restaurantId: 'R002', restaurant: { isOpen: true } },
    });
    const rejected = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: otherDish.id, quantity: 1 });
    expect(rejected.status).toBe(409);

    const stillValid = await prisma.orderConfirmation.findUnique({ where: { id: conf.id } });
    expect(stillValid?.invalidatedAt).toBeNull();

    // Real mutation MUST invalidate the confirmation with CART_MUTATED
    const mutated = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    expect(mutated.status).toBe(200);

    const invalidated = await prisma.orderConfirmation.findUnique({ where: { id: conf.id } });
    expect(invalidated?.invalidatedAt).not.toBeNull();
    expect(invalidated?.invalidationReason).toBe('CART_MUTATED');
  });
});
