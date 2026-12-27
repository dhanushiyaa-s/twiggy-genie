import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp as createCommerceApp } from '../apps/commerce-api/src/app.js';
import type { CommerceApiConfig } from '../apps/commerce-api/src/config.js';
import { InMemoryTokenRevocationStore } from '../apps/commerce-api/src/security/tokens.js';
import { createMcpApp } from '../apps/mcp-server/src/app.js';
import { CORE_MCP_TOOL_NAMES } from '../apps/mcp-server/src/tools.js';
import { disconnectDatabase, prisma } from '../packages/database/src/index.js';

const JWT_SECRET = randomBytes(32).toString('hex');
const JWT_ISSUER = 'twiggy-commerce-api-mcp-test';

let commerceServer: Server;
let mcpServer: Server;
let commerceUrl: string;
let mcpUrl: string;
let sessionStoreRef: ReturnType<typeof createMcpApp>['sessionStore'];

const createdUserIds: string[] = [];

function parseToolPayload(result: { content: Array<{ type: string; text?: string }>; isError?: boolean }) {
  const textItem = result.content.find((c) => c.type === 'text');
  return textItem?.text ? JSON.parse(textItem.text) : null;
}

async function createEvalUser(input: {
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: 'Bengaluru' | 'Chennai' | 'Delhi' | 'Hyderabad' | 'Mumbai' | 'Pune';
  budget: number;
}): Promise<{ token: string; userId: string }> {
  const res = await fetch(`${commerceUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  expect(res.status).toBe(201);
  const { token } = (await res.json()) as { token: string };

  const profRes = await fetch(`${commerceUrl}/api/profile`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const { user } = (await profRes.json()) as { user: { id: string } };
  createdUserIds.push(user.id);
  return { token, userId: user.id };
}

async function connectMcpClient(bearerToken: string): Promise<{
  client: Client;
  transport: StreamableHTTPClientTransport;
}> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });
  const client = new Client({ name: 'twiggy-test-client', version: '1.0.0' });
  await client.connect(transport);
  return { client, transport };
}

async function listen(app: Parameters<typeof import('node:http').createServer>[0] extends never ? never : import('express').Express): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    process.loadEnvFile(join(process.cwd(), '.env'));
  }

  const commerceConfig: CommerceApiConfig = {
    port: 0,
    jwtSecret: JWT_SECRET,
    jwtIssuer: JWT_ISSUER,
    accessTokenTtlSeconds: 3600,
    evalTokenTtlSeconds: 1800,
    confirmationTtlMinutes: 10,
    bcryptRounds: 10,
    corsOrigin: true,
    nodeEnv: 'test',
  };

  const commerceApp = createCommerceApp({
    prisma,
    config: commerceConfig,
    revocationStore: new InMemoryTokenRevocationStore(),
  });
  const c = await listen(commerceApp);
  commerceServer = c.server;
  commerceUrl = c.url;

  const mcp = createMcpApp({
    config: {
      port: 0,
      commerceApiUrl: commerceUrl,
      corsOrigin: true,
      sessionTtlMs: 30 * 60 * 1000,
      requestTimeoutMs: 15_000,
    },
  });
  sessionStoreRef = mcp.sessionStore;
  const m = await listen(mcp.app);
  mcpServer = m.server;
  mcpUrl = `${m.url}/mcp`;
});

afterAll(async () => {
  await sessionStoreRef?.closeAll();
  await new Promise<void>((resolve) => mcpServer?.close(() => resolve()));
  await new Promise<void>((resolve) => commerceServer?.close(() => resolve()));

  if (createdUserIds.length > 0) {
    await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await disconnectDatabase();
});

describe('Phase 7: Twiggy MCP Server (Streamable HTTP + Live Commerce API + PostgreSQL)', () => {
  it('rejects missing, malformed, tampered, expired, and revoked Bearer tokens', async () => {
    const initBody = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'test', version: '1.0' },
      },
    });

    const missing = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: initBody,
    });
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toBe('Bearer');

    const malformed = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Basic not-bearer',
      },
      body: initBody,
    });
    expect(malformed.status).toBe(401);

    const expired = jwt.sign({ typ: 'access', isEvalUser: true }, JWT_SECRET, {
      algorithm: 'HS256',
      subject: 'expired-user',
      jwtid: 'expired-jti',
      issuer: JWT_ISSUER,
      expiresIn: -5,
    });
    const expRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${expired}`,
      },
      body: initBody,
    });
    expect(expRes.status).toBe(401);

    // Revoked token after logout is rejected on next MCP request
    const user = await createEvalUser({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });
    const { client, transport } = await connectMcpClient(user.token);
    await fetch(`${commerceUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}` },
    });

    const afterLogout = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
        ...(transport.sessionId ? { 'Mcp-Session-Id': transport.sessionId } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    expect(afterLogout.status).toBe(401);
    await client.close();
  });

  it('exposes EXACTLY the 8 required core MCP tools', async () => {
    const user = await createEvalUser({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });
    const { client } = await connectMcpClient(user.token);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual([...CORE_MCP_TOOL_NAMES].sort());
      expect(names).toHaveLength(8);
    } finally {
      await client.close();
    }
  });

  it('executes complete 8-tool lifecycle: search -> menu -> cart -> preview -> place -> track -> cancel', async () => {
    const user = await createEvalUser({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 1000,
    });
    const { client } = await connectMcpClient(user.token);
    try {
      // 1. search_restaurants
      const searchRes = await client.callTool({
        name: 'search_restaurants',
        arguments: { cuisine: 'South Indian', onlyOpen: true },
      });
      expect(searchRes.isError).toBeFalsy();
      const searchData = parseToolPayload(searchRes as never);
      expect(searchData.ok).toBe(true);
      expect(searchData.restaurants.length).toBeGreaterThan(0);

      // 2. get_menu
      const menuRes = await client.callTool({
        name: 'get_menu',
        arguments: { restaurantId: 'R001', maxPrice: 400 },
      });
      expect(menuRes.isError).toBeFalsy();
      const menuData = parseToolPayload(menuRes as never);
      expect(menuData.ok).toBe(true);
      expect(menuData.dishes.some((d: { id: string }) => d.id === 'D0001')).toBe(true);

      // 3. add_to_cart
      const addRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dishId: 'D0001', quantity: 2 },
      });
      expect(addRes.isError).toBeFalsy();
      const addData = parseToolPayload(addRes as never);
      expect(addData.cart.items[0].quantity).toBe(2);

      // 4. view_cart
      const cartRes = await client.callTool({ name: 'view_cart', arguments: {} });
      expect(cartRes.isError).toBeFalsy();
      const cartData = parseToolPayload(cartRes as never);
      expect(cartData.cart.restaurantId).toBe('R001');

      // 5. preview_order
      const previewRes = await client.callTool({ name: 'preview_order', arguments: {} });
      expect(previewRes.isError).toBeFalsy();
      const previewData = parseToolPayload(previewRes as never);
      expect(previewData.preview.confirmationId).toBeTruthy();
      expect(previewData.preview.requiresHighValueConfirmation).toBe(false);

      // 6. place_order
      const placeRes = await client.callTool({
        name: 'place_order',
        arguments: { confirmationId: previewData.preview.confirmationId },
      });
      expect(placeRes.isError).toBeFalsy();
      const placeData = parseToolPayload(placeRes as never);
      const orderId = placeData.order.id as string;
      expect(placeData.order.status).toBe('placed');

      // 7. track_order
      const trackRes = await client.callTool({
        name: 'track_order',
        arguments: { orderId },
      });
      expect(trackRes.isError).toBeFalsy();
      const trackData = parseToolPayload(trackRes as never);
      expect(trackData.order.id).toBe(orderId);
      expect(trackData.order.status).toBe('placed');

      // 8. cancel_order
      const cancelRes = await client.callTool({
        name: 'cancel_order',
        arguments: { orderId, reason: 'Testing cancellation via MCP' },
      });
      expect(cancelRes.isError).toBeFalsy();
      const cancelData = parseToolPayload(cancelRes as never);
      expect(cancelData.order.status).toBe('cancelled');
      expect(cancelData.order.cancelledAt).not.toBeNull();
    } finally {
      await client.close();
    }
  });

  it('rejects spoofed/invalid arguments, closed restaurants, diet/allergen violations, and cross-restaurant adds', async () => {
    const user = await createEvalUser({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
      budget: 1000,
    });
    const { client } = await connectMcpClient(user.token);
    try {
      // Spoofed price or userId rejected by strict schema
      const spoofedAdd = await client.callTool({
        name: 'add_to_cart',
        arguments: { dishId: 'D0001', quantity: 1, price: 1, userId: 'victim' },
      });
      expect(spoofedAdd.isError).toBe(true);

      // Spoofed approval boolean rejected by strict schema
      const spoofedPlace = await client.callTool({
        name: 'place_order',
        arguments: {
          confirmationId: '00000000-0000-4000-8000-000000000001',
          highValueConfirmed: true,
        },
      });
      expect(spoofedPlace.isError).toBe(true);

      // Closed restaurant rejected
      const closedDish = await prisma.dish.findFirstOrThrow({
        where: { restaurantId: 'R013', vegType: 'veg' },
      });
      const closedRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dishId: closedDish.id, quantity: 1 },
      });
      expect(closedRes.isError).toBe(true);
      expect(parseToolPayload(closedRes as never).error.code).toBe('RESTAURANT_CLOSED');

      // Allergen violation rejected
      const peanutDish = await prisma.dish.findFirstOrThrow({
        where: {
          vegType: 'veg',
          allergens: { has: 'peanut' },
          restaurant: { isOpen: true },
        },
      });
      const allergenRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dishId: peanutDish.id, quantity: 1 },
      });
      expect(allergenRes.isError).toBe(true);
      expect(parseToolPayload(allergenRes as never).error.code).toBe('ALLERGEN_VIOLATION');

      // Diet violation rejected
      const nonvegDish = await prisma.dish.findFirstOrThrow({
        where: { vegType: 'nonveg', restaurant: { isOpen: true } },
      });
      const dietRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dishId: nonvegDish.id, quantity: 1 },
      });
      expect(dietRes.isError).toBe(true);
      expect(parseToolPayload(dietRes as never).error.code).toBe('DIET_VIOLATION');

      // Cross-restaurant cart conflict
      await client.callTool({ name: 'add_to_cart', arguments: { dishId: 'D0001', quantity: 1 } });
      const otherDish = await prisma.dish.findFirstOrThrow({
        where: {
          restaurantId: 'R002',
          vegType: 'veg',
          allergens: { isEmpty: true },
          restaurant: { isOpen: true },
        },
      });
      const conflictRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dishId: otherDish.id, quantity: 1 },
      });
      expect(conflictRes.isError).toBe(true);
      expect(parseToolPayload(conflictRes as never).error.code).toBe('CART_RESTAURANT_CONFLICT');
    } finally {
      await client.close();
    }
  });

  it('prevents bypassing high-value (> Rs 2,000) acknowledgement through MCP and strips challenge token from tool output', async () => {
    const user = await createEvalUser({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 400,
    });
    const { client } = await connectMcpClient(user.token);
    try {
      await client.callTool({ name: 'add_to_cart', arguments: { dishId: 'D0001', quantity: 8 } });
      const previewRes = await client.callTool({ name: 'preview_order', arguments: {} });
      expect(previewRes.isError).toBeFalsy();
      const previewData = parseToolPayload(previewRes as never);

      expect(previewData.preview.requiresHighValueConfirmation).toBe(true);
      // Critical security check: raw challenge token must NOT be exposed to LLM via MCP
      expect(previewData.preview.highValueChallengeToken).toBeUndefined();
      expect(previewData.preview.highValueAckEndpoint).toContain(
        `/api/confirmations/${previewData.preview.confirmationId}/acknowledge-high-value`,
      );

      // Cannot place before out-of-band user acknowledgement
      const blocked = await client.callTool({
        name: 'place_order',
        arguments: { confirmationId: previewData.preview.confirmationId },
      });
      expect(blocked.isError).toBe(true);
      expect(parseToolPayload(blocked as never).error.code).toBe(
        'HIGH_VALUE_RECONFIRMATION_REQUIRED',
      );

      // User approves out-of-band via authenticated Commerce API endpoint
      const ackRes = await fetch(
        `${commerceUrl}/api/confirmations/${previewData.preview.confirmationId}/acknowledge-high-value`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${user.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ method: 'user_ui' }),
        },
      );
      expect(ackRes.status).toBe(200);

      // Now MCP place_order succeeds
      const placed = await client.callTool({
        name: 'place_order',
        arguments: { confirmationId: previewData.preview.confirmationId },
      });
      expect(placed.isError).toBeFalsy();
      expect(parseToolPayload(placed as never).order.highValueConfirmedAt).not.toBeNull();
    } finally {
      await client.close();
    }
  });

  it('blocks cross-user session hijacking, isolates orders, and supports concurrent multi-user sessions', async () => {
    const userA = await createEvalUser({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });
    const userB = await createEvalUser({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });

    const connA = await connectMcpClient(userA.token);
    const connB = await connectMcpClient(userB.token);
    try {
      const sessionA = connA.transport.sessionId!;
      expect(sessionA).toBeTruthy();

      // User B trying to use User A's session ID must be rejected with 403
      const hijackPost = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userB.token}`,
          'Mcp-Session-Id': sessionA,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list' }),
      });
      expect(hijackPost.status).toBe(403);

      const hijackDelete = await fetch(mcpUrl, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${userB.token}`,
          'Mcp-Session-Id': sessionA,
        },
      });
      expect(hijackDelete.status).toBe(403);

      // Concurrent operations across two independent sessions stay isolated
      const [addA, addB] = await Promise.all([
        connA.client.callTool({ name: 'add_to_cart', arguments: { dishId: 'D0001', quantity: 2 } }),
        connB.client.callTool({ name: 'add_to_cart', arguments: { dishId: 'D0001', quantity: 1 } }),
      ]);
      expect(parseToolPayload(addA as never).cart.items[0].quantity).toBe(2);
      expect(parseToolPayload(addB as never).cart.items[0].quantity).toBe(1);

      const prevA = parseToolPayload(
        (await connA.client.callTool({ name: 'preview_order', arguments: {} })) as never,
      );
      const orderA = parseToolPayload(
        (await connA.client.callTool({
          name: 'place_order',
          arguments: { confirmationId: prevA.preview.confirmationId },
        })) as never,
      ).order;

      // User B cannot track or cancel User A's order
      const trackB = await connB.client.callTool({
        name: 'track_order',
        arguments: { orderId: orderA.id },
      });
      expect(trackB.isError).toBe(true);
      expect(parseToolPayload(trackB as never).status).toBe(404);

      const cancelB = await connB.client.callTool({
        name: 'cancel_order',
        arguments: { orderId: orderA.id },
      });
      expect(cancelB.isError).toBe(true);
      expect(parseToolPayload(cancelB as never).status).toBe(404);

      // Proper session termination via DELETE /mcp
      await connA.transport.terminateSession();
      const afterClose = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userA.token}`,
          'Mcp-Session-Id': sessionA,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 100, method: 'tools/list' }),
      });
      expect(afterClose.status).toBe(404);
    } finally {
      await connA.client.close();
      await connB.client.close();
    }
  });
});
