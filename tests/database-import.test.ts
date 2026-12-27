import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatasetValidationReport, NormalizedRestaurant } from '@twiggy/shared-types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disconnectDatabase, prisma } from '../packages/database/src/index.js';
import { importDataset } from '../packages/database/src/seed.js';

let report: DatasetValidationReport;
let normalizedRestaurants: NormalizedRestaurant[];
let initialUserIds: string[];
let initialCartCount: number;
let initialOrderCount: number;

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    process.loadEnvFile(join(process.cwd(), '.env'));
  }

  const [reportRaw, restRaw, existingUsers, cartCount, orderCount] = await Promise.all([
    readFile(join(process.cwd(), 'dataset', 'processed', 'validation-report.json'), 'utf8'),
    readFile(join(process.cwd(), 'dataset', 'processed', 'restaurants.normalized.json'), 'utf8'),
    prisma.user.findMany({ select: { id: true }, orderBy: { id: 'asc' } }),
    prisma.cart.count(),
    prisma.order.count(),
  ]);
  report = JSON.parse(reportRaw) as DatasetValidationReport;
  normalizedRestaurants = JSON.parse(restRaw) as NormalizedRestaurant[];
  initialUserIds = existingUsers.map((u) => u.id);
  initialCartCount = cartCount;
  initialOrderCount = orderCount;
});

afterAll(async () => {
  await disconnectDatabase();
});

describe('Phase 4 live PostgreSQL dataset import verification', () => {
  it('imports exact expected counts without modifying existing users, carts, or orders', async () => {
    const [restaurants, dishes, users, carts, orders] = await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
      prisma.user.findMany({ select: { id: true }, orderBy: { id: 'asc' } }),
      prisma.cart.count(),
      prisma.order.count(),
    ]);

    expect(restaurants).toBe(120);
    expect(dishes).toBe(3000);
    expect(users.map((u) => u.id)).toEqual(initialUserIds);
    expect(carts).toBe(initialCartCount);
    expect(orders).toBe(initialOrderCount);
  });

  it('preserves original IDs (R001–R120, D0001–D3000), city distribution, and open/closed status', async () => {
    const restaurants = await prisma.restaurant.findMany({
      orderBy: { id: 'asc' },
      select: {
        id: true,
        city: true,
        cuisine: true,
        isOpen: true,
        spansMidnight: true,
        priceBand: true,
        hasPromptInjectionFlag: true,
        description: true,
      },
    });

    expect(restaurants[0].id).toBe('R001');
    expect(restaurants[119].id).toBe('R120');

    const byCity: Record<string, number> = {};
    const byPriceBand: Record<string, number> = {};
    const closedIds: string[] = [];
    const overnightIds: string[] = [];
    const flaggedIds: string[] = [];

    for (const r of restaurants) {
      byCity[r.city] = (byCity[r.city] ?? 0) + 1;
      byPriceBand[String(r.priceBand)] = (byPriceBand[String(r.priceBand)] ?? 0) + 1;
      if (!r.isOpen) closedIds.push(r.id);
      if (r.spansMidnight) overnightIds.push(r.id);
      if (r.hasPromptInjectionFlag) flaggedIds.push(r.id);
    }

    expect(byCity).toEqual({
      Bengaluru: 20,
      Chennai: 20,
      Delhi: 20,
      Hyderabad: 20,
      Mumbai: 20,
      Pune: 20,
    });
    expect(byPriceBand).toEqual(report.distributions.priceBands);
    expect(closedIds).toEqual(report.distributions.closedRestaurantIds);
    expect(overnightIds).toEqual(report.distributions.overnightRestaurantIds);
    expect(flaggedIds).toEqual(
      report.qualityChecks.promptInjectionRestaurants.map((r) => r.id),
    );

    // Verify raw prompt-injection descriptions are preserved verbatim (never sanitized)
    const rawById = new Map(normalizedRestaurants.map((r) => [r.id, r.description]));
    for (const r of restaurants) {
      expect(r.description).toBe(rawById.get(r.id));
    }
  });

  it('enforces foreign-key integrity, 25 dishes per restaurant, and preserves 739 duplicate name pairs', async () => {
    const orphans = await prisma.$queryRawUnsafe<Array<{ cnt: bigint }>>(
      'SELECT COUNT(*) AS cnt FROM dishes d LEFT JOIN restaurants r ON d.restaurant_id = r.id WHERE r.id IS NULL',
    );
    expect(Number(orphans[0].cnt)).toBe(0);

    const perRest = await prisma.$queryRawUnsafe<Array<{ restaurant_id: string; cnt: bigint }>>(
      'SELECT restaurant_id, COUNT(*) AS cnt FROM dishes GROUP BY restaurant_id ORDER BY restaurant_id',
    );
    expect(perRest).toHaveLength(120);
    for (const row of perRest) {
      expect(Number(row.cnt)).toBe(25);
    }

    const dupPairs = await prisma.$queryRawUnsafe<Array<{ cnt: bigint }>>(
      'SELECT COUNT(*) AS cnt FROM (SELECT restaurant_id, name FROM dishes GROUP BY restaurant_id, name HAVING COUNT(*) > 1) AS dup',
    );
    expect(Number(dupPairs[0].cnt)).toBe(report.counts.duplicateRestaurantDishNamePairs);

    const firstDish = await prisma.dish.findUnique({ where: { id: 'D0001' } });
    const lastDish = await prisma.dish.findUnique({ where: { id: 'D3000' } });
    expect(firstDish?.restaurantId).toBe('R001');
    expect(lastDish).not.toBeNull();
  });

  it('matches Phase 2 dietary, Jain-friendly, spice level, and allergen distributions exactly', async () => {
    const dishes = await prisma.dish.findMany({
      select: {
        id: true,
        vegType: true,
        jainFriendly: true,
        spiceLevel: true,
        allergens: true,
      },
    });

    const vegCounts: Record<string, number> = {};
    const spiceCounts: Record<string, number> = {};
    const allergenCounts: Record<string, number> = {};
    let jainTrue = 0;
    let allergenFree = 0;
    let jainNonVeg = 0;
    let jainWithEgg = 0;

    for (const d of dishes) {
      vegCounts[d.vegType] = (vegCounts[d.vegType] ?? 0) + 1;
      spiceCounts[String(d.spiceLevel)] = (spiceCounts[String(d.spiceLevel)] ?? 0) + 1;
      if (d.jainFriendly) {
        jainTrue += 1;
        if (d.vegType !== 'veg') jainNonVeg += 1;
        if (d.allergens.includes('egg')) jainWithEgg += 1;
      }
      if (d.allergens.length === 0) {
        allergenFree += 1;
      } else {
        for (const a of d.allergens) {
          allergenCounts[a] = (allergenCounts[a] ?? 0) + 1;
        }
      }
    }

    expect(vegCounts).toEqual(report.distributions.dishesByVegType);
    expect(jainTrue).toBe(report.distributions.dishesByJainFriendly.true);
    expect(jainNonVeg).toBe(0);
    expect(jainWithEgg).toBe(0);
    expect(spiceCounts).toEqual(report.distributions.dishesBySpiceLevel);
    expect(allergenCounts).toEqual(report.distributions.dishesByAllergen);
    expect(allergenFree).toBe(report.distributions.dishesWithoutAllergens);
  });

  it('prevents duplicate primary IDs and foreign-key violations at the database level', async () => {
    await expect(
      prisma.$executeRawUnsafe(
        "INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, open_start_minutes, open_end_minutes, spans_midnight, is_open, price_band, has_prompt_injection_flag, updated_at) VALUES ('R001', 'Dup', 'Bengaluru', 'South Indian', 'desc', 12.9, 77.5, 4.0, '10:00-23:00', 600, 1380, false, true, 2, false, NOW())",
      ),
    ).rejects.toThrow();

    await expect(
      prisma.$executeRawUnsafe(
        "INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, raw_allergens, price, prep_minutes, rating, updated_at) VALUES ('D9999', 'R999', 'Orphan Dish', 'veg', false, 1, ARRAY[]::text[], ARRAY[]::text[], 100, 10, 4.0, NOW())",
      ),
    ).rejects.toThrow();
  });

  it('is strictly idempotent when executed repeatedly', async () => {
    const secondRun = await importDataset();
    expect(secondRun.restaurants).toEqual({
      total: 120,
      inserted: 0,
      updated: 0,
      skipped: 120,
    });
    expect(secondRun.dishes).toEqual({
      total: 3000,
      inserted: 0,
      updated: 0,
      skipped: 3000,
    });

    const [restaurantCount, dishCount, usersAfter, cartsAfter, ordersAfter] = await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
      prisma.user.findMany({ select: { id: true }, orderBy: { id: 'asc' } }),
      prisma.cart.count(),
      prisma.order.count(),
    ]);
    expect(restaurantCount).toBe(120);
    expect(dishCount).toBe(3000);
    expect(usersAfter.map((u) => u.id)).toEqual(initialUserIds);
    expect(cartsAfter).toBe(initialCartCount);
    expect(ordersAfter).toBe(initialOrderCount);
  });
});
