import type { CanonicalAllergen, DietType, UserProfile } from '@twiggy/shared-types';

/**
 * Explicit Prisma select projection for API responses.
 * NEVER include `passwordHash` in this projection.
 */
export const USER_PROFILE_SELECT = {
  id: true,
  email: true,
  name: true,
  address: true,
  city: true,
  lat: true,
  lng: true,
  diet: true,
  allergens: true,
  defaultBudget: true,
  isEvalUser: true,
} as const;

export interface SelectedUserRow {
  id: string;
  email: string | null;
  name: string | null;
  address: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  diet: string;
  allergens: string[];
  defaultBudget: number | null;
  isEvalUser: boolean;
}

export function toUserProfile(row: SelectedUserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as DietType,
    allergens: row.allergens as CanonicalAllergen[],
    defaultBudget: row.defaultBudget,
    isEvalUser: row.isEvalUser,
  };
}
