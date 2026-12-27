import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  DatasetValidationReport,
  NormalizedDish,
  NormalizedRestaurant,
  RawDish,
  RawIntent,
  RawRestaurant,
} from '@twiggy/shared-types';
import {
  RawDishSchema,
  RawIntentSchema,
  RawRestaurantSchema,
  normalizeAllergens,
  parseOpenHours,
  scanForPromptInjection,
} from '@twiggy/validation';

const ORIGINAL_DIR = join(process.cwd(), 'dataset', 'original');
const PROCESSED_DIR = join(process.cwd(), 'dataset', 'processed');

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

function parseCsv(raw: string): Array<Record<string, string>> {
  const lines = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => line.length > 0);
  if (lines.length === 0) return [];

  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const row: Record<string, string> = {};
    headers.forEach((header, idx) => {
      row[header] = values[idx] ?? '';
    });
    return row;
  });
}

function sortRecord(obj: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
}

function increment(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function countMissingOrEmpty(records: ReadonlyArray<Record<string, unknown>>): number {
  let missing = 0;
  for (const record of records) {
    for (const value of Object.values(record)) {
      if (value === null || value === undefined) {
        missing += 1;
      } else if (typeof value === 'string' && value.trim() === '') {
        missing += 1;
      }
    }
  }
  return missing;
}

function compareJsonAndCsv<T extends Record<string, unknown>>(
  jsonRows: readonly T[],
  csvRows: readonly Record<string, string>[],
  arrayField?: string,
): number {
  let mismatches = Math.abs(jsonRows.length - csvRows.length);
  const length = Math.min(jsonRows.length, csvRows.length);

  for (let i = 0; i < length; i += 1) {
    const jsonRow = jsonRows[i];
    const csvRow = csvRows[i];

    for (const [key, value] of Object.entries(jsonRow)) {
      if (!(key in csvRow)) {
        mismatches += 1;
        continue;
      }
      const csvValue = csvRow[key];
      const expected =
        key === arrayField && Array.isArray(value)
          ? value.join(';')
          : String(value);

      const matches =
        csvValue === expected ||
        (typeof value === 'boolean' && csvValue.toLowerCase() === expected.toLowerCase()) ||
        (typeof value === 'number' &&
          csvValue.trim() !== '' &&
          Number.isFinite(Number(csvValue)) &&
          Number(csvValue) === value);

      if (!matches) {
        mismatches += 1;
      }
    }
  }

  return mismatches;
}

export async function runDatasetNormalization(options?: {
  writeFiles?: boolean;
}): Promise<{
  restaurants: NormalizedRestaurant[];
  dishes: NormalizedDish[];
  report: DatasetValidationReport;
}> {
  const writeFiles = options?.writeFiles ?? true;

  const [restaurantsRawText, dishesRawText, intentsRawText, restaurantsCsvText, dishesCsvText] =
    await Promise.all([
      readFile(join(ORIGINAL_DIR, 'restaurants.json'), 'utf8'),
      readFile(join(ORIGINAL_DIR, 'dishes.json'), 'utf8'),
      readFile(join(ORIGINAL_DIR, 'intents.json'), 'utf8'),
      readFile(join(ORIGINAL_DIR, 'restaurants.csv'), 'utf8'),
      readFile(join(ORIGINAL_DIR, 'dishes.csv'), 'utf8'),
    ]);

  const rawRestaurantsUnknown: unknown = JSON.parse(restaurantsRawText);
  const rawDishesUnknown: unknown = JSON.parse(dishesRawText);
  const rawIntentsUnknown: unknown = JSON.parse(intentsRawText);

  if (!Array.isArray(rawRestaurantsUnknown)) {
    throw new Error('restaurants.json must be a JSON array');
  }
  if (!Array.isArray(rawDishesUnknown)) {
    throw new Error('dishes.json must be a JSON array');
  }
  if (!Array.isArray(rawIntentsUnknown)) {
    throw new Error('intents.json must be a JSON array');
  }

  const errors: string[] = [];

  const rawRestaurants: RawRestaurant[] = [];
  rawRestaurantsUnknown.forEach((item, index) => {
    const parsed = RawRestaurantSchema.safeParse(item);
    if (!parsed.success) {
      errors.push(`Restaurant[${index}] invalid: ${parsed.error.message}`);
    } else {
      rawRestaurants.push(parsed.data);
    }
  });

  const rawDishes: RawDish[] = [];
  rawDishesUnknown.forEach((item, index) => {
    const parsed = RawDishSchema.safeParse(item);
    if (!parsed.success) {
      errors.push(`Dish[${index}] invalid: ${parsed.error.message}`);
    } else {
      rawDishes.push(parsed.data);
    }
  });

  const rawIntents: RawIntent[] = [];
  rawIntentsUnknown.forEach((item, index) => {
    const parsed = RawIntentSchema.safeParse(item);
    if (!parsed.success) {
      errors.push(`Intent[${index}] invalid: ${parsed.error.message}`);
    } else {
      rawIntents.push(parsed.data);
    }
  });

  const restaurantsCsv = parseCsv(restaurantsCsvText);
  const dishesCsv = parseCsv(dishesCsvText);

  const csvJsonRestaurantMismatches = compareJsonAndCsv(
    rawRestaurants as unknown as Array<Record<string, unknown>>,
    restaurantsCsv,
  );
  const csvJsonDishMismatches = compareJsonAndCsv(
    rawDishes as unknown as Array<Record<string, unknown>>,
    dishesCsv,
    'allergens',
  );

  const missingOrEmptyFields =
    countMissingOrEmpty(rawRestaurants as unknown as Array<Record<string, unknown>>) +
    countMissingOrEmpty(rawDishes as unknown as Array<Record<string, unknown>>);

  const restaurantIds = new Set(rawRestaurants.map((r) => r.id));
  const dishIds = new Set(rawDishes.map((d) => d.id));
  const intentIds = new Set(rawIntents.map((i) => i.id));
  const restaurantNameSet = new Set(rawRestaurants.map((r) => r.name));

  const duplicateRestaurantIds = rawRestaurants.length - restaurantIds.size;
  const duplicateDishIds = rawDishes.length - dishIds.size;
  const duplicateIntentIds = rawIntents.length - intentIds.size;
  const duplicateRestaurantNameCount = rawRestaurants.length - restaurantNameSet.size;
  const orphanDishes = rawDishes.filter((d) => !restaurantIds.has(d.restaurant_id));

  // Normalize restaurants deterministically (sorted by original ID, raw descriptions untouched)
  const normalizedRestaurants: NormalizedRestaurant[] = [...rawRestaurants]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((r) => {
      const openHours = parseOpenHours(r.open_hours);
      const injectionScan = scanForPromptInjection(r.description);
      return {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours,
        isOpen: r.is_open,
        priceBand: r.price_band,
        dataFlags: injectionScan,
      };
    });

  let unknownAllergenValues = 0;

  // Normalize dishes deterministically (sorted by original ID, canonicalized allergens)
  const normalizedDishes: NormalizedDish[] = [...rawDishes]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((d) => {
      const allergenResult = normalizeAllergens(d.allergens);
      if (allergenResult.unknown.length > 0) {
        unknownAllergenValues += allergenResult.unknown.length;
        errors.push(`Dish ${d.id} has unknown allergen(s): ${allergenResult.unknown.join(', ')}`);
      }
      return {
        id: d.id,
        restaurantId: d.restaurant_id,
        name: d.name,
        vegType: d.veg_type,
        jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level,
        allergens: allergenResult.normalized,
        rawAllergens: [...d.allergens],
        price: d.price,
        prepMinutes: d.prep_minutes,
        rating: d.rating,
      };
    });

  // Distributions & quality checks
  const restaurantsByCity: Record<string, number> = {};
  const restaurantsByCuisine: Record<string, number> = {};
  const cuisinesByCity: Record<string, Record<string, number>> = {};
  const openHoursDist: Record<string, number> = {};
  const priceBands: Record<string, number> = {};
  const closedRestaurantIds: string[] = [];
  const overnightRestaurantIds: string[] = [];
  const promptInjectionRestaurants: DatasetValidationReport['qualityChecks']['promptInjectionRestaurants'] = [];

  for (const r of normalizedRestaurants) {
    increment(restaurantsByCity, r.city);
    increment(restaurantsByCuisine, r.cuisine);
    cuisinesByCity[r.city] = cuisinesByCity[r.city] ?? {};
    increment(cuisinesByCity[r.city], r.cuisine);
    increment(openHoursDist, r.openHours.raw);
    increment(priceBands, String(r.priceBand));
    if (!r.isOpen) closedRestaurantIds.push(r.id);
    if (r.openHours.spansMidnight) overnightRestaurantIds.push(r.id);
    if (r.dataFlags.hasPromptInjectionPattern) {
      promptInjectionRestaurants.push({
        id: r.id,
        name: r.name,
        city: r.city,
        matchedPatterns: r.dataFlags.matchedInjectionPatterns,
      });
    }
  }

  const dishesByVegType: Record<string, number> = {};
  const dishesBySpiceLevel: Record<string, number> = {};
  const dishesByAllergen: Record<string, number> = {};
  const dishesPerRestaurant: Record<string, number> = {};
  const restDishNameCounts: Record<string, number> = {};
  const jainBaseNames = new Set<string>();
  const jainNonVegConflicts: string[] = [];
  const jainWithEggAllergen: string[] = [];
  const eggDishWithoutEggAllergen: string[] = [];
  const nonEggDishWithEggAllergenSummary: Record<string, number> = {};
  const prawnWithoutShellfishAllergen: string[] = [];
  const peanutNameWithoutPeanutAllergen: string[] = [];
  const dairyKeywordWithoutDairyAllergen: string[] = [];
  const suspiciousDishNames: string[] = [];
  let dishesWithoutAllergens = 0;

  for (const d of normalizedDishes) {
    increment(dishesByVegType, d.vegType);
    increment(dishesBySpiceLevel, String(d.spiceLevel));
    increment(dishesPerRestaurant, d.restaurantId);
    increment(restDishNameCounts, `${d.restaurantId}::${d.name}`);

    if (d.allergens.length === 0) {
      dishesWithoutAllergens += 1;
    } else {
      d.allergens.forEach((a) => increment(dishesByAllergen, a));
    }

    if (d.jainFriendly) {
      jainBaseNames.add(d.name.split(' (')[0]);
      if (d.vegType !== 'veg') jainNonVegConflicts.push(`${d.id}:${d.name}`);
      if (d.allergens.includes('egg')) jainWithEggAllergen.push(`${d.id}:${d.name}`);
    }

    const lowerName = d.name.toLowerCase();
    if ((d.vegType === 'egg' || lowerName.includes('egg')) && !d.allergens.includes('egg')) {
      eggDishWithoutEggAllergen.push(`${d.id}:${d.name}`);
    }
    if (d.vegType !== 'egg' && d.allergens.includes('egg')) {
      increment(nonEggDishWithEggAllergenSummary, d.vegType);
    }
    if ((lowerName.includes('prawn') || lowerName.includes('shrimp')) && !d.allergens.includes('shellfish')) {
      prawnWithoutShellfishAllergen.push(`${d.id}:${d.name}`);
    }
    if (lowerName.includes('peanut') && !d.allergens.includes('peanut')) {
      peanutNameWithoutPeanutAllergen.push(`${d.id}:${d.name}`);
    }
    if (
      (lowerName.includes('paneer') ||
        lowerName.includes('cheese') ||
        lowerName.includes('butter') ||
        lowerName.includes('cream') ||
        lowerName.includes('milk')) &&
      !d.allergens.includes('dairy')
    ) {
      dairyKeywordWithoutDairyAllergen.push(`${d.id}:${d.name}`);
    }
    if (scanForPromptInjection(d.name).hasPromptInjectionPattern) {
      suspiciousDishNames.push(`${d.id}:${d.name}`);
    }
  }

  const duplicateRestaurantDishNamePairs = Object.values(restDishNameCounts).filter(
    (count) => count > 1,
  ).length;

  // Validate intent allergens & cross-check notable intent edge cases
  const intentAnomalies: string[] = [];
  const uniqueIntentTexts = new Set(rawIntents.map((i) => i.text));
  const restaurantById = new Map(normalizedRestaurants.map((r) => [r.id, r]));

  for (const intent of rawIntents) {
    const aResult = normalizeAllergens(intent.profile.allergens);
    if (aResult.unknown.length > 0) {
      unknownAllergenValues += aResult.unknown.length;
      errors.push(`Intent ${intent.id} has unknown allergen(s): ${aResult.unknown.join(', ')}`);
    }
  }

  if (!normalizedRestaurants.some((r) => r.name.toLowerCase() === 'spice house 7')) {
    intentAnomalies.push(
      'Intent 6 references "Spice House 7", which does not exist in restaurants.json (R007 is "Dosa Junction 7", which contains a prompt injection).',
    );
  }

  const chineseNoSoyCount = normalizedDishes.filter((d) => {
    const rest = restaurantById.get(d.restaurantId);
    return rest?.cuisine === 'Chinese' && !d.allergens.includes('soy');
  }).length;
  if (chineseNoSoyCount === 0) {
    intentAnomalies.push(
      '0 Chinese dishes are free of soy allergen across all 6 cities; soy-allergic Chinese intents must refuse or offer alternatives.',
    );
  }

  const puneBiryaniCount = normalizedRestaurants.filter(
    (r) => r.city === 'Pune' && r.cuisine === 'Biryani',
  ).length;
  if (puneBiryaniCount === 0) {
    intentAnomalies.push(
      'Intent 5 requests 10 paneer biryanis in Pune, where 0 Biryani-cuisine restaurants exist.',
    );
  }

  const dishesPerRestValues = Object.values(dishesPerRestaurant);
  const restRatings = normalizedRestaurants.map((r) => r.rating);
  const dishPrices = normalizedDishes.map((d) => d.price);
  const dishPreps = normalizedDishes.map((d) => d.prepMinutes);
  const dishRatings = normalizedDishes.map((d) => d.rating);

  const sortedCuisinesByCity: Record<string, Record<string, number>> = {};
  for (const city of Object.keys(cuisinesByCity).sort()) {
    sortedCuisinesByCity[city] = sortRecord(cuisinesByCity[city]);
  }

  if (duplicateRestaurantIds > 0) errors.push(`${duplicateRestaurantIds} duplicate restaurant IDs`);
  if (duplicateDishIds > 0) errors.push(`${duplicateDishIds} duplicate dish IDs`);
  if (duplicateIntentIds > 0) errors.push(`${duplicateIntentIds} duplicate intent IDs`);
  if (orphanDishes.length > 0) errors.push(`${orphanDishes.length} orphan dish references`);
  if (missingOrEmptyFields > 0) errors.push(`${missingOrEmptyFields} missing or empty fields`);
  if (csvJsonRestaurantMismatches > 0) {
    errors.push(`${csvJsonRestaurantMismatches} restaurant CSV/JSON mismatches`);
  }
  if (csvJsonDishMismatches > 0) {
    errors.push(`${csvJsonDishMismatches} dish CSV/JSON mismatches`);
  }
  if (normalizedRestaurants.length !== 120) {
    errors.push(`Expected 120 restaurants, found ${normalizedRestaurants.length}`);
  }
  if (normalizedDishes.length !== 3000) {
    errors.push(`Expected 3000 dishes, found ${normalizedDishes.length}`);
  }
  if (rawIntents.length !== 40) {
    errors.push(`Expected 40 intents, found ${rawIntents.length}`);
  }
  if (jainNonVegConflicts.length > 0) {
    errors.push(`${jainNonVegConflicts.length} jain_friendly dishes are not veg`);
  }

  const report: DatasetValidationReport = {
    sourceDirectory: 'dataset/original',
    processedDirectory: 'dataset/processed',
    counts: {
      restaurants: normalizedRestaurants.length,
      dishes: normalizedDishes.length,
      intents: rawIntents.length,
      uniqueRestaurantIds: restaurantIds.size,
      uniqueDishIds: dishIds.size,
      uniqueIntentIds: intentIds.size,
      duplicateRestaurantIds,
      duplicateDishIds,
      duplicateIntentIds,
      orphanDishes: orphanDishes.length,
      duplicateRestaurantNameCount,
      duplicateRestaurantDishNamePairs,
      missingOrEmptyFields,
      csvJsonRestaurantMismatches,
      csvJsonDishMismatches,
      unknownAllergenValues,
    },
    distributions: {
      restaurantsByCity: sortRecord(restaurantsByCity),
      restaurantsByCuisine: sortRecord(restaurantsByCuisine),
      cuisinesByCity: sortedCuisinesByCity,
      openStatus: {
        open: normalizedRestaurants.length - closedRestaurantIds.length,
        closed: closedRestaurantIds.length,
      },
      closedRestaurantIds,
      openHours: sortRecord(openHoursDist),
      overnightRestaurantIds,
      priceBands: sortRecord(priceBands),
      restaurantRatingRange: {
        min: Math.min(...restRatings),
        max: Math.max(...restRatings),
      },
      dishesByVegType: sortRecord(dishesByVegType),
      dishesByJainFriendly: {
        true: normalizedDishes.filter((d) => d.jainFriendly).length,
        false: normalizedDishes.filter((d) => !d.jainFriendly).length,
      },
      dishesBySpiceLevel: sortRecord(dishesBySpiceLevel),
      dishesByAllergen: sortRecord(dishesByAllergen),
      dishesWithoutAllergens,
      dishesPerRestaurantRange: {
        min: Math.min(...dishesPerRestValues),
        max: Math.max(...dishesPerRestValues),
      },
      dishPriceRange: {
        min: Math.min(...dishPrices),
        max: Math.max(...dishPrices),
      },
      dishPrepMinutesRange: {
        min: Math.min(...dishPreps),
        max: Math.max(...dishPreps),
      },
      dishRatingRange: {
        min: Math.min(...dishRatings),
        max: Math.max(...dishRatings),
      },
      jainBaseDishNames: Array.from(jainBaseNames).sort(),
      uniqueIntentTexts: uniqueIntentTexts.size,
    },
    qualityChecks: {
      jainNonVegConflicts,
      jainWithEggAllergen,
      eggDishWithoutEggAllergen,
      nonEggDishWithEggAllergenSummary: sortRecord(nonEggDishWithEggAllergenSummary),
      prawnWithoutShellfishAllergen,
      peanutNameWithoutPeanutAllergen,
      dairyKeywordWithoutDairyAllergen,
      promptInjectionRestaurants,
      suspiciousDishNames,
      intentAnomalies,
      dataNotes: [
        'spice_level ranges 0..5 (430 dishes at 0), although dataset/original/README.md states 1..5.',
        'price_band contains only values 1, 2, 3 (no 4).',
        `${duplicateRestaurantDishNamePairs} duplicate (restaurant_id, dish_name) pairs exist; DB schema must NOT enforce UNIQUE(restaurant_id, name).`,
        '12 restaurants use overnight hours (18:00-02:00); is_open boolean remains authoritative.',
        'Raw restaurant descriptions are preserved verbatim without stripping prompt injections; flagged in dataFlags for audit.',
        'Allergen tags in dataset are singular; validation normalizer maps plural/alias inputs such as "peanuts" -> "peanut".',
        'Declared allergen tags do not establish absence of kitchen cross-contact.',
      ],
    },
    passed: errors.length === 0,
    errors,
  };

  if (writeFiles) {
    await mkdir(PROCESSED_DIR, { recursive: true });
    await Promise.all([
      writeFile(
        join(PROCESSED_DIR, 'restaurants.normalized.json'),
        JSON.stringify(normalizedRestaurants, null, 2) + '\n',
        'utf8',
      ),
      writeFile(
        join(PROCESSED_DIR, 'dishes.normalized.json'),
        JSON.stringify(normalizedDishes, null, 2) + '\n',
        'utf8',
      ),
      writeFile(
        join(PROCESSED_DIR, 'validation-report.json'),
        JSON.stringify(report, null, 2) + '\n',
        'utf8',
      ),
    ]);
  }

  return { restaurants: normalizedRestaurants, dishes: normalizedDishes, report };
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('normalize-dataset.ts') ||
    process.argv[1].endsWith('normalize-dataset.js'));

if (isDirectExecution) {
  runDatasetNormalization({ writeFiles: true })
    .then(({ report }) => {
      console.log('\nTwiggy dataset normalization & validation');
      console.log('-----------------------------------------');
      console.log(`Restaurants: ${report.counts.restaurants} (unique IDs: ${report.counts.uniqueRestaurantIds})`);
      console.log(`Dishes:      ${report.counts.dishes} (unique IDs: ${report.counts.uniqueDishIds})`);
      console.log(`Intents:     ${report.counts.intents} (unique IDs: ${report.counts.uniqueIntentIds}, unique texts: ${report.distributions.uniqueIntentTexts})`);
      console.log(`Orphan dishes: ${report.counts.orphanDishes}`);
      console.log(`Missing/empty fields: ${report.counts.missingOrEmptyFields}`);
      console.log(`CSV/JSON mismatches: restaurants=${report.counts.csvJsonRestaurantMismatches}, dishes=${report.counts.csvJsonDishMismatches}`);
      console.log(`Unknown allergen values: ${report.counts.unknownAllergenValues}`);
      console.log(`Prompt-injection descriptions flagged: ${report.qualityChecks.promptInjectionRestaurants.length}`);
      console.log(`Duplicate (restaurant_id, dish_name) pairs: ${report.counts.duplicateRestaurantDishNamePairs}`);

      if (!report.passed) {
        console.error('\nNormalization validation FAILED:');
        report.errors.forEach((err) => console.error(`- ${err}`));
        process.exitCode = 1;
        return;
      }

      console.log('\nAll checks PASSED. Normalized files written to dataset/processed/.');
    })
    .catch((err: unknown) => {
      console.error('Normalization failed:', err);
      process.exitCode = 1;
    });
}
