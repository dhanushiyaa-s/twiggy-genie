import { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@twiggy/database';
import { ProfileUpdateSchema } from '@twiggy/validation';
import { AppError, asyncHandler } from '../errors.js';
import { USER_PROFILE_SELECT, toUserProfile } from '../mappers/user.js';

export function createProfileRouter(
  prisma: PrismaClient,
  requireAuth: RequestHandler,
): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.auth!.userId;
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: USER_PROFILE_SELECT,
      });
      if (!user) {
        throw new AppError(404, 'NOT_FOUND', 'User profile not found.');
      }
      res.status(200).json({ user: toUserProfile(user) });
    }),
  );

  router.patch(
    '/',
    requireAuth,
    asyncHandler(async (req, res) => {
      const userId = req.auth!.userId;
      const input = ProfileUpdateSchema.parse(req.body);

      const data: Record<string, unknown> = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.address !== undefined) data.address = input.address;
      if (input.city !== undefined) data.city = input.city;
      if (input.lat !== undefined) data.lat = input.lat;
      if (input.lng !== undefined) data.lng = input.lng;
      if (input.diet !== undefined) data.diet = input.diet;
      if (input.allergens !== undefined) data.allergens = input.allergens;
      if (input.defaultBudget !== undefined) data.defaultBudget = input.defaultBudget;

      if (Object.keys(data).length === 0) {
        throw new AppError(400, 'VALIDATION_ERROR', 'At least one profile field must be provided.');
      }

      const updated = await prisma.user.update({
        where: { id: userId },
        data,
        select: USER_PROFILE_SELECT,
      });

      res.status(200).json({ user: toUserProfile(updated) });
    }),
  );

  return router;
}
