import { CANONICAL_ALLERGENS, type CanonicalAllergen } from '@twiggy/shared-types';

const CANONICAL_SET = new Set<string>(CANONICAL_ALLERGENS);

/**
 * Deterministic alias/plural mapping to canonical dataset allergen keys.
 * Unknown values are NOT silently dropped — callers receive them in `unknown`
 * or throw in strict mode so safety checks can fail closed.
 */
const ALLERGEN_ALIASES: Readonly<Record<string, CanonicalAllergen>> = {
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  cream: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  gluten: 'gluten',
  wheat: 'gluten',
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  shrimps: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  crustacean: 'shellfish',
  crustaceans: 'shellfish',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  tree_nut: 'tree_nut',
  tree_nuts: 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  pistachios: 'tree_nut',
};

export interface AllergenNormalizationResult {
  normalized: CanonicalAllergen[];
  unknown: string[];
}

export function normalizeAllergenToken(raw: string): CanonicalAllergen | null {
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  if (CANONICAL_SET.has(key)) {
    return key as CanonicalAllergen;
  }

  return ALLERGEN_ALIASES[key] ?? null;
}

export function normalizeAllergens(values: readonly string[]): AllergenNormalizationResult {
  const normalizedSet = new Set<CanonicalAllergen>();
  const unknownSet = new Set<string>();

  for (const raw of values) {
    if (typeof raw !== 'string' || raw.trim() === '') {
      unknownSet.add(String(raw));
      continue;
    }

    const mapped = normalizeAllergenToken(raw);
    if (mapped) {
      normalizedSet.add(mapped);
    } else {
      unknownSet.add(raw.trim());
    }
  }

  return {
    normalized: Array.from(normalizedSet).sort(),
    unknown: Array.from(unknownSet).sort(),
  };
}

export function normalizeAllergensStrict(values: readonly string[]): CanonicalAllergen[] {
  const result = normalizeAllergens(values);
  if (result.unknown.length > 0) {
    throw new Error(`Unsupported allergen value(s): ${result.unknown.join(', ')}`);
  }
  return result.normalized;
}

export interface AllergenCheckResult {
  safe: boolean;
  reason?: 'ALLERGEN_CONFLICT' | 'MISSING_METADATA' | 'UNKNOWN_METADATA';
  conflictingAllergens: CanonicalAllergen[];
  unknownAllergens: string[];
}

/**
 * Fail-closed allergen check:
 * - If user has no declared allergens, returns safe: true.
 * - If dish allergen metadata is missing (not an array) or contains unknown tags,
 *   fails closed (safe: false) when the user has any allergen restrictions.
 */
export function checkAllergenSafety(
  dishAllergens: readonly string[] | null | undefined,
  userAllergens: readonly string[],
): AllergenCheckResult {
  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.unknown.length > 0) {
    return {
      safe: false,
      reason: 'UNKNOWN_METADATA',
      conflictingAllergens: [],
      unknownAllergens: normalizedUser.unknown,
    };
  }

  if (normalizedUser.normalized.length === 0) {
    return { safe: true, conflictingAllergens: [], unknownAllergens: [] };
  }

  if (!Array.isArray(dishAllergens)) {
    return {
      safe: false,
      reason: 'MISSING_METADATA',
      conflictingAllergens: [],
      unknownAllergens: [],
    };
  }

  const normalizedDish = normalizeAllergens(dishAllergens);
  if (normalizedDish.unknown.length > 0) {
    return {
      safe: false,
      reason: 'UNKNOWN_METADATA',
      conflictingAllergens: [],
      unknownAllergens: normalizedDish.unknown,
    };
  }

  const dishSet = new Set(normalizedDish.normalized);
  const conflicts = normalizedUser.normalized.filter((a) => dishSet.has(a));
  if (conflicts.length > 0) {
    return {
      safe: false,
      reason: 'ALLERGEN_CONFLICT',
      conflictingAllergens: conflicts,
      unknownAllergens: [],
    };
  }

  return { safe: true, conflictingAllergens: [], unknownAllergens: [] };
}

export const ALLERGEN_CROSS_CONTACT_NOTICE =
  'Allergen filtering is based solely on declared ingredient allergen tags in the menu dataset. It does not guarantee absence of kitchen cross-contact.';
