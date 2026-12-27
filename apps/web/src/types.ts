export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type OrderStatus =
  | 'placed'
  | 'accepted'
  | 'preparing'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

export const CITIES = [
  'Bengaluru',
  'Chennai',
  'Delhi',
  'Hyderabad',
  'Mumbai',
  'Pune',
] as const;

export const ALLERGENS = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
] as const;

export interface UserProfile {
  id: string;
  email: string | null;
  name: string | null;
  address: string | null;
  city: string;
  lat: number | null;
  lng: number | null;
  diet: DietType;
  allergens: string[];
  defaultBudget: number | null;
  isEvalUser: boolean;
}

export interface EtaInfo {
  prepMinutes: number;
  distanceKm: number;
  travelMinutes: number;
  totalEtaMinutes: number;
  formula: string;
}

export interface RestaurantCard {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  descriptionIsUntrustedData: boolean;
  rating: number;
  openHours: { raw: string; startTime: string; endTime: string; spansMidnight: boolean };
  isOpen: boolean;
  acceptingOrders: boolean;
  priceBand: number;
  eligibleDishCount: number;
  minEligibleDishPrice: number | null;
  estimatedEtaMinutes: number;
  distanceKm: number;
  eta: EtaInfo;
}

export interface MenuDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
  estimatedEtaMinutes: number;
}

export interface CartItem {
  id: string;
  dishId: string;
  dishName: string;
  restaurantId: string;
  restaurantName: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: string[];
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  prepMinutes: number;
}

export interface Cart {
  userId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantIsOpen: boolean | null;
  items: CartItem[];
  subtotal: number;
  itemCount: number;
  updatedAt: string | null;
  allergenNotice: string;
}

export interface CartConflictDetails {
  code: 'CART_RESTAURANT_CONFLICT';
  message: string;
  currentRestaurantId: string;
  currentRestaurantName: string;
  requestedRestaurantId: string;
  requestedRestaurantName: string;
  requiredAction: 'CLEAR_CART_FIRST';
  pendingDish: { dishId: string; quantity: number };
}

export interface OrderPreview {
  confirmationId: string;
  restaurantId: string;
  restaurantName: string;
  items: Array<{
    dishId: string;
    dishName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  budgetLimit: number | null;
  withinBudget: boolean;
  budgetExceededBy: number;
  requiresHighValueConfirmation: boolean;
  highValueThreshold: number;
  eta: EtaInfo;
  deliveryAddress: string;
  deliveryCity: string;
  expiresAt: string;
  allergenNotice: string;
  highValueAcknowledged?: boolean;
}

export interface Order {
  id: string;
  confirmationId: string;
  restaurantId: string;
  restaurantName: string;
  status: OrderStatus;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  totalAmount: number;
  highValueConfirmedAt: string | null;
  deliveryAddress: string;
  deliveryCity: string;
  etaMinutes: number;
  canCancel: boolean;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  items: Array<{
    id: string;
    dishId: string;
    dishName: string;
    vegType: VegType;
    jainFriendly: boolean;
    allergens: string[];
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
  allergenNotice: string;
}

export interface ToolTraceItem {
  toolCallId: string;
  toolName: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
  pending: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tools?: ToolTraceItem[];
  error?: string;
}
