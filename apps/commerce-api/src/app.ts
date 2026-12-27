import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { prisma as defaultPrisma, type PrismaClient } from '@twiggy/database';
import { type CommerceApiConfig, loadConfig } from './config.js';
import { errorHandler } from './errors.js';
import { createRequireAuth } from './middleware/auth.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createCartRouter } from './routes/cart.routes.js';
import { createConfirmationRouter } from './routes/confirmation.routes.js';
import { createEvalRouter } from './routes/eval.routes.js';
import { createOrderRouter } from './routes/order.routes.js';
import { createProfileRouter } from './routes/profile.routes.js';
import { createRestaurantRouter } from './routes/restaurant.routes.js';
import {
  InMemoryTokenRevocationStore,
  type TokenRevocationStore,
} from './security/tokens.js';

export interface CreateAppOptions {
  prisma?: PrismaClient;
  config?: CommerceApiConfig;
  revocationStore?: TokenRevocationStore;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const prisma = options.prisma ?? defaultPrisma;
  const config = options.config ?? loadConfig();
  const revocationStore = options.revocationStore ?? new InMemoryTokenRevocationStore();

  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));

  const requireAuth = createRequireAuth(prisma, config, revocationStore);

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', service: 'commerce-api' });
  });

  app.use('/api/auth', createAuthRouter(prisma, config, revocationStore, requireAuth));
  app.use('/api/profile', createProfileRouter(prisma, requireAuth));
  app.use('/api/restaurants', createRestaurantRouter(prisma, requireAuth));
  app.use('/api/cart', createCartRouter(prisma, requireAuth));
  app.use('/api/orders', createOrderRouter(prisma, config, requireAuth));
  app.use('/api/confirmations', createConfirmationRouter(prisma, requireAuth));
  app.use('/api/eval', createEvalRouter(prisma, config));

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
      },
    });
  });

  app.use(errorHandler);
  return app;
}
