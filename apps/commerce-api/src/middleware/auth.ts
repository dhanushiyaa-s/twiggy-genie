import type { NextFunction, Request, Response } from 'express';
import type { PrismaClient } from '@twiggy/database';
import type { CommerceApiConfig } from '../config.js';
import { AppError } from '../errors.js';
import { type TokenRevocationStore, verifyAccessToken } from '../security/tokens.js';

export interface AuthContext {
  userId: string;
  jti: string;
  isEvalUser: boolean;
  expiresAtMs: number;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

function extractBearerToken(headerValue: string | undefined): string {
  if (!headerValue) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing Authorization header.');
  }
  const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
  if (!match) {
    throw new AppError(
      401,
      'UNAUTHORIZED',
      'Authorization header must use Bearer token format.',
    );
  }
  return match[1];
}

export function createRequireAuth(
  prisma: PrismaClient,
  config: CommerceApiConfig,
  revocationStore: TokenRevocationStore,
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const claims = verifyAccessToken(token, config, revocationStore);

      const user = await prisma.user.findUnique({
        where: { id: claims.sub },
        select: { id: true, isEvalUser: true },
      });
      if (!user) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authenticated user no longer exists.');
      }

      req.auth = {
        userId: user.id,
        jti: claims.jti,
        isEvalUser: user.isEvalUser,
        expiresAtMs: claims.exp * 1000,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}
