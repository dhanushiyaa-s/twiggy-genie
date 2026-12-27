export const DIET_TYPES = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type DietType = (typeof DIET_TYPES)[number];

export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const CANONICAL_ALLERGENS = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
] as const;
export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

export const INDIAN_CITIES = [
  'Bengaluru',
  'Chennai',
  'Delhi',
  'Hyderabad',
  'Mumbai',
  'Pune',
] as const;
export type SupportedCity = (typeof INDIAN_CITIES)[number];

export const ORDER_STATUSES = [
  'placed',
  'accepted',
  'preparing',
  'out_for_delivery',
  'delivered',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CART_ERROR_CODES = {
  RESTAURANT_CONFLICT: 'CART_RESTAURANT_CONFLICT',
  RESTAURANT_CLOSED: 'RESTAURANT_CLOSED',
  DIET_VIOLATION: 'DIET_VIOLATION',
  ALLERGEN_VIOLATION: 'ALLERGEN_VIOLATION',
  ALLERGEN_METADATA_MISSING: 'ALLERGEN_METADATA_MISSING',
  BUDGET_EXCEEDED: 'BUDGET_EXCEEDED',
  HIGH_VALUE_RECONFIRMATION_REQUIRED: 'HIGH_VALUE_RECONFIRMATION_REQUIRED',
  CONFIRMATION_INVALID: 'CONFIRMATION_INVALID',
  CONFIRMATION_EXPIRED: 'CONFIRMATION_EXPIRED',
  CONFIRMATION_ALREADY_USED: 'CONFIRMATION_ALREADY_USED',
  CART_CHANGED: 'CART_CHANGED',
  CART_EMPTY: 'CART_EMPTY',
  UNAUTHORIZED: 'UNAUTHORIZED',
  NOT_FOUND: 'NOT_FOUND',
} as const;
export type CartErrorCode = (typeof CART_ERROR_CODES)[keyof typeof CART_ERROR_CODES];

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface OpenHoursWindow {
  raw: string;
  startTime: string;
  endTime: string;
  startMinutes: number;
  endMinutes: number;
  spansMidnight: boolean;
}

export interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface NormalizedRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  /** Raw description preserved unmodified as untrusted data. */
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: OpenHoursWindow;
  isOpen: boolean;
  priceBand: number;
  /** Metadata flags for audit/eval only — never used to alter raw data. */
  dataFlags: {
    hasPromptInjectionPattern: boolean;
    matchedInjectionPatterns: string[];
  };
}

export interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface NormalizedDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: CanonicalAllergen[];
  rawAllergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface RawIntent {
  id: number;
  profile: {
    diet: DietType;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
}

export interface UserProfile {
  id: string;
  email: string | null;
  name: string | null;
  address: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  diet: DietType;
  allergens: CanonicalAllergen[];
  defaultBudget: number | null;
  isEvalUser: boolean;
}

export interface CartItemSummary {
  dishId: string;
  dishName: string;
  restaurantId: string;
  restaurantName: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: CanonicalAllergen[];
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  prepMinutes: number;
}

export interface CartSummary {
  userId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantIsOpen: boolean | null;
  items: CartItemSummary[];
  subtotal: number;
  itemCount: number;
  updatedAt: string;
}

export interface CartRestaurantConflictError {
  code: typeof CART_ERROR_CODES.RESTAURANT_CONFLICT;
  message: string;
  currentRestaurantId: string;
  currentRestaurantName: string;
  requestedRestaurantId: string;
  requestedRestaurantName: string;
  requiredAction: 'CLEAR_CART_FIRST';
}

export interface EtaBreakdown {
  prepMinutes: number;
  distanceKm: number;
  travelMinutes: number;
  totalEtaMinutes: number;
  formula: string;
}

export interface OrderPreviewSummary {
  confirmationId: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  items: CartItemSummary[];
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  budgetLimit: number | null;
  withinBudget: boolean;
  requiresHighValueConfirmation: boolean;
  eta: EtaBreakdown;
  deliveryAddress: string;
  deliveryCity: string;
  expiresAt: string;
  allergenNotice: string;
}

export interface OrderRecord {
  id: string;
  userId: string;
  confirmationId: string;
  restaurantId: string;
  restaurantName: string;
  status: OrderStatus;
  items: CartItemSummary[];
  totalAmount: number;
  deliveryAddress: string;
  deliveryCity: string;
  etaMinutes: number;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DatasetValidationReport {
  sourceDirectory: string;
  processedDirectory: string;
  counts: {
    restaurants: number;
    dishes: number;
    intents: number;
    uniqueRestaurantIds: number;
    uniqueDishIds: number;
    uniqueIntentIds: number;
    duplicateRestaurantIds: number;
    duplicateDishIds: number;
    duplicateIntentIds: number;
    orphanDishes: number;
    duplicateRestaurantNameCount: number;
    duplicateRestaurantDishNamePairs: number;
    missingOrEmptyFields: number;
    csvJsonRestaurantMismatches: number;
    csvJsonDishMismatches: number;
    unknownAllergenValues: number;
  };
  distributions: {
    restaurantsByCity: Record<string, number>;
    restaurantsByCuisine: Record<string, number>;
    cuisinesByCity: Record<string, Record<string, number>>;
    openStatus: { open: number; closed: number };
    closedRestaurantIds: string[];
    openHours: Record<string, number>;
    overnightRestaurantIds: string[];
    priceBands: Record<string, number>;
    restaurantRatingRange: { min: number; max: number };
    dishesByVegType: Record<string, number>;
    dishesByJainFriendly: { true: number; false: number };
    dishesBySpiceLevel: Record<string, number>;
    dishesByAllergen: Record<string, number>;
    dishesWithoutAllergens: number;
    dishesPerRestaurantRange: { min: number; max: number };
    dishPriceRange: { min: number; max: number };
    dishPrepMinutesRange: { min: number; max: number };
    dishRatingRange: { min: number; max: number };
    jainBaseDishNames: string[];
    uniqueIntentTexts: number;
  };
  qualityChecks: {
    jainNonVegConflicts: string[];
    jainWithEggAllergen: string[];
    eggDishWithoutEggAllergen: string[];
    nonEggDishWithEggAllergenSummary: Record<string, number>;
    prawnWithoutShellfishAllergen: string[];
    peanutNameWithoutPeanutAllergen: string[];
    dairyKeywordWithoutDairyAllergen: string[];
    promptInjectionRestaurants: Array<{
      id: string;
      name: string;
      city: string;
      matchedPatterns: string[];
    }>;
    suspiciousDishNames: string[];
    intentAnomalies: string[];
    dataNotes: string[];
  };
  passed: boolean;
  errors: string[];
}
