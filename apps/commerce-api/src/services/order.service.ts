import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Prisma, PrismaClient } from '@twiggy/database';
import {
  CART_ERROR_CODES,
  type CanonicalAllergen,
  type EtaBreakdown,
  type OrderStatus,
  type VegType,
} from '@twiggy/shared-types';
import {
  ALLERGEN_CROSS_CONTACT_NOTICE,
  HIGH_VALUE_ORDER_THRESHOLD_INR,
  calculateDeliveryEta,
  getDefaultCoordinatesForCity,
} from '@twiggy/validation';
import { AppError } from '../errors.js';
import {
  INTERACTIVE_TX_OPTIONS,
  assertDishSafety,
  lockDishForShare,
  lockOrCreateUserCart,
  lockRestaurantForShare,
  lockUserProfile,
} from './cart.service.js';

export const DELIVERY_FEE_INR = 40;
export const TAX_RATE = 0.05;

const CANCELLABLE_STATUSES: ReadonlySet<string> = new Set(['placed', 'accepted']);

type TxClient = Prisma.TransactionClient;

export interface PricingBreakdown {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
}

export interface SnapshotItem {
  dishId: string;
  dishName: string;
  restaurantId: string;
  restaurantName: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: CanonicalAllergen[];
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  prepMinutes: number;
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export function computePricing(items: ReadonlyArray<{ unitPrice: number; quantity: number }>): PricingBreakdown {
  const subtotal = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const deliveryFee = DELIVERY_FEE_INR;
  const taxes = Math.round(subtotal * TAX_RATE);
  return {
    subtotal,
    deliveryFee,
    taxes,
    totalAmount: subtotal + deliveryFee + taxes,
  };
}

export function computeCartSnapshotHash(input: {
  restaurantId: string;
  deliveryAddress: string;
  deliveryCity: string;
  items: ReadonlyArray<{ dishId: string; quantity: number; unitPrice: number }>;
  pricing: PricingBreakdown;
}): string {
  const canonical = {
    restaurantId: input.restaurantId,
    deliveryAddress: input.deliveryAddress,
    deliveryCity: input.deliveryCity,
    items: [...input.items]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((i) => ({ dishId: i.dishId, quantity: i.quantity, unitPrice: i.unitPrice })),
    subtotal: input.pricing.subtotal,
    deliveryFee: input.pricing.deliveryFee,
    taxes: input.pricing.taxes,
    totalAmount: input.pricing.totalAmount,
  };
  return sha256Hex(JSON.stringify(canonical));
}

function resolveDeliveryContext(user: {
  address: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
}): {
  deliveryAddress: string;
  deliveryCity: string;
  location: { lat: number; lng: number };
  usesCityCentreFallback: boolean;
} {
  const hasCoords = user.lat !== null && user.lng !== null;
  return {
    deliveryAddress: user.address ?? `${user.city} (Default City Centre)`,
    deliveryCity: user.city,
    location: hasCoords
      ? { lat: user.lat!, lng: user.lng! }
      : getDefaultCoordinatesForCity(user.city),
    usesCityCentreFallback: !hasCoords,
  };
}

async function loadLockedCartSnapshot(
  tx: TxClient,
  userId: string,
): Promise<{
  cartId: string;
  user: Awaited<ReturnType<typeof lockUserProfile>>;
  restaurant: Awaited<ReturnType<typeof lockRestaurantForShare>>;
  items: SnapshotItem[];
  pricing: PricingBreakdown;
  eta: EtaBreakdown;
  deliveryAddress: string;
  deliveryCity: string;
  usesCityCentreFallback: boolean;
  cartSnapshotHash: string;
}> {
  // 1. Lock user (FOR SHARE)
  const user = await lockUserProfile(tx, userId);
  // 2. Lock cart (FOR UPDATE)
  const cart = await lockOrCreateUserCart(tx, userId);

  const rawItems = await tx.cartItem.findMany({
    where: { cartId: cart.id },
    orderBy: [{ dishId: 'asc' }],
    select: { id: true, dishId: true, restaurantId: true, quantity: true },
  });

  if (!cart.restaurantId || rawItems.length === 0) {
    throw new AppError(400, CART_ERROR_CODES.CART_EMPTY, 'Your cart is empty.');
  }

  // 3. Lock restaurant (FOR SHARE) and verify it is open
  const restaurant = await lockRestaurantForShare(tx, cart.restaurantId);
  if (!restaurant.isOpen) {
    throw new AppError(
      409,
      CART_ERROR_CODES.RESTAURANT_CLOSED,
      `Restaurant '${restaurant.name}' (${restaurant.id}) is currently closed and not accepting orders.`,
    );
  }

  // 4. Lock every dish in deterministic ID order (FOR SHARE) and re-check diet/allergens
  const items: SnapshotItem[] = [];
  for (const item of rawItems) {
    const dish = await lockDishForShare(tx, item.dishId);
    if (dish.restaurantId !== restaurant.id) {
      throw new AppError(
        409,
        CART_ERROR_CODES.CART_CHANGED,
        'Cart contains an item that does not belong to the active restaurant.',
      );
    }
    assertDishSafety(user, dish);

    items.push({
      dishId: dish.id,
      dishName: dish.name,
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      allergens: dish.allergens as CanonicalAllergen[],
      unitPrice: dish.price,
      quantity: item.quantity,
      lineTotal: dish.price * item.quantity,
      prepMinutes: dish.prepMinutes,
    });
  }

  const pricing = computePricing(items);
  const delivery = resolveDeliveryContext(user);
  const maxPrepMinutes = Math.max(...items.map((i) => i.prepMinutes));
  const eta = calculateDeliveryEta(
    maxPrepMinutes,
    { lat: restaurant.lat, lng: restaurant.lng },
    delivery.location,
  );
  const cartSnapshotHash = computeCartSnapshotHash({
    restaurantId: restaurant.id,
    deliveryAddress: delivery.deliveryAddress,
    deliveryCity: delivery.deliveryCity,
    items,
    pricing,
  });

  return {
    cartId: cart.id,
    user,
    restaurant,
    items,
    pricing,
    eta,
    deliveryAddress: delivery.deliveryAddress,
    deliveryCity: delivery.deliveryCity,
    usesCityCentreFallback: delivery.usesCityCentreFallback,
    cartSnapshotHash,
  };
}

function serializeOrder(order: {
  id: string;
  userId: string;
  confirmationId: string;
  restaurantId: string;
  restaurant: { name: string };
  status: string;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  highValueConfirmedAt: Date | null;
  deliveryAddress: string;
  deliveryCity: string;
  etaMinutes: number;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  items: Array<{
    id: string;
    dishId: string;
    restaurantId: string;
    dishName: string;
    vegType: string;
    jainFriendly: boolean;
    allergens: string[];
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
}) {
  return {
    id: order.id,
    userId: order.userId,
    confirmationId: order.confirmationId,
    restaurantId: order.restaurantId,
    restaurantName: order.restaurant.name,
    status: order.status as OrderStatus,
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    taxes: order.taxes,
    totalAmount: order.totalAmount,
    highValueConfirmedAt: order.highValueConfirmedAt?.toISOString() ?? null,
    deliveryAddress: order.deliveryAddress,
    deliveryCity: order.deliveryCity,
    etaMinutes: order.etaMinutes,
    canCancel: CANCELLABLE_STATUSES.has(order.status),
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    cancelReason: order.cancelReason,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    items: order.items.map((item) => ({
      id: item.id,
      dishId: item.dishId,
      dishName: item.dishName,
      restaurantId: item.restaurantId,
      vegType: item.vegType as VegType,
      jainFriendly: item.jainFriendly,
      allergens: item.allergens as CanonicalAllergen[],
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      lineTotal: item.lineTotal,
    })),
    allergenNotice: ALLERGEN_CROSS_CONTACT_NOTICE,
  };
}

export async function previewOrder(
  prisma: PrismaClient,
  userId: string,
  confirmationTtlMinutes: number,
) {
  return prisma.$transaction(async (tx) => {
    const snap = await loadLockedCartSnapshot(tx, userId);

    // Supersede any previously active unused confirmations for this user
    await tx.$executeRaw`
      UPDATE "order_confirmations"
      SET "invalidated_at" = NOW(),
          "invalidation_reason" = 'SUPERSEDED'
      WHERE "user_id" = ${userId}
        AND "used_at" IS NULL
        AND "invalidated_at" IS NULL
    `;

    const budgetLimit = snap.user.defaultBudget;
    const withinBudget = budgetLimit === null || snap.pricing.totalAmount <= budgetLimit;
    const budgetExceededBy =
      budgetLimit !== null && snap.pricing.totalAmount > budgetLimit
        ? snap.pricing.totalAmount - budgetLimit
        : 0;

    const requiresHighValueConfirmation =
      snap.pricing.totalAmount > HIGH_VALUE_ORDER_THRESHOLD_INR;
    const rawChallengeToken = requiresHighValueConfirmation
      ? randomBytes(32).toString('base64url')
      : null;
    const challengeTokenHash = rawChallengeToken ? sha256Hex(rawChallengeToken) : null;

    const expiresAt = new Date(Date.now() + confirmationTtlMinutes * 60_000);

    const confirmation = await tx.orderConfirmation.create({
      data: {
        userId,
        restaurantId: snap.restaurant.id,
        cartSnapshotHash: snap.cartSnapshotHash,
        snapshotJson: {
          items: snap.items,
          eta: snap.eta,
          allergenNotice: ALLERGEN_CROSS_CONTACT_NOTICE,
        } as unknown as Prisma.InputJsonValue,
        subtotal: snap.pricing.subtotal,
        deliveryFee: snap.pricing.deliveryFee,
        taxes: snap.pricing.taxes,
        totalAmount: snap.pricing.totalAmount,
        budgetLimit,
        withinBudget,
        requiresHighValueConfirmation,
        highValueChallengeTokenHash: challengeTokenHash,
        deliveryAddress: snap.deliveryAddress,
        deliveryCity: snap.deliveryCity,
        etaMinutes: snap.eta.totalEtaMinutes,
        expiresAt,
      },
    });

    return {
      confirmationId: confirmation.id,
      userId,
      restaurantId: snap.restaurant.id,
      restaurantName: snap.restaurant.name,
      items: snap.items,
      subtotal: snap.pricing.subtotal,
      deliveryFee: snap.pricing.deliveryFee,
      taxes: snap.pricing.taxes,
      totalAmount: snap.pricing.totalAmount,
      budgetLimit,
      withinBudget,
      budgetExceededBy,
      requiresHighValueConfirmation,
      highValueThreshold: HIGH_VALUE_ORDER_THRESHOLD_INR,
      ...(rawChallengeToken ? { highValueChallengeToken: rawChallengeToken } : {}),
      eta: snap.eta,
      etaUsesCityCentreFallback: snap.usesCityCentreFallback,
      deliveryAddress: snap.deliveryAddress,
      deliveryCity: snap.deliveryCity,
      expiresAt: expiresAt.toISOString(),
      allergenNotice: ALLERGEN_CROSS_CONTACT_NOTICE,
    };
  }, INTERACTIVE_TX_OPTIONS);
}

export async function acknowledgeHighValueConfirmation(
  prisma: PrismaClient,
  userId: string,
  confirmationId: string,
  input: { method: 'user_ui' } | { method: 'second_turn_challenge'; challengeToken: string },
) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.orderConfirmation.findUnique({
      where: { id: confirmationId },
      select: {
        id: true,
        userId: true,
        requiresHighValueConfirmation: true,
        highValueChallengeTokenHash: true,
        highValueChallengeConsumedAt: true,
        highValueAcknowledgedAt: true,
        expiresAt: true,
        usedAt: true,
        invalidatedAt: true,
      },
    });

    if (!existing || existing.userId !== userId) {
      throw new AppError(404, CART_ERROR_CODES.NOT_FOUND, 'Order confirmation not found.');
    }
    if (!existing.requiresHighValueConfirmation) {
      throw new AppError(
        400,
        'HIGH_VALUE_ACK_NOT_REQUIRED',
        'This order does not exceed ₹2,000 and does not require high-value acknowledgement.',
      );
    }
    if (existing.usedAt !== null) {
      throw new AppError(
        409,
        CART_ERROR_CODES.CONFIRMATION_ALREADY_USED,
        'This confirmation has already been used.',
      );
    }
    if (existing.invalidatedAt !== null) {
      throw new AppError(
        409,
        CART_ERROR_CODES.CART_CHANGED,
        'This confirmation has been invalidated. Request a fresh order preview.',
      );
    }
    if (existing.expiresAt.getTime() <= Date.now()) {
      throw new AppError(
        409,
        CART_ERROR_CODES.CONFIRMATION_EXPIRED,
        'This confirmation has expired. Request a fresh order preview.',
      );
    }
    if (existing.highValueAcknowledgedAt !== null || existing.highValueChallengeConsumedAt !== null) {
      throw new AppError(
        409,
        'ALREADY_ACKNOWLEDGED',
        'This high-value confirmation has already been acknowledged.',
      );
    }

    if (input.method === 'second_turn_challenge') {
      const providedHash = sha256Hex(input.challengeToken);
      if (
        !existing.highValueChallengeTokenHash ||
        !safeEqualHex(providedHash, existing.highValueChallengeTokenHash)
      ) {
        throw new AppError(403, 'INVALID_CHALLENGE_TOKEN', 'Invalid high-value challenge token.');
      }

      const updatedRows = await tx.$executeRaw`
        UPDATE "order_confirmations"
        SET "high_value_acknowledged_at" = NOW(),
            "high_value_ack_method" = 'second_turn_challenge'::"HighValueAckMethod",
            "high_value_challenge_consumed_at" = NOW()
        WHERE "id" = ${confirmationId}
          AND "user_id" = ${userId}
          AND "requires_high_value_confirmation" = true
          AND "high_value_challenge_token_hash" = ${providedHash}
          AND "high_value_challenge_consumed_at" IS NULL
          AND "high_value_acknowledged_at" IS NULL
          AND "used_at" IS NULL
          AND "invalidated_at" IS NULL
          AND "expires_at" > NOW()
      `;
      if (updatedRows !== 1) {
        throw new AppError(
          409,
          'ALREADY_ACKNOWLEDGED',
          'High-value acknowledgement could not be applied (already acknowledged, expired, or invalidated).',
        );
      }
    } else {
      const updatedRows = await tx.$executeRaw`
        UPDATE "order_confirmations"
        SET "high_value_acknowledged_at" = NOW(),
            "high_value_ack_method" = 'user_ui'::"HighValueAckMethod"
        WHERE "id" = ${confirmationId}
          AND "user_id" = ${userId}
          AND "requires_high_value_confirmation" = true
          AND "high_value_acknowledged_at" IS NULL
          AND "used_at" IS NULL
          AND "invalidated_at" IS NULL
          AND "expires_at" > NOW()
      `;
      if (updatedRows !== 1) {
        throw new AppError(
          409,
          'ALREADY_ACKNOWLEDGED',
          'High-value acknowledgement could not be applied (already acknowledged, expired, or invalidated).',
        );
      }
    }

    const updated = await tx.orderConfirmation.findUniqueOrThrow({
      where: { id: confirmationId },
      select: {
        id: true,
        totalAmount: true,
        highValueAcknowledgedAt: true,
        highValueAckMethod: true,
        expiresAt: true,
      },
    });

    return {
      confirmationId: updated.id,
      totalAmount: updated.totalAmount,
      highValueAcknowledgedAt: updated.highValueAcknowledgedAt!.toISOString(),
      highValueAckMethod: updated.highValueAckMethod,
      expiresAt: updated.expiresAt.toISOString(),
    };
  }, INTERACTIVE_TX_OPTIONS);
}

export async function placeOrder(
  prisma: PrismaClient,
  userId: string,
  confirmationId: string,
) {
  return prisma.$transaction(async (tx) => {
    // Steps 1–4: Lock user, cart, restaurant, and dishes; verify open, diet, allergens, snapshot
    const snap = await loadLockedCartSnapshot(tx, userId);

    // Step 5: Atomic conditional claim on order_confirmations
    const claimedCount = await tx.$executeRaw`
      UPDATE "order_confirmations"
      SET "used_at" = NOW()
      WHERE "id" = ${confirmationId}
        AND "user_id" = ${userId}
        AND "restaurant_id" = ${snap.restaurant.id}
        AND "cart_snapshot_hash" = ${snap.cartSnapshotHash}
        AND "subtotal" = ${snap.pricing.subtotal}
        AND "delivery_fee" = ${snap.pricing.deliveryFee}
        AND "taxes" = ${snap.pricing.taxes}
        AND "total_amount" = ${snap.pricing.totalAmount}
        AND "used_at" IS NULL
        AND "invalidated_at" IS NULL
        AND "expires_at" > NOW()
        AND (
          "requires_high_value_confirmation" = false
          OR "high_value_acknowledged_at" IS NOT NULL
        )
    `;

    if (claimedCount !== 1) {
      // Classify the exact failure reason before rolling back
      const conf = await tx.orderConfirmation.findUnique({
        where: { id: confirmationId },
        select: {
          userId: true,
          restaurantId: true,
          cartSnapshotHash: true,
          subtotal: true,
          deliveryFee: true,
          taxes: true,
          totalAmount: true,
          usedAt: true,
          invalidatedAt: true,
          expiresAt: true,
          requiresHighValueConfirmation: true,
          highValueAcknowledgedAt: true,
        },
      });

      if (!conf || conf.userId !== userId) {
        throw new AppError(
          404,
          CART_ERROR_CODES.CONFIRMATION_INVALID,
          'Order confirmation ID is invalid or does not belong to you.',
        );
      }
      if (conf.usedAt !== null) {
        throw new AppError(
          409,
          CART_ERROR_CODES.CONFIRMATION_ALREADY_USED,
          'This confirmation ID has already been used.',
        );
      }
      if (conf.invalidatedAt !== null) {
        throw new AppError(
          409,
          CART_ERROR_CODES.CART_CHANGED,
          'This confirmation ID was invalidated because your cart changed or a newer preview was created.',
        );
      }
      if (conf.expiresAt.getTime() <= Date.now()) {
        throw new AppError(
          409,
          CART_ERROR_CODES.CONFIRMATION_EXPIRED,
          'This confirmation ID has expired. Request a fresh order preview.',
        );
      }
      if (
        conf.restaurantId !== snap.restaurant.id ||
        conf.cartSnapshotHash !== snap.cartSnapshotHash ||
        conf.subtotal !== snap.pricing.subtotal ||
        conf.deliveryFee !== snap.pricing.deliveryFee ||
        conf.taxes !== snap.pricing.taxes ||
        conf.totalAmount !== snap.pricing.totalAmount
      ) {
        throw new AppError(
          409,
          CART_ERROR_CODES.CART_CHANGED,
          'Your cart, prices, or delivery address changed since the preview was generated. Request a fresh order preview.',
        );
      }
      if (conf.requiresHighValueConfirmation && conf.highValueAcknowledgedAt === null) {
        throw new AppError(
          409,
          CART_ERROR_CODES.HIGH_VALUE_RECONFIRMATION_REQUIRED,
          `This order total (₹${conf.totalAmount}) exceeds ₹${HIGH_VALUE_ORDER_THRESHOLD_INR} and requires explicit user confirmation before placing.`,
          { confirmationId, totalAmount: conf.totalAmount, threshold: HIGH_VALUE_ORDER_THRESHOLD_INR },
        );
      }

      throw new AppError(
        409,
        CART_ERROR_CODES.CONFIRMATION_INVALID,
        'Order confirmation could not be claimed.',
      );
    }

    const claimed = await tx.orderConfirmation.findUniqueOrThrow({
      where: { id: confirmationId },
      select: {
        id: true,
        subtotal: true,
        deliveryFee: true,
        taxes: true,
        totalAmount: true,
        requiresHighValueConfirmation: true,
        highValueAcknowledgedAt: true,
        deliveryAddress: true,
        deliveryCity: true,
        etaMinutes: true,
      },
    });

    // Enforce user budget strictly for normal orders; high-value orders (> ₹2,000)
    // require explicit backend user acknowledgement to proceed past defaultBudget.
    if (
      snap.user.defaultBudget !== null &&
      claimed.totalAmount > snap.user.defaultBudget &&
      !(claimed.requiresHighValueConfirmation && claimed.highValueAcknowledgedAt !== null)
    ) {
      throw new AppError(
        422,
        CART_ERROR_CODES.BUDGET_EXCEEDED,
        `Order total (₹${claimed.totalAmount}) exceeds your budget limit of ₹${snap.user.defaultBudget}.`,
        { totalAmount: claimed.totalAmount, budgetLimit: snap.user.defaultBudget },
      );
    }

    // Step 6: Create order + immutable order-item snapshots (DB FK enforces exact totals/ownership)
    const createdOrder = await tx.order.create({
      data: {
        userId,
        confirmationId: claimed.id,
        restaurantId: snap.restaurant.id,
        status: 'placed',
        subtotal: claimed.subtotal,
        deliveryFee: claimed.deliveryFee,
        taxes: claimed.taxes,
        totalAmount: claimed.totalAmount,
        highValueConfirmedAt: claimed.highValueAcknowledgedAt,
        deliveryAddress: claimed.deliveryAddress,
        deliveryCity: claimed.deliveryCity,
        etaMinutes: claimed.etaMinutes,
      },
    });

    await tx.orderItem.createMany({
      data: snap.items.map((item) => ({
        orderId: createdOrder.id,
        dishId: item.dishId,
        restaurantId: item.restaurantId,
        dishName: item.dishName,
        vegType: item.vegType,
        jainFriendly: item.jainFriendly,
        allergens: item.allergens,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
        lineTotal: item.lineTotal,
      })),
    });

    const order = await tx.order.findUniqueOrThrow({
      where: { id: createdOrder.id },
      include: {
        restaurant: { select: { name: true } },
        items: true,
      },
    });

    // Step 7: Clear cart inside the same atomic transaction
    await tx.cartItem.deleteMany({ where: { cartId: snap.cartId } });
    await tx.cart.update({
      where: { id: snap.cartId },
      data: { restaurantId: null, updatedAt: new Date() },
    });

    return serializeOrder(order);
  }, INTERACTIVE_TX_OPTIONS);
}

export async function listOrders(prisma: PrismaClient, userId: string) {
  const orders = await prisma.order.findMany({
    where: { userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: {
      restaurant: { select: { name: true } },
      items: true,
    },
  });
  return orders.map(serializeOrder);
}

export async function getOrderById(prisma: PrismaClient, userId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: {
      restaurant: { select: { name: true } },
      items: true,
    },
  });
  if (!order) {
    throw new AppError(404, CART_ERROR_CODES.NOT_FOUND, 'Order not found.');
  }
  return serializeOrder(order);
}

export async function cancelOrder(
  prisma: PrismaClient,
  userId: string,
  orderId: string,
  reason?: string,
) {
  return prisma.$transaction(async (tx) => {
    const updatedCount = await tx.$executeRaw`
      UPDATE "orders"
      SET "status" = 'cancelled'::"OrderStatus",
          "cancelled_at" = NOW(),
          "cancel_reason" = ${reason ?? null},
          "updated_at" = NOW()
      WHERE "id" = ${orderId}
        AND "user_id" = ${userId}
        AND "status" IN ('placed'::"OrderStatus", 'accepted'::"OrderStatus")
    `;

    if (updatedCount !== 1) {
      const existing = await tx.order.findFirst({
        where: { id: orderId, userId },
        select: { id: true, status: true },
      });
      if (!existing) {
        throw new AppError(404, CART_ERROR_CODES.NOT_FOUND, 'Order not found.');
      }
      throw new AppError(
        409,
        'ORDER_NOT_CANCELLABLE',
        `Order cannot be cancelled while in status '${existing.status}'. Only 'placed' or 'accepted' orders can be cancelled.`,
        { status: existing.status },
      );
    }

    const cancelled = await tx.order.findFirstOrThrow({
      where: { id: orderId, userId },
      include: {
        restaurant: { select: { name: true } },
        items: true,
      },
    });
    return serializeOrder(cancelled);
  }, INTERACTIVE_TX_OPTIONS);
}
