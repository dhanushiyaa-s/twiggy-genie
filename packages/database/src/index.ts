import { PrismaClient } from '@prisma/client';

export { PrismaClient, Prisma } from '@prisma/client';
export type {
  Cart,
  CartItem,
  DietType,
  Dish,
  HighValueAckMethod,
  Order,
  OrderConfirmation,
  OrderItem,
  OrderStatus,
  Restaurant,
  User,
  VegType,
} from '@prisma/client';

const globalForPrisma = globalThis as typeof globalThis & {
  __twiggyPrisma?: PrismaClient;
};

function createPrismaClient(): PrismaClient {
  return new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
}

/**
 * Singleton PrismaClient instance reused across hot reloads in development
 * and shared across imports within a single Node.js process.
 */
export const prisma: PrismaClient = globalForPrisma.__twiggyPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__twiggyPrisma = prisma;
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
