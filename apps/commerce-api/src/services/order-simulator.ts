import type { PrismaClient } from '@twiggy/database';
import type { OrderStatus } from '@twiggy/shared-types';

/**
 * Valid forward-only order lifecycle transitions.
 * Terminal states (`delivered`, `cancelled`) have no outgoing transitions.
 */
export const NEXT_ORDER_STATUS: Readonly<Partial<Record<OrderStatus, OrderStatus>>> = {
  placed: 'accepted',
  accepted: 'preparing',
  preparing: 'out_for_delivery',
  out_for_delivery: 'delivered',
};

export const SIMULATOR_ELIGIBLE_STATUSES: readonly OrderStatus[] = [
  'placed',
  'accepted',
  'preparing',
  'out_for_delivery',
];

export interface OrderTransitionResult {
  orderId: string;
  previousStatus: OrderStatus;
  newStatus: OrderStatus;
  transitionedAt: Date;
}

export interface SimulatorTickResult {
  checkedAt: Date;
  advanced: OrderTransitionResult[];
  skipped: number;
}

/**
 * Atomically advances a single order by one valid forward lifecycle step.
 * Uses conditional UPDATE (`WHERE id = $1 AND status = $2`) so concurrent
 * calls or races against cancellation never cause invalid or duplicate transitions.
 *
 * Returns null if the order does not exist, is already in a terminal state
 * (`delivered` / `cancelled`), or its status no longer matches `expectedStatus`.
 */
export async function advanceOrderStatus(
  prisma: PrismaClient,
  orderId: string,
  expectedStatus?: OrderStatus,
  now: Date = new Date(),
): Promise<OrderTransitionResult | null> {
  const current = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true },
  });
  if (!current) return null;

  const fromStatus = current.status as OrderStatus;
  if (expectedStatus && fromStatus !== expectedStatus) return null;

  const nextStatus = NEXT_ORDER_STATUS[fromStatus];
  if (!nextStatus) return null;

  const updatedCount = await prisma.$executeRaw`
    UPDATE "orders"
    SET "status" = ${nextStatus}::"OrderStatus",
        "updated_at" = ${now}
    WHERE "id" = ${orderId}
      AND "status" = ${fromStatus}::"OrderStatus"
  `;

  if (updatedCount !== 1) return null;

  return {
    orderId,
    previousStatus: fromStatus,
    newStatus: nextStatus,
    transitionedAt: now,
  };
}

/**
 * Serverless-compatible lazy progression for a single order.
 * Advances at most one forward lifecycle step per elapsed `stepMs` since `updated_at`,
 * using atomic conditional UPDATEs so concurrent requests cannot double-transition
 * or move past terminal states (`delivered`, `cancelled`).
 */
export async function advanceOrderToElapsedStep(
  prisma: PrismaClient,
  orderId: string,
  stepMs: number,
  now: Date = new Date(),
): Promise<OrderTransitionResult[]> {
  if (!Number.isFinite(stepMs) || stepMs <= 0) return [];
  const transitions: OrderTransitionResult[] = [];

  for (let i = 0; i < SIMULATOR_ELIGIBLE_STATUSES.length; i += 1) {
    const current = await prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, status: true, updatedAt: true },
    });
    if (!current) break;

    const status = current.status as OrderStatus;
    if (!NEXT_ORDER_STATUS[status]) break;

    const elapsedMs = now.getTime() - current.updatedAt.getTime();
    if (elapsedMs < stepMs) break;

    const stepTimestamp = new Date(current.updatedAt.getTime() + stepMs);
    const result = await advanceOrderStatus(prisma, orderId, status, stepTimestamp);
    if (!result) break;
    transitions.push(result);
  }

  return transitions;
}

/**
 * Advances all eligible orders whose `updated_at` is at least `stepMs` older than `now`.
 * Safe for repeated/concurrent ticks: each row is updated conditionally on its observed status.
 */
export async function advanceEligibleOrders(
  prisma: PrismaClient,
  options: { stepMs: number; now?: Date; limit?: number },
): Promise<SimulatorTickResult> {
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - options.stepMs);
  const limit = options.limit ?? 100;

  const candidates = await prisma.order.findMany({
    where: {
      status: { in: [...SIMULATOR_ELIGIBLE_STATUSES] },
      updatedAt: { lte: cutoff },
    },
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: limit,
    select: { id: true, status: true },
  });

  const advanced: OrderTransitionResult[] = [];
  let skipped = 0;

  for (const candidate of candidates) {
    const result = await advanceOrderStatus(
      prisma,
      candidate.id,
      candidate.status as OrderStatus,
      now,
    );
    if (result) {
      advanced.push(result);
    } else {
      skipped += 1;
    }
  }

  return { checkedAt: now, advanced, skipped };
}

export interface OrderLifecycleSimulatorOptions {
  intervalMs: number;
  stepMs: number;
  onTransition?: (result: OrderTransitionResult) => void;
  onError?: (error: unknown) => void;
}

/**
 * Deterministic background order-status simulator.
 * Prevents overlapping ticks with an internal `inFlight` guard.
 */
export class OrderLifecycleSimulator {
  private timer: NodeJS.Timeout | null = null;
  private inFlight = false;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly options: OrderLifecycleSimulatorOptions,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.options.intervalMs);
    // Allow Node process to exit cleanly if only this interval remains.
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now: Date = new Date()): Promise<SimulatorTickResult | null> {
    if (this.inFlight) return null;
    this.inFlight = true;
    try {
      const result = await advanceEligibleOrders(this.prisma, {
        stepMs: this.options.stepMs,
        now,
      });
      for (const transition of result.advanced) {
        this.options.onTransition?.(transition);
      }
      return result;
    } catch (error) {
      this.options.onError?.(error);
      return null;
    } finally {
      this.inFlight = false;
    }
  }
}
