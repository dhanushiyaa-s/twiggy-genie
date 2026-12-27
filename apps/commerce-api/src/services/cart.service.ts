import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@twiggy/database';
import { CART_ERROR_CODES, type CanonicalAllergen, type DietType, type VegType } from '@twiggy/shared-types';
import {
  ALLERGEN_CROSS_CONTACT_NOTICE,
  checkAllergenSafety,
  checkDietCompatibility,
} from '@twiggy/validation';
import { AppError } from '../errors.js';

const MAX_ITEM_QUANTITY = 50;

export interface CartViewItem {
  id: string;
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

export interface CartView {
  userId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantIsOpen: boolean | null;
  items: CartViewItem[];
  subtotal: number;
  itemCount: number;
  updatedAt: string | null;
  allergenNotice: string;
}

export const INTERACTIVE_TX_OPTIONS = {
  maxWait: 10_000,
  timeout: 20_000,
} as const;

type TxClient = Prisma.TransactionClient;

/**
 * Step 1 of the global lock hierarchy: lock the authenticated user's profile row
 * FOR SHARE so diet/allergens cannot flip mid-mutation.
 */
export async function lockUserProfile(
  tx: TxClient,
  userId: string,
): Promise<{
  id: string;
  diet: DietType;
  allergens: string[];
  address: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  defaultBudget: number | null;
}> {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      diet: string;
      allergens: string[];
      address: string | null;
      city: string;
      lat: number | null;
      lng: number | null;
      default_budget: number | null;
    }>
  >`
    SELECT "id", "diet", "allergens", "address", "city", "lat", "lng", "default_budget"
    FROM "users"
    WHERE "id" = ${userId}
    FOR SHARE
  `;
  if (rows.length === 0) {
    throw new AppError(401, CART_ERROR_CODES.UNAUTHORIZED, 'Authenticated user no longer exists.');
  }
  const r = rows[0];
  return {
    id: r.id,
    diet: r.diet as DietType,
    allergens: r.allergens,
    address: r.address,
    city: r.city,
    lat: r.lat,
    lng: r.lng,
    defaultBudget: r.default_budget,
  };
}

/**
 * Step 2 of the global lock hierarchy: ensure a cart row exists and lock it FOR UPDATE
 * so all cart mutations and order placements for this user serialize strictly.
 */
export async function lockOrCreateUserCart(
  tx: TxClient,
  userId: string,
): Promise<{ id: string; userId: string; restaurantId: string | null }> {
  const candidateId = randomUUID();
  await tx.$executeRaw`
    INSERT INTO "carts" ("id", "user_id", "restaurant_id", "created_at", "updated_at")
    VALUES (${candidateId}, ${userId}, NULL, NOW(), NOW())
    ON CONFLICT ("user_id") DO NOTHING
  `;
  const rows = await tx.$queryRaw<
    Array<{ id: string; user_id: string; restaurant_id: string | null }>
  >`
    SELECT "id", "user_id", "restaurant_id"
    FROM "carts"
    WHERE "user_id" = ${userId}
    FOR UPDATE
  `;
  return {
    id: rows[0].id,
    userId: rows[0].user_id,
    restaurantId: rows[0].restaurant_id,
  };
}

/**
 * Step 3 of the global lock hierarchy: lock restaurant FOR SHARE to check live is_open.
 */
export async function lockRestaurantForShare(
  tx: TxClient,
  restaurantId: string,
): Promise<{ id: string; name: string; isOpen: boolean; lat: number; lng: number }> {
  const rows = await tx.$queryRaw<
    Array<{ id: string; name: string; is_open: boolean; lat: number; lng: number }>
  >`
    SELECT "id", "name", "is_open", "lat", "lng"
    FROM "restaurants"
    WHERE "id" = ${restaurantId}
    FOR SHARE
  `;
  if (rows.length === 0) {
    throw new AppError(404, 'RESTAURANT_NOT_FOUND', `Restaurant '${restaurantId}' was not found.`);
  }
  return {
    id: rows[0].id,
    name: rows[0].name,
    isOpen: rows[0].is_open,
    lat: rows[0].lat,
    lng: rows[0].lng,
  };
}

/**
 * Step 4 of the global lock hierarchy: lock dish FOR SHARE for authoritative price/safety data.
 */
export async function lockDishForShare(
  tx: TxClient,
  dishId: string,
): Promise<{
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: string[];
  price: number;
  prepMinutes: number;
}> {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      restaurant_id: string;
      name: string;
      veg_type: string;
      jain_friendly: boolean;
      allergens: string[];
      price: number;
      prep_minutes: number;
    }>
  >`
    SELECT "id", "restaurant_id", "name", "veg_type", "jain_friendly", "allergens", "price", "prep_minutes"
    FROM "dishes"
    WHERE "id" = ${dishId}
    FOR SHARE
  `;
  if (rows.length === 0) {
    throw new AppError(404, 'DISH_NOT_FOUND', `Dish '${dishId}' was not found.`);
  }
  const r = rows[0];
  return {
    id: r.id,
    restaurantId: r.restaurant_id,
    name: r.name,
    vegType: r.veg_type as VegType,
    jainFriendly: r.jain_friendly,
    allergens: r.allergens,
    price: r.price,
    prepMinutes: r.prep_minutes,
  };
}

/** Invalidates all active unused confirmations belonging to this user on cart change. */
async function invalidateActiveConfirmations(tx: TxClient, userId: string): Promise<number> {
  return tx.$executeRaw`
    UPDATE "order_confirmations"
    SET "invalidated_at" = NOW(),
        "invalidation_reason" = 'CART_MUTATED'
    WHERE "user_id" = ${userId}
      AND "used_at" IS NULL
      AND "invalidated_at" IS NULL
  `;
}

export function assertDishSafety(
  user: { diet: DietType; allergens: string[] },
  dish: { id: string; name: string; vegType: VegType; jainFriendly: boolean; allergens: string[] },
): void {
  const dietResult = checkDietCompatibility(user.diet, {
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
  });
  if (!dietResult.compatible) {
    throw new AppError(
      422,
      CART_ERROR_CODES.DIET_VIOLATION,
      dietResult.reason ?? `Dish '${dish.name}' violates your '${user.diet}' dietary profile.`,
      { dishId: dish.id, dishName: dish.name, diet: user.diet, vegType: dish.vegType, jainFriendly: dish.jainFriendly },
    );
  }

  const allergenResult = checkAllergenSafety(dish.allergens, user.allergens);
  if (!allergenResult.safe) {
    if (allergenResult.reason === 'ALLERGEN_CONFLICT') {
      throw new AppError(
        422,
        CART_ERROR_CODES.ALLERGEN_VIOLATION,
        `Dish '${dish.name}' contains restricted allergen(s): ${allergenResult.conflictingAllergens.join(', ')}.`,
        {
          dishId: dish.id,
          dishName: dish.name,
          conflictingAllergens: allergenResult.conflictingAllergens,
        },
      );
    }
    throw new AppError(
      422,
      CART_ERROR_CODES.ALLERGEN_METADATA_MISSING,
      `Dish '${dish.name}' cannot be added because allergen metadata is missing or ambiguous.`,
      {
        dishId: dish.id,
        dishName: dish.name,
        reason: allergenResult.reason,
        unknownAllergens: allergenResult.unknownAllergens,
      },
    );
  }
}

async function buildCartView(tx: TxClient | PrismaClient, userId: string): Promise<CartView> {
  const cart = await tx.cart.findUnique({
    where: { userId },
    include: {
      restaurant: {
        select: { id: true, name: true, isOpen: true },
      },
      items: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: {
          dish: {
            select: {
              id: true,
              name: true,
              vegType: true,
              jainFriendly: true,
              allergens: true,
              price: true,
              prepMinutes: true,
            },
          },
          restaurant: {
            select: { id: true, name: true },
          },
        },
      },
    },
  });

  if (!cart || cart.items.length === 0) {
    return {
      userId,
      restaurantId: null,
      restaurantName: null,
      restaurantIsOpen: null,
      items: [],
      subtotal: 0,
      itemCount: 0,
      updatedAt: cart ? cart.updatedAt.toISOString() : null,
      allergenNotice: ALLERGEN_CROSS_CONTACT_NOTICE,
    };
  }

  let subtotal = 0;
  let itemCount = 0;

  const items: CartViewItem[] = cart.items.map((item) => {
    // Always compute lineTotal from authoritative DB dish.price
    const unitPrice = item.dish.price;
    const lineTotal = unitPrice * item.quantity;
    subtotal += lineTotal;
    itemCount += item.quantity;

    return {
      id: item.id,
      dishId: item.dish.id,
      dishName: item.dish.name,
      restaurantId: item.restaurant.id,
      restaurantName: item.restaurant.name,
      vegType: item.dish.vegType as VegType,
      jainFriendly: item.dish.jainFriendly,
      allergens: item.dish.allergens as CanonicalAllergen[],
      unitPrice,
      quantity: item.quantity,
      lineTotal,
      prepMinutes: item.dish.prepMinutes,
    };
  });

  return {
    userId,
    restaurantId: cart.restaurant?.id ?? cart.restaurantId,
    restaurantName: cart.restaurant?.name ?? null,
    restaurantIsOpen: cart.restaurant?.isOpen ?? null,
    items,
    subtotal,
    itemCount,
    updatedAt: cart.updatedAt.toISOString(),
    allergenNotice: ALLERGEN_CROSS_CONTACT_NOTICE,
  };
}

export async function getCart(prisma: PrismaClient, userId: string): Promise<CartView> {
  return buildCartView(prisma, userId);
}

export async function addCartItem(
  prisma: PrismaClient,
  userId: string,
  input: { dishId: string; quantity: number },
): Promise<CartView> {
  return prisma.$transaction(async (tx) => {
    // 1. Lock user profile (FOR SHARE)
    const user = await lockUserProfile(tx, userId);
    // 2. Lock user's cart (FOR UPDATE)
    const cart = await lockOrCreateUserCart(tx, userId);

    // Pre-fetch dish's restaurant_id so we can lock restaurant BEFORE dish (global lock order)
    const dishMeta = await tx.dish.findUnique({
      where: { id: input.dishId },
      select: { id: true, restaurantId: true },
    });
    if (!dishMeta) {
      throw new AppError(404, 'DISH_NOT_FOUND', `Dish '${input.dishId}' was not found.`);
    }

    // 3. Enforce single-restaurant cart rule BEFORE adding items (never silently replace)
    if (cart.restaurantId !== null && cart.restaurantId !== dishMeta.restaurantId) {
      const [currentRestaurant, requestedRestaurant] = await Promise.all([
        tx.restaurant.findUnique({
          where: { id: cart.restaurantId },
          select: { id: true, name: true },
        }),
        tx.restaurant.findUnique({
          where: { id: dishMeta.restaurantId },
          select: { id: true, name: true },
        }),
      ]);
      const currentName = currentRestaurant?.name ?? cart.restaurantId;
      const requestedName = requestedRestaurant?.name ?? dishMeta.restaurantId;
      throw new AppError(
        409,
        CART_ERROR_CODES.RESTAURANT_CONFLICT,
        `Your cart already contains items from '${currentName}' (${cart.restaurantId}). Clear your cart before adding items from '${requestedName}' (${dishMeta.restaurantId}).`,
        undefined,
        {
          currentRestaurantId: cart.restaurantId,
          currentRestaurantName: currentName,
          requestedRestaurantId: dishMeta.restaurantId,
          requestedRestaurantName: requestedName,
          requiredAction: 'CLEAR_CART_FIRST',
        },
      );
    }

    // 4. Lock restaurant (FOR SHARE) and verify it is open
    const restaurant = await lockRestaurantForShare(tx, dishMeta.restaurantId);
    if (!restaurant.isOpen) {
      throw new AppError(
        409,
        CART_ERROR_CODES.RESTAURANT_CLOSED,
        `Restaurant '${restaurant.name}' (${restaurant.id}) is currently closed and not accepting orders.`,
      );
    }

    // 5. Lock dish (FOR SHARE) and enforce diet + fail-closed allergen checks
    const dish = await lockDishForShare(tx, input.dishId);
    assertDishSafety(user, dish);

    // 6. Set active restaurant on cart when empty
    if (cart.restaurantId === null) {
      await tx.cart.update({
        where: { id: cart.id },
        data: { restaurantId: dish.restaurantId },
      });
    }

    // 7. Upsert cart item quantity (repeated additions increment safely under cart row lock)
    const existingItem = await tx.cartItem.findUnique({
      where: {
        cartId_dishId: {
          cartId: cart.id,
          dishId: dish.id,
        },
      },
    });

    if (existingItem) {
      const nextQuantity = existingItem.quantity + input.quantity;
      if (nextQuantity > MAX_ITEM_QUANTITY) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Maximum quantity per dish is ${MAX_ITEM_QUANTITY}; attempted ${nextQuantity}.`,
        );
      }
      await tx.cartItem.update({
        where: { id: existingItem.id },
        data: { quantity: nextQuantity },
      });
    } else {
      await tx.cartItem.create({
        data: {
          cartId: cart.id,
          restaurantId: dish.restaurantId,
          dishId: dish.id,
          quantity: input.quantity,
        },
      });
    }

    // 8. Invalidate any unused confirmations for this user
    await invalidateActiveConfirmations(tx, userId);

    return buildCartView(tx, userId);
  }, INTERACTIVE_TX_OPTIONS);
}

export async function updateCartItemQuantity(
  prisma: PrismaClient,
  userId: string,
  cartItemId: string,
  quantity: number,
): Promise<CartView> {
  return prisma.$transaction(async (tx) => {
    const user = await lockUserProfile(tx, userId);
    const cart = await lockOrCreateUserCart(tx, userId);

    const existingItem = await tx.cartItem.findFirst({
      where: { id: cartItemId, cartId: cart.id },
      select: { id: true, dishId: true, restaurantId: true },
    });
    if (!existingItem) {
      throw new AppError(404, CART_ERROR_CODES.NOT_FOUND, 'Cart item not found.');
    }

    const restaurant = await lockRestaurantForShare(tx, existingItem.restaurantId);
    if (!restaurant.isOpen) {
      throw new AppError(
        409,
        CART_ERROR_CODES.RESTAURANT_CLOSED,
        `Restaurant '${restaurant.name}' (${restaurant.id}) is currently closed and not accepting orders.`,
      );
    }

    const dish = await lockDishForShare(tx, existingItem.dishId);
    assertDishSafety(user, dish);

    await tx.cartItem.update({
      where: { id: existingItem.id },
      data: { quantity },
    });

    await tx.cart.update({
      where: { id: cart.id },
      data: { updatedAt: new Date() },
    });

    await invalidateActiveConfirmations(tx, userId);

    return buildCartView(tx, userId);
  }, INTERACTIVE_TX_OPTIONS);
}

export async function removeCartItem(
  prisma: PrismaClient,
  userId: string,
  cartItemId: string,
): Promise<CartView> {
  return prisma.$transaction(async (tx) => {
    await lockUserProfile(tx, userId);
    const cart = await lockOrCreateUserCart(tx, userId);

    const existingItem = await tx.cartItem.findFirst({
      where: { id: cartItemId, cartId: cart.id },
      select: { id: true },
    });
    if (!existingItem) {
      throw new AppError(404, CART_ERROR_CODES.NOT_FOUND, 'Cart item not found.');
    }

    await tx.cartItem.delete({
      where: { id: existingItem.id },
    });

    const remaining = await tx.cartItem.count({
      where: { cartId: cart.id },
    });

    // Reset restaurantId to NULL when removing the final item
    await tx.cart.update({
      where: { id: cart.id },
      data: {
        ...(remaining === 0 ? { restaurantId: null } : {}),
        updatedAt: new Date(),
      },
    });

    await invalidateActiveConfirmations(tx, userId);

    return buildCartView(tx, userId);
  }, INTERACTIVE_TX_OPTIONS);
}

export async function clearCart(prisma: PrismaClient, userId: string): Promise<CartView> {
  return prisma.$transaction(async (tx) => {
    await lockUserProfile(tx, userId);
    const cart = await lockOrCreateUserCart(tx, userId);

    const deleted = await tx.cartItem.deleteMany({
      where: { cartId: cart.id },
    });

    await tx.cart.update({
      where: { id: cart.id },
      data: { restaurantId: null, updatedAt: new Date() },
    });

    if (deleted.count > 0 || cart.restaurantId !== null) {
      await invalidateActiveConfirmations(tx, userId);
    }

    return buildCartView(tx, userId);
  }, INTERACTIVE_TX_OPTIONS);
}
