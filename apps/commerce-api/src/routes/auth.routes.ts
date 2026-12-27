import { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@twiggy/database';
import { LoginRequestSchema, SignupRequestSchema } from '@twiggy/validation';
import type { CommerceApiConfig } from '../config.js';
import { AppError, asyncHandler } from '../errors.js';
import { USER_PROFILE_SELECT, toUserProfile } from '../mappers/user.js';
import { hashPassword, verifyPassword } from '../security/password.js';
import { type TokenRevocationStore, signAccessToken } from '../security/tokens.js';

export function createAuthRouter(
  prisma: PrismaClient,
  config: CommerceApiConfig,
  revocationStore: TokenRevocationStore,
  requireAuth: RequestHandler,
): Router {
  const router = Router();

  router.post(
    '/register',
    asyncHandler(async (req, res) => {
      const input = SignupRequestSchema.parse(req.body);
      const email = input.email.toLowerCase();

      const existing = await prisma.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (existing) {
        throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists.');
      }

      const passwordHash = await hashPassword(input.password, config.bcryptRounds);
      const created = await prisma.user.create({
        data: {
          email,
          passwordHash,
          name: input.name,
          address: input.address,
          city: input.city,
          lat: input.lat ?? null,
          lng: input.lng ?? null,
          diet: input.diet,
          allergens: input.allergens,
          defaultBudget: input.defaultBudget ?? null,
          isEvalUser: false,
        },
        select: USER_PROFILE_SELECT,
      });

      const { token } = signAccessToken({ userId: created.id, isEvalUser: false }, config);
      res.status(201).json({
        token,
        user: toUserProfile(created),
      });
    }),
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const input = LoginRequestSchema.parse(req.body);
      const email = input.email.toLowerCase();

      const user = await prisma.user.findUnique({
        where: { email },
        select: {
          ...USER_PROFILE_SELECT,
          passwordHash: true,
        },
      });

      const valid = await verifyPassword(input.password, user?.passwordHash ?? null);
      if (!user || !valid) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      const { passwordHash: _passwordHash, ...profileRow } = user;
      const { token } = signAccessToken({ userId: user.id, isEvalUser: user.isEvalUser }, config);
      res.status(200).json({
        token,
        user: toUserProfile(profileRow),
      });
    }),
  );

  router.post(
    '/logout',
    requireAuth,
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      revocationStore.revoke(auth.jti, auth.expiresAtMs);
      res.status(200).json({
        message: 'Logged out successfully.',
      });
    }),
  );

  return router;
}
