import type { DietType, VegType } from '@twiggy/shared-types';

export interface DietDishCandidate {
  vegType: VegType;
  jainFriendly: boolean;
}

export interface DietCheckResult {
  compatible: boolean;
  reason?: string;
}

const DIET_STRICTNESS_RANK: Readonly<Record<DietType, number>> = {
  jain: 0,
  veg: 1,
  eggetarian: 2,
  nonveg: 3,
};

/**
 * Returns the stricter of the authenticated user's profile diet and an optional
 * query filter. A request parameter may narrow eligibility, never relax it.
 */
export function resolveStrictestDiet(
  profileDiet: DietType,
  requestedDiet?: DietType,
): DietType {
  if (!requestedDiet) return profileDiet;
  return DIET_STRICTNESS_RANK[requestedDiet] < DIET_STRICTNESS_RANK[profileDiet]
    ? requestedDiet
    : profileDiet;
}

export function getAllowedVegTypes(diet: DietType): readonly VegType[] {
  switch (diet) {
    case 'veg':
    case 'jain':
      return ['veg'];
    case 'eggetarian':
      return ['veg', 'egg'];
    case 'nonveg':
      return ['veg', 'egg', 'nonveg'];
  }
}

export function checkDietCompatibility(
  diet: DietType,
  dish: DietDishCandidate,
): DietCheckResult {
  if (diet === 'nonveg') {
    return { compatible: true };
  }

  if (diet === 'eggetarian') {
    if (dish.vegType === 'veg' || dish.vegType === 'egg') {
      return { compatible: true };
    }
    return {
      compatible: false,
      reason: `Dish is '${dish.vegType}', which is incompatible with an eggetarian profile.`,
    };
  }

  if (diet === 'veg') {
    if (dish.vegType === 'veg') {
      return { compatible: true };
    }
    return {
      compatible: false,
      reason: `Dish is '${dish.vegType}', which is incompatible with a vegetarian profile.`,
    };
  }

  // Jain requires both veg AND explicitly marked jainFriendly === true
  if (dish.vegType !== 'veg') {
    return {
      compatible: false,
      reason: `Dish is '${dish.vegType}', which is incompatible with a Jain profile.`,
    };
  }
  if (dish.jainFriendly !== true) {
    return {
      compatible: false,
      reason: 'Dish is not marked as Jain-friendly.',
    };
  }

  return { compatible: true };
}
