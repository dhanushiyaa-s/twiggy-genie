import type { IncomingMessage, ServerResponse } from 'node:http';
import { prisma } from '@twiggy/database';
import { createApp } from '../apps/commerce-api/dist/app.js';

// Reuse Express app across warm Vercel serverless invocations.
const app = createApp({ prisma });

/**
 * Vercel Serverless handler for Twiggy Commerce API.
 * Strips the `/commerce` prefix so both `/commerce/api/*` (same-origin UI)
 * and `/api/*` (direct API / POST /api/eval/token) route identically.
 */
export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.url && req.url.startsWith('/commerce')) {
    const stripped = req.url.slice('/commerce'.length);
    req.url = stripped.startsWith('/') ? stripped : `/${stripped}`;
  }
  return app(req as never, res as never);
}
