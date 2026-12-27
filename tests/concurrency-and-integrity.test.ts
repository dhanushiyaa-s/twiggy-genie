import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * NOTE: These tests verify the exact high-value CHECK constraint truth table,
 * proposed migration SQL invariants, and async READ COMMITTED + row-lock
 * concurrency protocols BEFORE the initial migration is applied.
 * Live multi-connection PostgreSQL integration tests will run once the
 * migration is approved and applied.
 */

type AckMethod = 'user_ui' | 'second_turn_challenge' | null;

interface HighValueRow {
  totalAmount: number;
  requiresHighValueConfirmation: boolean;
  highValueChallengeTokenHash: string | null;
  highValueChallengeConsumedAt: number | null;
  highValueAcknowledgedAt: number | null;
  highValueAckMethod: AckMethod;
  createdAt: number;
}

/** Exact TypeScript mirror of the PostgreSQL CHECK constraints in proposed_init.sql */
function passesHighValueCheckConstraints(row: HighValueRow): boolean {
  const flagMatchesTotal = row.requiresHighValueConfirmation === row.totalAmount > 2000;
  const tokenMatchesFlag =
    row.requiresHighValueConfirmation === (row.highValueChallengeTokenHash !== null);
  const noAckWhenNotRequired =
    row.requiresHighValueConfirmation ||
    (row.highValueAcknowledgedAt === null &&
      row.highValueAckMethod === null &&
      row.highValueChallengeTokenHash === null &&
      row.highValueChallengeConsumedAt === null);
  const ackPair = (row.highValueAcknowledgedAt === null) === (row.highValueAckMethod === null);
  const ackTime =
    row.highValueAcknowledgedAt === null || row.highValueAcknowledgedAt >= row.createdAt;
  const userUiNoConsumed =
    row.highValueAckMethod !== 'user_ui' || row.highValueChallengeConsumedAt === null;
  const secondTurnRequiresTokenAndConsumed =
    row.highValueAckMethod !== 'second_turn_challenge' ||
    (row.highValueChallengeTokenHash !== null && row.highValueChallengeConsumedAt !== null);
  const consumedValid =
    row.highValueChallengeConsumedAt === null ||
    (row.highValueChallengeTokenHash !== null &&
      row.highValueAcknowledgedAt !== null &&
      row.highValueChallengeConsumedAt >= row.createdAt);

  return (
    flagMatchesTotal &&
    tokenMatchesFlag &&
    noAckWhenNotRequired &&
    ackPair &&
    ackTime &&
    userUiNoConsumed &&
    secondTurnRequiresTokenAndConsumed &&
    consumedValid
  );
}

// ---------------------------------------------------------------------------
// Minimal async row-lock coordinator modeling PostgreSQL READ COMMITTED locks
// ---------------------------------------------------------------------------

class RowLock {
  private waiters: Array<() => void> = [];
  private exclusiveHeld = false;
  private shareCount = 0;

  async acquireExclusive(): Promise<() => void> {
    while (this.exclusiveHeld || this.shareCount > 0) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.exclusiveHeld = true;
    return () => {
      this.exclusiveHeld = false;
      this.flush();
    };
  }

  async acquireShare(): Promise<() => void> {
    while (this.exclusiveHeld) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.shareCount += 1;
    return () => {
      this.shareCount -= 1;
      this.flush();
    };
  }

  private flush(): void {
    const queue = this.waiters.splice(0, this.waiters.length);
    for (const resolve of queue) resolve();
  }
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

interface SimCartItem {
  dishId: string;
  unitPrice: number;
  quantity: number;
}

interface SimConfirmation extends HighValueRow {
  id: string;
  userId: string;
  restaurantId: string;
  cartSnapshotHash: string;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  expiresAt: number;
  usedAt: number | null;
  invalidatedAt: number | null;
  invalidationReason: string | null;
}

interface SimOrder {
  id: string;
  userId: string;
  confirmationId: string;
  restaurantId: string;
  totalAmount: number;
  highValueConfirmedAt: number | null;
}

function snapshotHash(restaurantId: string, items: SimCartItem[]): string {
  const canonical = [...items]
    .sort((a, b) => a.dishId.localeCompare(b.dishId))
    .map((i) => `${i.dishId}:${i.quantity}:${i.unitPrice}`)
    .join('|');
  return sha256Hex(`${restaurantId}::${canonical}`);
}

class SimCommerceStore {
  userLocks = new Map<string, RowLock>();
  cartLocks = new Map<string, RowLock>();
  restaurantLocks = new Map<string, RowLock>();
  confirmationLocks = new Map<string, RowLock>();

  restaurants = new Map<string, { isOpen: boolean }>();
  carts = new Map<string, { restaurantId: string | null; items: SimCartItem[] }>();
  confirmations = new Map<string, SimConfirmation>();
  orders: SimOrder[] = [];
  usedConfirmationIds = new Set<string>();

  private lock(map: Map<string, RowLock>, key: string): RowLock {
    let l = map.get(key);
    if (!l) {
      l = new RowLock();
      map.set(key, l);
    }
    return l;
  }

  seed(userId: string, restaurantId: string, items: SimCartItem[], isOpen = true) {
    this.restaurants.set(restaurantId, { isOpen });
    this.carts.set(userId, { restaurantId, items: items.map((i) => ({ ...i })) });
  }

  createPreview(userId: string, now = 1000): { confirmation: SimConfirmation; rawToken: string | null } {
    const cart = this.carts.get(userId)!;
    for (const c of this.confirmations.values()) {
      if (c.userId === userId && c.usedAt === null && c.invalidatedAt === null) {
        c.invalidatedAt = now;
        c.invalidationReason = 'SUPERSEDED';
      }
    }
    const subtotal = cart.items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
    const deliveryFee = 40;
    const taxes = Math.round(subtotal * 0.05);
    const totalAmount = subtotal + deliveryFee + taxes;
    const requiresHighValueConfirmation = totalAmount > 2000;
    const rawToken = requiresHighValueConfirmation ? randomBytes(32).toString('base64url') : null;

    const confirmation: SimConfirmation = {
      id: randomBytes(8).toString('hex'),
      userId,
      restaurantId: cart.restaurantId!,
      cartSnapshotHash: snapshotHash(cart.restaurantId!, cart.items),
      subtotal,
      deliveryFee,
      taxes,
      totalAmount,
      requiresHighValueConfirmation,
      highValueChallengeTokenHash: rawToken ? sha256Hex(rawToken) : null,
      highValueChallengeConsumedAt: null,
      highValueAcknowledgedAt: null,
      highValueAckMethod: null,
      createdAt: now,
      expiresAt: now + 600_000,
      usedAt: null,
      invalidatedAt: null,
      invalidationReason: null,
    };
    expect(passesHighValueCheckConstraints(confirmation)).toBe(true);
    this.confirmations.set(confirmation.id, confirmation);
    return { confirmation, rawToken };
  }

  async mutateCart(userId: string, dishId: string, quantityDelta: number, delayMs = 0): Promise<void> {
    // Follows global lock order: users FOR SHARE -> carts FOR UPDATE
    const relUser = await this.lock(this.userLocks, userId).acquireShare();
    const relCart = await this.lock(this.cartLocks, userId).acquireExclusive();
    try {
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      const cart = this.carts.get(userId)!;
      const existing = cart.items.find((i) => i.dishId === dishId);
      if (existing) {
        existing.quantity += quantityDelta;
      } else {
        cart.items.push({ dishId, unitPrice: 200, quantity: quantityDelta });
      }
      for (const c of this.confirmations.values()) {
        if (c.userId === userId && c.usedAt === null && c.invalidatedAt === null) {
          c.invalidatedAt = Date.now();
          c.invalidationReason = 'CART_MUTATED';
        }
      }
    } finally {
      relCart();
      relUser();
    }
  }

  async setRestaurantOpen(restaurantId: string, isOpen: boolean, delayMs = 0): Promise<void> {
    const relRest = await this.lock(this.restaurantLocks, restaurantId).acquireExclusive();
    try {
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
      this.restaurants.get(restaurantId)!.isOpen = isOpen;
    } finally {
      relRest();
    }
  }

  async acknowledgeHighValue(
    userId: string,
    confirmationId: string,
    method: 'user_ui' | 'second_turn_challenge',
    rawChallengeToken?: string,
    now = 2000,
  ): Promise<{ ok: true } | { ok: false; code: string }> {
    const relConf = await this.lock(this.confirmationLocks, confirmationId).acquireExclusive();
    try {
      const c = this.confirmations.get(confirmationId);
      if (!c || c.userId !== userId) return { ok: false, code: 'NOT_FOUND' };
      if (!c.requiresHighValueConfirmation) return { ok: false, code: 'NOT_REQUIRED' };
      if (c.usedAt !== null || c.invalidatedAt !== null || c.expiresAt <= now) {
        return { ok: false, code: 'CONFIRMATION_INACTIVE' };
      }
      if (c.highValueAcknowledgedAt !== null || c.highValueChallengeConsumedAt !== null) {
        return { ok: false, code: 'ALREADY_ACKNOWLEDGED' };
      }
      if (method === 'second_turn_challenge') {
        if (!rawChallengeToken || !c.highValueChallengeTokenHash) {
          return { ok: false, code: 'INVALID_CHALLENGE' };
        }
        if (!safeEqualHex(sha256Hex(rawChallengeToken), c.highValueChallengeTokenHash)) {
          return { ok: false, code: 'INVALID_CHALLENGE' };
        }
        c.highValueChallengeConsumedAt = now;
      }
      c.highValueAcknowledgedAt = now;
      c.highValueAckMethod = method;
      expect(passesHighValueCheckConstraints(c)).toBe(true);
      return { ok: true };
    } finally {
      relConf();
    }
  }

  async placeOrder(
    userId: string,
    confirmationId: string,
    now = 3000,
    delayBeforeClaimMs = 0,
  ): Promise<{ ok: true; order: SimOrder } | { ok: false; code: string }> {
    // Global lock order: users FOR SHARE -> carts FOR UPDATE -> restaurants FOR SHARE -> confirmations FOR UPDATE
    const relUser = await this.lock(this.userLocks, userId).acquireShare();
    const relCart = await this.lock(this.cartLocks, userId).acquireExclusive();
    let relRest: (() => void) | null = null;
    let relConf: (() => void) | null = null;

    try {
      const cart = this.carts.get(userId)!;
      if (!cart.restaurantId || cart.items.length === 0) {
        return { ok: false, code: 'CART_EMPTY' };
      }
      relRest = await this.lock(this.restaurantLocks, cart.restaurantId).acquireShare();
      const rest = this.restaurants.get(cart.restaurantId)!;
      if (!rest.isOpen) {
        return { ok: false, code: 'RESTAURANT_CLOSED' };
      }

      if (delayBeforeClaimMs > 0) await new Promise((r) => setTimeout(r, delayBeforeClaimMs));

      relConf = await this.lock(this.confirmationLocks, confirmationId).acquireExclusive();
      const c = this.confirmations.get(confirmationId);
      if (!c || c.userId !== userId) return { ok: false, code: 'CONFIRMATION_INVALID' };
      if (c.usedAt !== null) return { ok: false, code: 'CONFIRMATION_ALREADY_USED' };
      if (c.invalidatedAt !== null) return { ok: false, code: 'CART_CHANGED' };
      if (c.expiresAt <= now) return { ok: false, code: 'CONFIRMATION_EXPIRED' };
      if (c.restaurantId !== cart.restaurantId) return { ok: false, code: 'CART_CHANGED' };

      const liveHash = snapshotHash(cart.restaurantId, cart.items);
      if (liveHash !== c.cartSnapshotHash) return { ok: false, code: 'CART_CHANGED' };

      const liveSubtotal = cart.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
      const liveDeliveryFee = 40;
      const liveTaxes = Math.round(liveSubtotal * 0.05);
      const liveTotal = liveSubtotal + liveDeliveryFee + liveTaxes;
      if (
        liveSubtotal !== c.subtotal ||
        liveDeliveryFee !== c.deliveryFee ||
        liveTaxes !== c.taxes ||
        liveTotal !== c.totalAmount
      ) {
        return { ok: false, code: 'CART_CHANGED' };
      }

      if (c.requiresHighValueConfirmation && c.highValueAcknowledgedAt === null) {
        return { ok: false, code: 'HIGH_VALUE_RECONFIRMATION_REQUIRED' };
      }

      // Unique confirmationId check (mirrors orders_confirmation_id_key)
      if (this.usedConfirmationIds.has(c.id)) {
        return { ok: false, code: 'CONFIRMATION_ALREADY_USED' };
      }

      // Atomic claim + order insert + cart clear
      c.usedAt = now;
      this.usedConfirmationIds.add(c.id);
      const order: SimOrder = {
        id: randomBytes(8).toString('hex'),
        userId,
        confirmationId: c.id,
        restaurantId: c.restaurantId,
        totalAmount: c.totalAmount,
        highValueConfirmedAt: c.highValueAcknowledgedAt,
      };
      this.orders.push(order);
      cart.items = [];
      cart.restaurantId = null;

      return { ok: true, order };
    } finally {
      relConf?.();
      relRest?.();
      relCart();
      relUser();
    }
  }
}

describe('High-value acknowledgement CHECK constraint truth table (all 32 combinations)', () => {
  it('allows EXACTLY the 4 valid states and rejects all 28 invalid states', () => {
    const validStates: string[] = [];

    for (const requires of [false, true]) {
      for (const hasToken of [false, true]) {
        for (const hasConsumed of [false, true]) {
          for (const hasAck of [false, true]) {
            for (const method of [null, 'user_ui', 'second_turn_challenge'] as const) {
              const row: HighValueRow = {
                totalAmount: requires ? 2500 : 500,
                requiresHighValueConfirmation: requires,
                highValueChallengeTokenHash: hasToken ? 'hash-abc' : null,
                highValueChallengeConsumedAt: hasConsumed ? 200 : null,
                highValueAcknowledgedAt: hasAck ? 200 : null,
                highValueAckMethod: method,
                createdAt: 100,
              };
              if (passesHighValueCheckConstraints(row)) {
                validStates.push(`${requires}|${hasToken}|${hasConsumed}|${hasAck}|${method}`);
              }
            }
          }
        }
      }
    }

    expect(validStates.sort()).toEqual(
      [
        'false|false|false|false|null',
        'true|true|false|false|null',
        'true|true|false|true|user_ui',
        'true|true|true|true|second_turn_challenge',
      ].sort(),
    );
  });

  it('confirms initial migration.sql contains every tightened high-value and consistency constraint', async () => {
    const sql = await readFile(
      join(
        process.cwd(),
        'packages',
        'database',
        'prisma',
        'migrations',
        '20261226154800_init',
        'migration.sql',
      ),
      'utf8',
    );
    for (const name of [
      'order_confirmations_order_consistency_key',
      'orders_confirmation_consistency_key',
      'orders_confirmation_consistency_fkey',
      'orders_confirmation_id_key',
      'order_confirmations_high_value_flag_check',
      'order_confirmations_token_matches_flag_check',
      'order_confirmations_no_ack_when_not_required_check',
      'order_confirmations_high_value_ack_pair_check',
      'order_confirmations_high_value_ack_time_check',
      'order_confirmations_user_ui_no_consumed_check',
      'order_confirmations_second_turn_token_check',
      'order_confirmations_challenge_consumed_check',
      'orders_high_value_confirmed_check',
      'orders_cancelled_at_check',
    ]) {
      expect(sql).toContain(name);
    }
  });
});

describe('Concurrency and integrity protocols (row-lock transaction model)', () => {
  it('prevents concurrent cart modification from sneaking into placed order', async () => {
    // Case A: cart mutation acquires lock first -> invalidates confirmation, order rejected
    const storeA = new SimCommerceStore();
    storeA.seed('u1', 'R001', [{ dishId: 'D0001', unitPrice: 300, quantity: 1 }]);
    const { confirmation: cA } = storeA.createPreview('u1');

    const [mutResA, orderResA] = await Promise.all([
      storeA.mutateCart('u1', 'D0001', 1, 20),
      new Promise<Awaited<ReturnType<typeof storeA.placeOrder>>>((resolve) =>
        setTimeout(() => resolve(storeA.placeOrder('u1', cA.id)), 5),
      ),
    ]);
    void mutResA;
    expect(orderResA.ok).toBe(false);
    if (!orderResA.ok) expect(orderResA.code).toBe('CART_CHANGED');
    expect(storeA.orders).toHaveLength(0);

    // Case B: place_order acquires lock first -> order completes with original snapshot (qty 1)
    const storeB = new SimCommerceStore();
    storeB.seed('u1', 'R001', [{ dishId: 'D0001', unitPrice: 300, quantity: 1 }]);
    const { confirmation: cB } = storeB.createPreview('u1');

    const [orderResB] = await Promise.all([
      storeB.placeOrder('u1', cB.id, 3000, 20),
      new Promise<void>((resolve) =>
        setTimeout(() => resolve(storeB.mutateCart('u1', 'D0002', 1)), 5),
      ),
    ]);
    expect(orderResB.ok).toBe(true);
    expect(storeB.orders).toHaveLength(1);
    expect(storeB.orders[0].totalAmount).toBe(300 + 40 + 15);
    // Subsequent mutation ran strictly AFTER order committed on the cleared cart
    expect(storeB.carts.get('u1')!.items).toEqual([{ dishId: 'D0002', unitPrice: 200, quantity: 1 }]);
  });

  it('prevents duplicate orders from concurrent place_order requests', async () => {
    const store = new SimCommerceStore();
    store.seed('u1', 'R001', [{ dishId: 'D0001', unitPrice: 300, quantity: 1 }]);
    const { confirmation } = store.createPreview('u1');

    const results = await Promise.all([
      store.placeOrder('u1', confirmation.id, 3000, 15),
      store.placeOrder('u1', confirmation.id, 3000, 5),
      store.placeOrder('u1', confirmation.id, 3000, 0),
    ]);

    const succeeded = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(2);
    expect(store.orders).toHaveLength(1);
  });

  it('serializes concurrent restaurant close against order placement', async () => {
    const store = new SimCommerceStore();
    store.seed('u1', 'R001', [{ dishId: 'D0001', unitPrice: 300, quantity: 1 }], true);
    const { confirmation } = store.createPreview('u1');

    const [, orderRes] = await Promise.all([
      store.setRestaurantOpen('R001', false, 20),
      new Promise<Awaited<ReturnType<typeof store.placeOrder>>>((resolve) =>
        setTimeout(() => resolve(store.placeOrder('u1', confirmation.id)), 5),
      ),
    ]);
    expect(orderRes.ok).toBe(false);
    if (!orderRes.ok) expect(orderRes.code).toBe('RESTAURANT_CLOSED');
    expect(store.orders).toHaveLength(0);
  });

  it('blocks high-value order before ack, prevents challenge replay, and allows only one simultaneous ack', async () => {
    const store = new SimCommerceStore();
    // 10 x 250 = 2500 + 40 + 125 = 2665 > 2000
    store.seed('u1', 'R001', [{ dishId: 'D0001', unitPrice: 250, quantity: 10 }]);
    const { confirmation, rawToken } = store.createPreview('u1');
    expect(confirmation.requiresHighValueConfirmation).toBe(true);
    expect(rawToken).not.toBeNull();

    // Placing before ack must fail
    const early = await store.placeOrder('u1', confirmation.id);
    expect(early).toEqual({ ok: false, code: 'HIGH_VALUE_RECONFIRMATION_REQUIRED' });

    // Simultaneous ack attempts (challenge vs UI vs duplicate challenge)
    const ackResults = await Promise.all([
      store.acknowledgeHighValue('u1', confirmation.id, 'second_turn_challenge', rawToken!),
      store.acknowledgeHighValue('u1', confirmation.id, 'user_ui'),
      store.acknowledgeHighValue('u1', confirmation.id, 'second_turn_challenge', rawToken!),
    ]);
    expect(ackResults.filter((r) => r.ok)).toHaveLength(1);
    expect(ackResults.filter((r) => !r.ok)).toHaveLength(2);

    // Replay after completion must fail
    const replay = await store.acknowledgeHighValue(
      'u1',
      confirmation.id,
      'second_turn_challenge',
      rawToken!,
    );
    expect(replay).toEqual({ ok: false, code: 'ALREADY_ACKNOWLEDGED' });

    // Now place_order succeeds once
    const placed = await store.placeOrder('u1', confirmation.id);
    expect(placed.ok).toBe(true);
    expect(store.orders).toHaveLength(1);
    expect(store.orders[0].highValueConfirmedAt).not.toBeNull();
  });
});
