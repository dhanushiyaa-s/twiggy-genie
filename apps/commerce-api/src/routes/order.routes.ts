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
import { advanceOrderToElapsedStep } from '../services/order-simulator.js';

const OrderIdParamSchema = z.string().uuid('Order ID must be a valid UUID');

function getLazySimulatorStepMs(): number | null {
  if ((process.env.ORDER_SIMULATOR_ENABLED ?? 'true').toLowerCase() === 'false') {
    return null;
  }
  const raw = Number(process.env.ORDER_SIMULATOR_STEP_MS ?? 30_000);
  return Number.isInteger(raw) && raw > 0 ? raw : 30_000;
}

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
      const stepMs = getLazySimulatorStepMs();
      if (stepMs !== null) {
        const active = await prisma.order.findMany({
          where: {
            userId: req.auth!.userId,
            status: { in: ['placed', 'accepted', 'preparing', 'out_for_delivery'] },
          },
          select: { id: true },
        });
        for (const o of active) {
          await advanceOrderToElapsedStep(prisma, o.id, stepMs);
        }
      }
      const orders = await listOrders(prisma, req.auth!.userId);
      res.status(200).json({ orders });
    }),
  );

  router.get(
    '/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const orderId = OrderIdParamSchema.parse(req.params.id);
      const stepMs = getLazySimulatorStepMs();
      if (stepMs !== null) {
        const owned = await prisma.order.findFirst({
          where: { id: orderId, userId: req.auth!.userId },
          select: { id: true },
        });
        if (owned) {
          await advanceOrderToElapsedStep(prisma, orderId, stepMs);
        }
      }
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
