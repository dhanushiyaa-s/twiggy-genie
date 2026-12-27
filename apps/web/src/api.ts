import type {
  Cart,
  MenuDish,
  Order,
  OrderPreview,
  RestaurantCard,
  ToolTraceItem,
  UserProfile,
} from './types';

const COMMERCE_BASE = (import.meta.env.VITE_COMMERCE_API_URL as string | undefined) || '/commerce';
const AGENT_BASE = (import.meta.env.VITE_AGENT_API_URL as string | undefined) || '/agent';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly payload?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

async function requestJson<T>(
  url: string,
  token: string | null,
  init: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
  }

  if (!res.ok) {
    const errObj =
      typeof json.error === 'object' && json.error !== null
        ? (json.error as Record<string, unknown>)
        : {};
    throw new ApiClientError(
      res.status,
      typeof errObj.code === 'string' ? errObj.code : 'REQUEST_FAILED',
      typeof errObj.message === 'string' ? errObj.message : `Request failed (HTTP ${res.status}).`,
      errObj,
    );
  }

  return json as T;
}

export const api = {
  async register(body: Record<string, unknown>) {
    return requestJson<{ token: string; user: UserProfile }>(
      `${COMMERCE_BASE}/api/auth/register`,
      null,
      { method: 'POST', body: JSON.stringify(body) },
    );
  },

  async login(email: string, password: string) {
    return requestJson<{ token: string; user: UserProfile }>(
      `${COMMERCE_BASE}/api/auth/login`,
      null,
      { method: 'POST', body: JSON.stringify({ email, password }) },
    );
  },

  async logout(token: string) {
    return requestJson<{ message: string }>(`${COMMERCE_BASE}/api/auth/logout`, token, {
      method: 'POST',
    });
  },

  async getProfile(token: string) {
    return requestJson<{ user: UserProfile }>(`${COMMERCE_BASE}/api/profile`, token);
  },

  async updateProfile(token: string, body: Record<string, unknown>) {
    return requestJson<{ user: UserProfile }>(`${COMMERCE_BASE}/api/profile`, token, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  async searchRestaurants(token: string, params: Record<string, string | number | boolean | undefined>) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      city: string;
      effectiveDiet: string;
      effectiveExcludedAllergens: string[];
      totalMatches: number;
      restaurants: RestaurantCard[];
      allergenNotice: string;
    }>(`${COMMERCE_BASE}/api/restaurants${query}`, token);
  },

  async getMenu(
    token: string,
    restaurantId: string,
    params: Record<string, string | number | undefined> = {},
  ) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      restaurant: RestaurantCard;
      effectiveDiet: string;
      effectiveExcludedAllergens: string[];
      totalMenuDishes: number;
      returnedDishCount: number;
      filteredOutBySafety: number;
      dishes: MenuDish[];
      allergenNotice: string;
    }>(`${COMMERCE_BASE}/api/restaurants/${encodeURIComponent(restaurantId)}/menu${query}`, token);
  },

  async getCart(token: string) {
    return requestJson<{ cart: Cart }>(`${COMMERCE_BASE}/api/cart`, token);
  },

  async addToCart(token: string, dishId: string, quantity = 1) {
    return requestJson<{ cart: Cart }>(`${COMMERCE_BASE}/api/cart/items`, token, {
      method: 'POST',
      body: JSON.stringify({ dishId, quantity }),
    });
  },

  async updateCartItem(token: string, itemId: string, quantity: number) {
    return requestJson<{ cart: Cart }>(
      `${COMMERCE_BASE}/api/cart/items/${encodeURIComponent(itemId)}`,
      token,
      { method: 'PATCH', body: JSON.stringify({ quantity }) },
    );
  },

  async removeCartItem(token: string, itemId: string) {
    return requestJson<{ cart: Cart }>(
      `${COMMERCE_BASE}/api/cart/items/${encodeURIComponent(itemId)}`,
      token,
      { method: 'DELETE' },
    );
  },

  async clearCart(token: string) {
    return requestJson<{ cart: Cart }>(`${COMMERCE_BASE}/api/cart`, token, {
      method: 'DELETE',
    });
  },

  async previewOrder(token: string) {
    return requestJson<{ preview: OrderPreview }>(`${COMMERCE_BASE}/api/orders/preview`, token, {
      method: 'POST',
    });
  },

  async acknowledgeHighValue(token: string, confirmationId: string) {
    return requestJson<{ acknowledgement: { confirmationId: string; highValueAcknowledgedAt: string } }>(
      `${COMMERCE_BASE}/api/confirmations/${encodeURIComponent(confirmationId)}/acknowledge-high-value`,
      token,
      { method: 'POST', body: JSON.stringify({ method: 'user_ui' }) },
    );
  },

  async placeOrder(token: string, confirmationId: string) {
    return requestJson<{ order: Order }>(`${COMMERCE_BASE}/api/orders`, token, {
      method: 'POST',
      body: JSON.stringify({ confirmationId }),
    });
  },

  async listOrders(token: string) {
    return requestJson<{ orders: Order[] }>(`${COMMERCE_BASE}/api/orders`, token);
  },

  async cancelOrder(token: string, orderId: string, reason?: string) {
    return requestJson<{ order: Order }>(
      `${COMMERCE_BASE}/api/orders/${encodeURIComponent(orderId)}/cancel`,
      token,
      { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) },
    );
  },

  async agentHealth() {
    return requestJson<{ llmConfigured: boolean; llmProvider: string | null; llmModel: string | null }>(
      `${AGENT_BASE}/health`,
      null,
    );
  },

  async streamChat(
    token: string,
    messages: Array<{ role: 'user' | 'assistant'; content: string }>,
    handlers: {
      onTextDelta: (text: string) => void;
      onToolEvent: (event: ToolTraceItem) => void;
      onError: (code: string, message: string) => void;
    },
  ): Promise<void> {
    const res = await fetch(`${AGENT_BASE}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ messages }),
    });

    if (!res.ok) {
      let code = 'AGENT_ERROR';
      let message = `Genie agent returned HTTP ${res.status}.`;
      try {
        const body = (await res.json()) as { error?: { code?: string; message?: string } };
        if (body.error?.code) code = body.error.code;
        if (body.error?.message) message = body.error.message;
      } catch {
        // ignore parse failure
      }
      throw new ApiClientError(res.status, code, message);
    }

    const reader = res.body?.getReader();
    if (!reader) {
      throw new ApiClientError(500, 'STREAM_ERROR', 'Missing response stream from Genie agent.');
    }

    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as Record<string, unknown>;
        if (event.type === 'text_delta' && typeof event.text === 'string') {
          handlers.onTextDelta(event.text);
        } else if (event.type === 'tool_call') {
          handlers.onToolEvent({
            toolCallId: String(event.toolCallId),
            toolName: String(event.toolName),
            args: event.args,
            pending: true,
          });
        } else if (event.type === 'tool_result') {
          handlers.onToolEvent({
            toolCallId: String(event.toolCallId),
            toolName: String(event.toolName),
            result: event.result,
            isError: Boolean(event.isError),
            pending: false,
          });
        } else if (event.type === 'error') {
          handlers.onError(
            typeof event.code === 'string' ? event.code : 'AGENT_ERROR',
            typeof event.message === 'string' ? event.message : 'Agent error.',
          );
        }
      }
    }
  },
};
