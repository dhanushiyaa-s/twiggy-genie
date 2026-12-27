import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@twiggy/database';
import { AddToCartInputSchema, UpdateCartItemInputSchema } from '@twiggy/validation';
import { asyncHandler } from '../errors.js';
import {
  addCartItem,
  clearCart,
  getCart,
  removeCartItem,
  updateCartItemQuantity,
} from '../services/cart.service.js';

const CartItemIdParamSchema = z.string().uuid('Cart item ID must be a valid UUID');

export function createCartRouter(prisma: PrismaClient, requireAuth: RequestHandler): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth,
    asyncHandler(async (req, res) => {
      const cart = await getCart(prisma, req.auth!.userId);
      res.status(200).json({ cart });
    }),
  );

  router.post(
    '/items',
    requireAuth,
    asyncHandler(async (req, res) => {
      // Strictly ignores any client-supplied price or restaurantId
      const input = AddToCartInputSchema.parse(req.body);
      const cart = await addCartItem(prisma, req.auth!.userId, input);
      res.status(200).json({ cart });
    }),
  );

  router.patch(
    '/items/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const itemId = CartItemIdParamSchema.parse(req.params.id);
      const input = UpdateCartItemInputSchema.parse(req.body);
      const cart = await updateCartItemQuantity(prisma, req.auth!.userId, itemId, input.quantity);
      res.status(200).json({ cart });
    }),
  );

  router.delete(
    '/items/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const itemId = CartItemIdParamSchema.parse(req.params.id);
      const cart = await removeCartItem(prisma, req.auth!.userId, itemId);
      res.status(200).json({ cart });
    }),
  );

  router.delete(
    '/',
    requireAuth,
    asyncHandler(async (req, res) => {
      const cart = await clearCart(prisma, req.auth!.userId);
      res.status(200).json({ cart });
    }),
  );

  return router;
}
