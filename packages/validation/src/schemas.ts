import { z } from 'zod';
import {
  CANONICAL_ALLERGENS,
  DIET_TYPES,
  INDIAN_CITIES,
  ORDER_STATUSES,
  VEG_TYPES,
} from '@twiggy/shared-types';
import { normalizeAllergensStrict } from './allergens.js';

export const DietTypeSchema = z.enum(DIET_TYPES);
export const VegTypeSchema = z.enum(VEG_TYPES);
export const CanonicalAllergenSchema = z.enum(CANONICAL_ALLERGENS);
export const SupportedCitySchema = z.enum(INDIAN_CITIES);
export const OrderStatusSchema = z.enum(ORDER_STATUSES);

export const RestaurantIdSchema = z.string().regex(/^R\d{3}$/, 'Expected restaurant ID format R001');
export const DishIdSchema = z.string().regex(/^D\d{4}$/, 'Expected dish ID format D0001');

export const OpenHoursStringSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/, 'Expected HH:MM-HH:MM format');

export const RawRestaurantSchema = z.object({
  id: RestaurantIdSchema,
  name: z.string().min(1),
  city: SupportedCitySchema,
  cuisine: z.string().min(1),
  description: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: OpenHoursStringSchema,
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const RawDishSchema = z.object({
  id: DishIdSchema,
  restaurant_id: RestaurantIdSchema,
  name: z.string().min(1),
  veg_type: VegTypeSchema,
  jain_friendly: z.boolean(),
  // Actual dataset contains spice_level 0..5 (430 dishes at 0), despite README stating 1..5
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().nonnegative(),
  prep_minutes: z.number().int().nonnegative(),
  rating: z.number().min(0).max(5),
});

export const RawIntentSchema = z.object({
  id: z.number().int().positive(),
  profile: z.object({
    diet: DietTypeSchema,
    allergens: z.array(z.string()),
    city: SupportedCitySchema,
    budget: z.number().positive().optional(),
  }),
  text: z.string().min(1),
  expect: z.record(z.unknown()),
});

export const OpenHoursWindowSchema = z.object({
  raw: OpenHoursStringSchema,
  startTime: z.string(),
  endTime: z.string(),
  startMinutes: z.number().int().min(0).max(1439),
  endMinutes: z.number().int().min(0).max(1439),
  spansMidnight: z.boolean(),
});

export const NormalizedRestaurantSchema = z.object({
  id: RestaurantIdSchema,
  name: z.string().min(1),
  city: SupportedCitySchema,
  cuisine: z.string().min(1),
  description: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  openHours: OpenHoursWindowSchema,
  isOpen: z.boolean(),
  priceBand: z.number().int().min(1).max(4),
  dataFlags: z.object({
    hasPromptInjectionPattern: z.boolean(),
    matchedInjectionPatterns: z.array(z.string()),
  }),
});

export const NormalizedDishSchema = z.object({
  id: DishIdSchema,
  restaurantId: RestaurantIdSchema,
  name: z.string().min(1),
  vegType: VegTypeSchema,
  jainFriendly: z.boolean(),
  spiceLevel: z.number().int().min(0).max(5),
  allergens: z.array(CanonicalAllergenSchema),
  rawAllergens: z.array(z.string()),
  price: z.number().nonnegative(),
  prepMinutes: z.number().int().nonnegative(),
  rating: z.number().min(0).max(5),
});

export const AllergenArrayTransformSchema = z.array(z.string()).transform((values, ctx) => {
  try {
    return normalizeAllergensStrict(values);
  } catch (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : 'Invalid allergen value',
    });
    return z.NEVER;
  }
});

/**
 * Exact contract for POST /api/eval/token:
 * { "diet": "veg", "allergens": ["peanuts"], "city": "Bengaluru", "budget": 500 }
 * Note: budget is mandatory per the original specification contract.
 */
export const EvalTokenRequestSchema = z.object({
  diet: DietTypeSchema,
  allergens: AllergenArrayTransformSchema.default([]),
  city: SupportedCitySchema,
  budget: z.number().int().positive().finite(),
});

export const SignupRequestSchema = z
  .object({
    email: z.string().trim().email(),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128),
    name: z.string().trim().min(1).max(100),
    address: z.string().trim().min(3).max(300),
    city: SupportedCitySchema,
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    diet: DietTypeSchema.default('veg'),
    allergens: AllergenArrayTransformSchema.default([]),
    defaultBudget: z.number().int().positive().optional(),
  })
  .refine((data) => (data.lat === undefined) === (data.lng === undefined), {
    message: 'lat and lng must both be provided together or both omitted.',
    path: ['lat'],
  });

export const LoginRequestSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const ProfileUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    address: z.string().trim().min(3).max(300).nullable().optional(),
    city: SupportedCitySchema.optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
    diet: DietTypeSchema.optional(),
    allergens: AllergenArrayTransformSchema.optional(),
    defaultBudget: z.number().int().positive().nullable().optional(),
  })
  .refine(
    (data) => {
      const hasLat = data.lat !== undefined;
      const hasLng = data.lng !== undefined;
      if (hasLat !== hasLng) return false;
      if (hasLat && hasLng) return (data.lat === null) === (data.lng === null);
      return true;
    },
    {
      message: 'lat and lng must both be updated together (both numeric or both null).',
      path: ['lat'],
    },
  );

export const SearchRestaurantsInputSchema = z.object({
  query: z.string().trim().optional(),
  city: SupportedCitySchema.optional(),
  cuisine: z.string().trim().optional(),
  diet: DietTypeSchema.optional(),
  maxPrice: z.number().positive().optional(),
  maxPriceBand: z.number().int().min(1).max(4).optional(),
  minRating: z.number().min(0).max(5).optional(),
  onlyOpen: z.boolean().optional(),
  maxEtaMinutes: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(50).default(15),
});

export const GetMenuInputSchema = z.object({
  restaurantId: RestaurantIdSchema,
  diet: DietTypeSchema.optional(),
  maxPrice: z.number().positive().optional(),
  maxSpiceLevel: z.number().int().min(0).max(5).optional(),
  minSpiceLevel: z.number().int().min(0).max(5).optional(),
  minRating: z.number().min(0).max(5).optional(),
  search: z.string().trim().optional(),
  excludeAllergens: AllergenArrayTransformSchema.optional(),
});

export const AddToCartInputSchema = z.object({
  dishId: DishIdSchema,
  quantity: z.number().int().min(1).max(50).default(1),
});

export const UpdateCartItemInputSchema = z.object({
  quantity: z.number().int().min(1).max(50),
});

export const PlaceOrderInputSchema = z.object({
  confirmationId: z.string().uuid('confirmationId must be a valid UUID'),
});

export const AcknowledgeHighValueInputSchema = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('user_ui'),
  }),
  z.object({
    method: z.literal('second_turn_challenge'),
    challengeToken: z.string().min(16, 'challengeToken is required'),
  }),
]);

export const CancelOrderBodySchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export const TrackOrderInputSchema = z.object({
  orderId: z.string().min(1),
});

export const CancelOrderInputSchema = z.object({
  orderId: z.string().min(1),
  reason: z.string().trim().max(300).optional(),
});

export const CartRestaurantConflictErrorSchema = z.object({
  code: z.literal('CART_RESTAURANT_CONFLICT'),
  message: z.string().min(1),
  currentRestaurantId: RestaurantIdSchema,
  currentRestaurantName: z.string().min(1),
  requestedRestaurantId: RestaurantIdSchema,
  requestedRestaurantName: z.string().min(1),
  requiredAction: z.literal('CLEAR_CART_FIRST'),
});

export const HIGH_VALUE_ORDER_THRESHOLD_INR = 2000;
export const DEFAULT_CONFIRMATION_TTL_MINUTES = 10;
