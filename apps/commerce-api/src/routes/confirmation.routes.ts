import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@twiggy/database';
import { AcknowledgeHighValueInputSchema } from '@twiggy/validation';
import { asyncHandler } from '../errors.js';
import { acknowledgeHighValueConfirmation } from '../services/order.service.js';

const ConfirmationIdParamSchema = z.string().uuid('Confirmation ID must be a valid UUID');

export function createConfirmationRouter(
  prisma: PrismaClient,
  requireAuth: RequestHandler,
): Router {
  const router = Router();

  /**
   * Dedicated authenticated user acknowledgement endpoint for orders > ₹2,000.
   * This endpoint is NOT exposed as an LLM-callable MCP tool.
   */
  router.post(
    '/:id/acknowledge-high-value',
    requireAuth,
    asyncHandler(async (req, res) => {
      const confirmationId = ConfirmationIdParamSchema.parse(req.params.id);
      const input = AcknowledgeHighValueInputSchema.parse(req.body);
      const acknowledgement = await acknowledgeHighValueConfirmation(
        prisma,
        req.auth!.userId,
        confirmationId,
        input,
      );
      res.status(200).json({ acknowledgement });
    }),
  );

  return router;
}
