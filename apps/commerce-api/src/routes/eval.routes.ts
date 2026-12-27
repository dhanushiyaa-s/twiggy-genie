import { Router } from 'express';
import type { PrismaClient } from '@twiggy/database';
import { EvalTokenRequestSchema } from '@twiggy/validation';
import type { CommerceApiConfig } from '../config.js';
import { asyncHandler } from '../errors.js';
import { signAccessToken } from '../security/tokens.js';

export function createEvalRouter(prisma: PrismaClient, config: CommerceApiConfig): Router {
  const router = Router();

  /**
   * Exact contract:
   * POST /api/eval/token
   * Body: { diet, allergens, city, budget? }
   * Response: { token }
   */
  router.post(
    '/token',
    asyncHandler(async (req, res) => {
      const input = EvalTokenRequestSchema.parse(req.body);

      const user = await prisma.user.create({
        data: {
          email: null,
          passwordHash: null,
          name: null,
          address: null,
          city: input.city,
          lat: null,
          lng: null,
          diet: input.diet,
          allergens: input.allergens,
          defaultBudget: input.budget,
          isEvalUser: true,
        },
        select: { id: true },
      });

      const { token } = signAccessToken(
        {
          userId: user.id,
          isEvalUser: true,
        },
        config,
      );

      res.status(201).json({ token });
    }),
  );

  return router;
}
