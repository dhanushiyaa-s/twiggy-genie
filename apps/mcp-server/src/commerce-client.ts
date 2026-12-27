import type { UserProfile } from '@twiggy/shared-types';

export interface CommerceApiErrorPayload {
  code: string;
  message: string;
  [key: string]: unknown;
}

export type CommerceApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: CommerceApiErrorPayload };

/**
 * Thin HTTP client delegating all business logic, auth, authorization, pricing,
 * dietary/allergen guards, and order confirmation checks to Twiggy Commerce API.
 */
export class CommerceApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
  ) {}

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    bearerToken: string,
    body?: unknown,
  ): Promise<CommerceApiResult<T>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });

      const text = await response.text();
      let parsed: unknown = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
      }

      if (response.ok) {
        return { ok: true, status: response.status, data: parsed as T };
      }

      const errorObj =
        typeof parsed === 'object' &&
        parsed !== null &&
        'error' in parsed &&
        typeof (parsed as { error?: unknown }).error === 'object' &&
        (parsed as { error?: unknown }).error !== null
          ? ((parsed as { error: CommerceApiErrorPayload }).error)
          : {
              code: 'COMMERCE_API_ERROR',
              message: `Commerce API returned HTTP ${response.status}.`,
            };

      return { ok: false, status: response.status, error: errorObj };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return {
        ok: false,
        status: isAbort ? 504 : 502,
        error: {
          code: isAbort ? 'COMMERCE_API_TIMEOUT' : 'COMMERCE_API_UNAVAILABLE',
          message: isAbort
            ? 'Commerce API request timed out.'
            : 'Unable to reach Twiggy Commerce API.',
        },
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private buildQueryString(params: Record<string, unknown>): string {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      if (Array.isArray(value)) {
        if (value.length > 0) search.set(key, value.join(','));
      } else {
        search.set(key, String(value));
      }
    }
    const qs = search.toString();
    return qs ? `?${qs}` : '';
  }

  async verifyBearerToken(bearerToken: string): Promise<CommerceApiResult<{ user: UserProfile }>> {
    return this.request<{ user: UserProfile }>('GET', '/api/profile', bearerToken);
  }

  async searchRestaurants(
    bearerToken: string,
    params: Record<string, unknown>,
  ): Promise<CommerceApiResult<Record<string, unknown>>> {
    return this.request(
      'GET',
      `/api/restaurants${this.buildQueryString(params)}`,
      bearerToken,
    );
  }

  async getMenu(
    bearerToken: string,
    restaurantId: string,
    params: Record<string, unknown>,
  ): Promise<CommerceApiResult<Record<string, unknown>>> {
    return this.request(
      'GET',
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu${this.buildQueryString(params)}`,
      bearerToken,
    );
  }

  async addToCart(
    bearerToken: string,
    input: { dishId: string; quantity: number },
  ): Promise<CommerceApiResult<Record<string, unknown>>> {
    return this.request('POST', '/api/cart/items', bearerToken, input);
  }

  async viewCart(bearerToken: string): Promise<CommerceApiResult<Record<string, unknown>>> {
    return this.request('GET', '/api/cart', bearerToken);
  }

  async previewOrder(bearerToken: string): Promise<CommerceApiResult<Record<string, unknown>>> {
    return this.request('POST', '/api/orders/preview', bearerToken);
  }

  async placeOrder(
    bearerToken: string,
    input: { confirmationId: string },
  ): Promise<CommerceApiResult<Record<string, unknown>>> {
    return this.request('POST', '/api/orders', bearerToken, input);
  }

  async trackOrder(
    bearerToken: string,
    orderId: string,
  ): Promise<CommerceApiResult<Record<string, unknown>>> {
    return this.request('GET', `/api/orders/${encodeURIComponent(orderId)}`, bearerToken);
  }

  async cancelOrder(
    bearerToken: string,
    orderId: string,
    reason?: string,
  ): Promise<CommerceApiResult<Record<string, unknown>>> {
    return this.request(
      'POST',
      `/api/orders/${encodeURIComponent(orderId)}/cancel`,
      bearerToken,
      reason !== undefined ? { reason } : {},
    );
  }
}
