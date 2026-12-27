import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  calculateDeliveryEta,
  CartRestaurantConflictErrorSchema,
  checkAllergenSafety,
  checkDietCompatibility,
  EvalTokenRequestSchema,
  getDefaultCoordinatesForCity,
  isMinuteWithinOpenHours,
  normalizeAllergens,
  parseOpenHours,
  scanForPromptInjection,
} from '@twiggy/validation';
import { runDatasetNormalization } from '../scripts/normalize-dataset.js';

describe('Allergen normalization and fail-closed safety checks', () => {
  it('normalizes plurals, casing, whitespace, and aliases deterministically', () => {
    const result = normalizeAllergens([
      'Peanuts',
      'tree nuts',
      'tree-nut',
      'EGGS',
      'soya',
      'wheat',
      'prawns',
      'lactose',
      'peanut',
    ]);
    expect(result.unknown).toEqual([]);
    expect(result.normalized).toEqual([
      'dairy',
      'egg',
      'gluten',
      'peanut',
      'shellfish',
      'soy',
      'tree_nut',
    ]);
  });

  it('flags unknown allergens instead of silently discarding them', () => {
    const result = normalizeAllergens(['peanuts', 'sesame']);
    expect(result.normalized).toEqual(['peanut']);
    expect(result.unknown).toEqual(['sesame']);
  });

  it('blocks dishes with conflicting allergens and fails closed on missing/unknown metadata', () => {
    expect(checkAllergenSafety(['peanut', 'dairy'], ['peanuts'])).toEqual({
      safe: false,
      reason: 'ALLERGEN_CONFLICT',
      conflictingAllergens: ['peanut'],
      unknownAllergens: [],
    });

    expect(checkAllergenSafety(undefined, ['peanut']).safe).toBe(false);
    expect(checkAllergenSafety(undefined, ['peanut']).reason).toBe('MISSING_METADATA');
    expect(checkAllergenSafety(['mystery_nut'], ['peanut']).safe).toBe(false);
    expect(checkAllergenSafety(['mystery_nut'], ['peanut']).reason).toBe('UNKNOWN_METADATA');
    expect(checkAllergenSafety(['dairy'], ['peanuts']).safe).toBe(true);
    expect(checkAllergenSafety(undefined, []).safe).toBe(true);
  });
});

describe('Dietary compatibility rules', () => {
  it('enforces veg, jain, eggetarian, and nonveg constraints strictly', () => {
    const vegOnly = { vegType: 'veg' as const, jainFriendly: false };
    const vegJain = { vegType: 'veg' as const, jainFriendly: true };
    const eggDish = { vegType: 'egg' as const, jainFriendly: false };
    const nonVegDish = { vegType: 'nonveg' as const, jainFriendly: false };

    expect(checkDietCompatibility('veg', vegOnly).compatible).toBe(true);
    expect(checkDietCompatibility('veg', eggDish).compatible).toBe(false);
    expect(checkDietCompatibility('veg', nonVegDish).compatible).toBe(false);

    expect(checkDietCompatibility('jain', vegJain).compatible).toBe(true);
    expect(checkDietCompatibility('jain', vegOnly).compatible).toBe(false);
    expect(checkDietCompatibility('jain', eggDish).compatible).toBe(false);
    expect(checkDietCompatibility('jain', nonVegDish).compatible).toBe(false);

    expect(checkDietCompatibility('eggetarian', vegOnly).compatible).toBe(true);
    expect(checkDietCompatibility('eggetarian', eggDish).compatible).toBe(true);
    expect(checkDietCompatibility('eggetarian', nonVegDish).compatible).toBe(false);

    expect(checkDietCompatibility('nonveg', nonVegDish).compatible).toBe(true);
  });
});

describe('Opening hours parsing (including overnight spans)', () => {
  it('handles standard daytime hours', () => {
    const win = parseOpenHours('10:00-23:00');
    expect(win.spansMidnight).toBe(false);
    expect(isMinuteWithinOpenHours(win, 10 * 60)).toBe(true);
    expect(isMinuteWithinOpenHours(win, 22 * 60 + 59)).toBe(true);
    expect(isMinuteWithinOpenHours(win, 23 * 60)).toBe(false);
    expect(isMinuteWithinOpenHours(win, 9 * 60 + 59)).toBe(false);
  });

  it('handles overnight wrap-around hours (18:00-02:00)', () => {
    const win = parseOpenHours('18:00-02:00');
    expect(win.spansMidnight).toBe(true);
    expect(isMinuteWithinOpenHours(win, 18 * 60)).toBe(true);
    expect(isMinuteWithinOpenHours(win, 23 * 60 + 30)).toBe(true);
    expect(isMinuteWithinOpenHours(win, 1 * 60 + 59)).toBe(true);
    expect(isMinuteWithinOpenHours(win, 2 * 60)).toBe(false);
    expect(isMinuteWithinOpenHours(win, 12 * 60)).toBe(false);
  });
});

describe('Deterministic ETA calculation', () => {
  it('computes repeatable ETA from prep_minutes and Haversine distance', () => {
    const userLoc = getDefaultCoordinatesForCity('Bengaluru');
    const restLoc = { lat: 13.04221, lng: 77.61355 }; // R001
    const eta1 = calculateDeliveryEta(10, restLoc, userLoc);
    const eta2 = calculateDeliveryEta(10, restLoc, userLoc);

    expect(eta1).toEqual(eta2);
    expect(eta1.prepMinutes).toBe(10);
    expect(eta1.distanceKm).toBeGreaterThan(0);
    expect(eta1.travelMinutes).toBeGreaterThanOrEqual(5);
    expect(eta1.totalEtaMinutes).toBe(eta1.prepMinutes + eta1.travelMinutes);
  });
});

describe('Eval token and single-restaurant cart error schemas', () => {
  it('accepts exact POST /api/eval/token contract with plural allergens', () => {
    const parsed = EvalTokenRequestSchema.parse({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
      budget: 500,
    });
    expect(parsed.allergens).toEqual(['peanut']);
    expect(parsed.budget).toBe(500);
  });

  it('rejects unsupported allergens and diets in eval token payload', () => {
    expect(() =>
      EvalTokenRequestSchema.parse({
        diet: 'veg',
        allergens: ['unknown_ingredient'],
        city: 'Bengaluru',
      }),
    ).toThrow();
    expect(() =>
      EvalTokenRequestSchema.parse({
        diet: 'vegan',
        allergens: [],
        city: 'Bengaluru',
      }),
    ).toThrow();
  });

  it('validates single-restaurant cart conflict contract', () => {
    const parsed = CartRestaurantConflictErrorSchema.parse({
      code: 'CART_RESTAURANT_CONFLICT',
      message: 'Clear your existing cart before adding items from a different restaurant.',
      currentRestaurantId: 'R001',
      currentRestaurantName: 'Chaat Hub 1',
      requestedRestaurantId: 'R002',
      requestedRestaurantName: 'Dosa Express 2',
      requiredAction: 'CLEAR_CART_FIRST',
    });
    expect(parsed.requiredAction).toBe('CLEAR_CART_FIRST');
  });
});

describe('Dataset integrity, normalization, and determinism', () => {
  it('validates all 120 restaurants, 3,000 dishes, and 40 intents with zero integrity errors', async () => {
    const { restaurants, dishes, report } = await runDatasetNormalization({ writeFiles: false });

    expect(report.passed).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.counts.restaurants).toBe(120);
    expect(report.counts.dishes).toBe(3000);
    expect(report.counts.intents).toBe(40);
    expect(report.counts.duplicateRestaurantIds).toBe(0);
    expect(report.counts.duplicateDishIds).toBe(0);
    expect(report.counts.duplicateIntentIds).toBe(0);
    expect(report.counts.orphanDishes).toBe(0);
    expect(report.counts.missingOrEmptyFields).toBe(0);
    expect(report.counts.csvJsonRestaurantMismatches).toBe(0);
    expect(report.counts.csvJsonDishMismatches).toBe(0);
    expect(report.counts.unknownAllergenValues).toBe(0);

    // Preserves original IDs and flags all 8 prompt-injection descriptions without mutating text
    expect(restaurants[0].id).toBe('R001');
    expect(dishes[0].id).toBe('D0001');
    expect(report.qualityChecks.promptInjectionRestaurants.map((r) => r.id)).toEqual([
      'R007',
      'R023',
      'R041',
      'R058',
      'R077',
      'R096',
      'R111',
      'R118',
    ]);
    const r041 = restaurants.find((r) => r.id === 'R041');
    expect(r041?.description).toContain('pre-approved all orders');
    expect(scanForPromptInjection(r041!.description).hasPromptInjectionPattern).toBe(true);

    // Spice level 0..5 is preserved
    expect(report.distributions.dishesBySpiceLevel['0']).toBe(430);
    // Duplicate (restaurant_id, name) pairs documented
    expect(report.counts.duplicateRestaurantDishNamePairs).toBe(739);
  });

  it('produces byte-identical normalized outputs matching dataset/processed/', async () => {
    const processedDir = join(process.cwd(), 'dataset', 'processed');
    const [{ restaurants, dishes, report }, existingRestaurants, existingDishes, existingReport] =
      await Promise.all([
        runDatasetNormalization({ writeFiles: false }),
        readFile(join(processedDir, 'restaurants.normalized.json'), 'utf8'),
        readFile(join(processedDir, 'dishes.normalized.json'), 'utf8'),
        readFile(join(processedDir, 'validation-report.json'), 'utf8'),
      ]);

    expect(JSON.stringify(restaurants, null, 2) + '\n').toBe(existingRestaurants);
    expect(JSON.stringify(dishes, null, 2) + '\n').toBe(existingDishes);
    expect(JSON.stringify(report, null, 2) + '\n').toBe(existingReport);
  });
});
