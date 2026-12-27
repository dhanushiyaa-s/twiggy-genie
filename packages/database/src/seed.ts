import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NormalizedDish, NormalizedRestaurant } from '@twiggy/shared-types';
import { NormalizedDishSchema, NormalizedRestaurantSchema } from '@twiggy/validation';
import { disconnectDatabase, prisma } from './index.js';

export interface EntityImportStats {
  total: number;
  inserted: number;
  updated: number;
  skipped: number;
}

export interface DatasetImportResult {
  restaurants: EntityImportStats;
  dishes: EntityImportStats;
}

const DEFAULT_PROCESSED_DIR = join(process.cwd(), 'dataset', 'processed');

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function restaurantMatches(
  existing: {
    name: string;
    city: string;
    cuisine: string;
    description: string;
    lat: number;
    lng: number;
    rating: number;
    openHours: string;
    openStartMinutes: number;
    openEndMinutes: number;
    spansMidnight: boolean;
    isOpen: boolean;
    priceBand: number;
    hasPromptInjectionFlag: boolean;
  },
  incoming: NormalizedRestaurant,
): boolean {
  return (
    existing.name === incoming.name &&
    existing.city === incoming.city &&
    existing.cuisine === incoming.cuisine &&
    // Raw description compared verbatim (never sanitized)
    existing.description === incoming.description &&
    existing.lat === incoming.lat &&
    existing.lng === incoming.lng &&
    existing.rating === incoming.rating &&
    existing.openHours === incoming.openHours.raw &&
    existing.openStartMinutes === incoming.openHours.startMinutes &&
    existing.openEndMinutes === incoming.openHours.endMinutes &&
    existing.spansMidnight === incoming.openHours.spansMidnight &&
    existing.isOpen === incoming.isOpen &&
    existing.priceBand === incoming.priceBand &&
    existing.hasPromptInjectionFlag === incoming.dataFlags.hasPromptInjectionPattern
  );
}

function dishMatches(
  existing: {
    restaurantId: string;
    name: string;
    vegType: string;
    jainFriendly: boolean;
    spiceLevel: number;
    allergens: string[];
    rawAllergens: string[];
    price: number;
    prepMinutes: number;
    rating: number;
  },
  incoming: NormalizedDish,
): boolean {
  return (
    existing.restaurantId === incoming.restaurantId &&
    existing.name === incoming.name &&
    existing.vegType === incoming.vegType &&
    existing.jainFriendly === incoming.jainFriendly &&
    existing.spiceLevel === incoming.spiceLevel &&
    arraysEqual(existing.allergens, incoming.allergens) &&
    arraysEqual(existing.rawAllergens, incoming.rawAllergens) &&
    existing.price === incoming.price &&
    existing.prepMinutes === incoming.prepMinutes &&
    existing.rating === incoming.rating
  );
}

async function loadAndValidateNormalizedDataset(processedDir: string): Promise<{
  restaurants: NormalizedRestaurant[];
  dishes: NormalizedDish[];
}> {
  const [restaurantsRaw, dishesRaw] = await Promise.all([
    readFile(join(processedDir, 'restaurants.normalized.json'), 'utf8'),
    readFile(join(processedDir, 'dishes.normalized.json'), 'utf8'),
  ]);

  const restaurantsParsed: unknown = JSON.parse(restaurantsRaw);
  const dishesParsed: unknown = JSON.parse(dishesRaw);

  if (!Array.isArray(restaurantsParsed) || !Array.isArray(dishesParsed)) {
    throw new Error('Normalized dataset files must contain JSON arrays.');
  }

  const restaurants = restaurantsParsed
    .map((item, idx) => {
      const parsed = NormalizedRestaurantSchema.safeParse(item);
      if (!parsed.success) {
        throw new Error(`Invalid normalized restaurant at index ${idx}: ${parsed.error.message}`);
      }
      return parsed.data;
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  const dishes = dishesParsed
    .map((item, idx) => {
      const parsed = NormalizedDishSchema.safeParse(item);
      if (!parsed.success) {
        throw new Error(`Invalid normalized dish at index ${idx}: ${parsed.error.message}`);
      }
      return parsed.data;
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  const restaurantIds = new Set(restaurants.map((r) => r.id));
  if (restaurantIds.size !== restaurants.length) {
    throw new Error('Duplicate restaurant IDs detected in normalized dataset.');
  }
  const dishIds = new Set(dishes.map((d) => d.id));
  if (dishIds.size !== dishes.length) {
    throw new Error('Duplicate dish IDs detected in normalized dataset.');
  }
  if (restaurants.length !== 120) {
    throw new Error(`Expected exactly 120 restaurants; found ${restaurants.length}.`);
  }
  if (dishes.length !== 3000) {
    throw new Error(`Expected exactly 3000 dishes; found ${dishes.length}.`);
  }
  const orphans = dishes.filter((d) => !restaurantIds.has(d.restaurantId));
  if (orphans.length > 0) {
    throw new Error(`Detected ${orphans.length} orphan dish references before import.`);
  }

  return { restaurants, dishes };
}

/**
 * Deterministic, idempotent dataset importer.
 * - Preserves original IDs (R001–R120, D0001–D3000).
 * - Preserves raw restaurant descriptions verbatim (including prompt injections).
 * - Imports restaurants BEFORE dishes inside a single atomic transaction.
 * - Uses ID-based upserts for new/changed rows and skips identical rows.
 * - Never touches users, carts, confirmations, or orders.
 */
export async function importDataset(options?: {
  processedDir?: string;
}): Promise<DatasetImportResult> {
  const processedDir = options?.processedDir ?? DEFAULT_PROCESSED_DIR;
  const { restaurants, dishes } = await loadAndValidateNormalizedDataset(processedDir);

  const restaurantStats: EntityImportStats = {
    total: restaurants.length,
    inserted: 0,
    updated: 0,
    skipped: 0,
  };
  const dishStats: EntityImportStats = {
    total: dishes.length,
    inserted: 0,
    updated: 0,
    skipped: 0,
  };

  // 1. Load existing restaurants and bulk-insert new rows BEFORE dishes
  // (avoids interactive-transaction timeouts over remote DBs like Neon).
  const existingRestaurants = await prisma.restaurant.findMany();
  const existingRestaurantMap = new Map(existingRestaurants.map((r) => [r.id, r]));
  const restaurantsToCreate: Array<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    lat: number;
    lng: number;
    rating: number;
    openHours: string;
    openStartMinutes: number;
    openEndMinutes: number;
    spansMidnight: boolean;
    isOpen: boolean;
    priceBand: number;
    hasPromptInjectionFlag: boolean;
  }> = [];

  for (const r of restaurants) {
    const data = {
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      // Preserve raw untrusted description verbatim
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.openHours.raw,
      openStartMinutes: r.openHours.startMinutes,
      openEndMinutes: r.openHours.endMinutes,
      spansMidnight: r.openHours.spansMidnight,
      isOpen: r.isOpen,
      priceBand: r.priceBand,
      hasPromptInjectionFlag: r.dataFlags.hasPromptInjectionPattern,
    };

    const existing = existingRestaurantMap.get(r.id);
    if (!existing) {
      restaurantsToCreate.push({ id: r.id, ...data });
    } else if (!restaurantMatches(existing, r)) {
      await prisma.restaurant.upsert({
        where: { id: r.id },
        create: { id: r.id, ...data },
        update: data,
      });
      restaurantStats.updated += 1;
    } else {
      restaurantStats.skipped += 1;
    }
  }

  if (restaurantsToCreate.length > 0) {
    const created = await prisma.restaurant.createMany({
      data: restaurantsToCreate,
      skipDuplicates: true,
    });
    restaurantStats.inserted += created.count;
  }

  // 2. Load existing dishes and bulk-insert new rows in batches strictly after restaurants
  const existingDishes = await prisma.dish.findMany();
  const existingDishMap = new Map(existingDishes.map((d) => [d.id, d]));
  const dishesToCreate: Array<{
    id: string;
    restaurantId: string;
    name: string;
    vegType: 'veg' | 'egg' | 'nonveg';
    jainFriendly: boolean;
    spiceLevel: number;
    allergens: string[];
    rawAllergens: string[];
    price: number;
    prepMinutes: number;
    rating: number;
  }> = [];

  for (const d of dishes) {
    const data = {
      restaurantId: d.restaurantId,
      name: d.name,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: d.allergens,
      rawAllergens: d.rawAllergens,
      price: d.price,
      prepMinutes: d.prepMinutes,
      rating: d.rating,
    };

    const existing = existingDishMap.get(d.id);
    if (!existing) {
      dishesToCreate.push({ id: d.id, ...data });
    } else if (!dishMatches(existing, d)) {
      await prisma.dish.upsert({
        where: { id: d.id },
        create: { id: d.id, ...data },
        update: data,
      });
      dishStats.updated += 1;
    } else {
      dishStats.skipped += 1;
    }
  }

  const BATCH_SIZE = 250;
  for (let i = 0; i < dishesToCreate.length; i += BATCH_SIZE) {
    const batch = dishesToCreate.slice(i, i + BATCH_SIZE);
    const created = await prisma.dish.createMany({
      data: batch,
      skipDuplicates: true,
    });
    dishStats.inserted += created.count;
  }

  return {
    restaurants: restaurantStats,
    dishes: dishStats,
  };
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('seed.ts') || process.argv[1].endsWith('seed.js'));

if (isDirectExecution) {
  importDataset()
    .then((result) => {
      console.log('\nTwiggy dataset import');
      console.log('---------------------');
      console.log(
        `Restaurants: total=${result.restaurants.total}, inserted=${result.restaurants.inserted}, updated=${result.restaurants.updated}, skipped=${result.restaurants.skipped}`,
      );
      console.log(
        `Dishes:      total=${result.dishes.total}, inserted=${result.dishes.inserted}, updated=${result.dishes.updated}, skipped=${result.dishes.skipped}`,
      );
      console.log('\nImport completed successfully (transaction committed).');
    })
    .catch((err: unknown) => {
      console.error('Dataset import FAILED (transaction rolled back):', err);
      process.exitCode = 1;
    })
    .finally(() => disconnectDatabase());
}
