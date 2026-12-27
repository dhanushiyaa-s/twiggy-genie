import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@twiggy/database';
import { CancelOrderBodySchema, PlaceOrderInputSchema } from '@twiggy/validation';
import type { CommerceApiConfig } from '../config.js';
import { asyncHandler } from '../errors.js';
import {
  cancelOrder,
  getOrderById,
  listOrders,
  placeOrder,
  previewOrder,
} from '../services/order.service.js';

const OrderIdParamSchema = z.string().uuid('Order ID must be a valid UUID');

export function createOrderRouter(
  prisma: PrismaClient,
  config: CommerceApiConfig,
  requireAuth: RequestHandler,
): Router {
  const router = Router();

  router.post(
    '/preview',
    requireAuth,
    asyncHandler(async (req, res) => {
      const preview = await previewOrder(
        prisma,
        req.auth!.userId,
        config.confirmationTtlMinutes,
      );
      res.status(200).json({ preview });
    }),
  );

  router.post(
    '/',
    requireAuth,
    asyncHandler(async (req, res) => {
      // Strictly ignores any client- or LLM-supplied approval booleans or prices
      const input = PlaceOrderInputSchema.parse(req.body);
      const order = await placeOrder(prisma, req.auth!.userId, input.confirmationId);
      res.status(201).json({ order });
    }),
  );

  router.get(
    '/',
    requireAuth,
    asyncHandler(async (req, res) => {
      const orders = await listOrders(prisma, req.auth!.userId);
      res.status(200).json({ orders });
    }),
  );

  router.get(
    '/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const orderId = OrderIdParamSchema.parse(req.params.id);
      const order = await getOrderById(prisma, req.auth!.userId, orderId);
      res.status(200).json({ order });
    }),
  );

  router.post(
    '/:id/cancel',
    requireAuth,
    asyncHandler(async (req, res) => {
      const orderId = OrderIdParamSchema.parse(req.params.id);
      const body = CancelOrderBodySchema.parse(req.body ?? {});
      const order = await cancelOrder(prisma, req.auth!.userId, orderId, body.reason);
      res.status(200).json({ order });
    }),
  );

  return router;
}
