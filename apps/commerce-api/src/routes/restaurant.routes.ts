import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@twiggy/database';
import {
  DietTypeSchema,
  RestaurantIdSchema,
  SupportedCitySchema,
  normalizeAllergensStrict,
} from '@twiggy/validation';
import { AppError, asyncHandler } from '../errors.js';
import {
  getRestaurantDetails,
  getRestaurantMenu,
  searchRestaurants,
} from '../services/discovery.service.js';

function parseOptionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === 'true' || value === true) return true;
  if (value === 'false' || value === false) return false;
  throw new AppError(400, 'VALIDATION_ERROR', `${field} must be 'true' or 'false'.`);
}

function parseOptionalNumber(
  value: unknown,
  field: string,
  opts?: { integer?: boolean; min?: number; max?: number },
): number | undefined {
  if (value === undefined || value === '') return undefined;
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${field} must be a valid number.`);
  }
  if (opts?.integer && !Number.isInteger(num)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${field} must be an integer.`);
  }
  if (opts?.min !== undefined && num < opts.min) {
    throw new AppError(400, 'VALIDATION_ERROR', `${field} must be >= ${opts.min}.`);
  }
  if (opts?.max !== undefined && num > opts.max) {
    throw new AppError(400, 'VALIDATION_ERROR', `${field} must be <= ${opts.max}.`);
  }
  return num;
}

function parseOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseOptionalAllergens(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  const rawList = Array.isArray(value)
    ? value.flatMap((v) => String(v).split(','))
    : String(value).split(',');
  const cleaned = rawList.map((v) => v.trim()).filter(Boolean);
  if (cleaned.length === 0) return [];
  try {
    return normalizeAllergensStrict(cleaned);
  } catch (err) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      err instanceof Error ? err.message : 'Invalid excludeAllergens value.',
    );
  }
}

const OptionalDietSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  DietTypeSchema.optional(),
);

const OptionalCitySchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  SupportedCitySchema.optional(),
);

export function createRestaurantRouter(
  prisma: PrismaClient,
  requireAuth: RequestHandler,
): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth,
    asyncHandler(async (req, res) => {
      const city = OptionalCitySchema.parse(req.query.city);
      const diet = OptionalDietSchema.parse(req.query.diet);
      const limit = parseOptionalNumber(req.query.limit, 'limit', {
        integer: true,
        min: 1,
        max: 50,
      }) ?? 15;

      const result = await searchRestaurants(prisma, req.auth!.userId, {
        query: parseOptionalString(req.query.query ?? req.query.q),
        city,
        cuisine: parseOptionalString(req.query.cuisine),
        diet,
        maxPrice: parseOptionalNumber(req.query.maxPrice, 'maxPrice', { min: 0.01 }),
        maxPriceBand: parseOptionalNumber(req.query.maxPriceBand, 'maxPriceBand', {
          integer: true,
          min: 1,
          max: 4,
        }),
        minRating: parseOptionalNumber(req.query.minRating, 'minRating', { min: 0, max: 5 }),
        onlyOpen: parseOptionalBoolean(req.query.onlyOpen, 'onlyOpen'),
        maxEtaMinutes: parseOptionalNumber(req.query.maxEtaMinutes, 'maxEtaMinutes', {
          integer: true,
          min: 1,
        }),
        limit,
        excludeAllergens: parseOptionalAllergens(req.query.excludeAllergens),
      });

      res.status(200).json(result);
    }),
  );

  router.get(
    '/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const restaurantId = RestaurantIdSchema.parse(req.params.id);
      const requireOpen = parseOptionalBoolean(req.query.requireOpen, 'requireOpen');
      const result = await getRestaurantDetails(prisma, req.auth!.userId, restaurantId, {
        requireOpen,
      });
      res.status(200).json(result);
    }),
  );

  router.get(
    '/:id/menu',
    requireAuth,
    asyncHandler(async (req, res) => {
      const restaurantId = RestaurantIdSchema.parse(req.params.id);
      const diet = OptionalDietSchema.parse(req.query.diet);
      const minSpiceLevel = parseOptionalNumber(req.query.minSpiceLevel, 'minSpiceLevel', {
        integer: true,
        min: 0,
        max: 5,
      });
      const maxSpiceLevel = parseOptionalNumber(req.query.maxSpiceLevel, 'maxSpiceLevel', {
        integer: true,
        min: 0,
        max: 5,
      });
      if (
        minSpiceLevel !== undefined &&
        maxSpiceLevel !== undefined &&
        minSpiceLevel > maxSpiceLevel
      ) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'minSpiceLevel cannot be greater than maxSpiceLevel.',
        );
      }

      const result = await getRestaurantMenu(prisma, req.auth!.userId, {
        restaurantId,
        diet,
        maxPrice: parseOptionalNumber(req.query.maxPrice, 'maxPrice', { min: 0.01 }),
        minSpiceLevel,
        maxSpiceLevel,
        minRating: parseOptionalNumber(req.query.minRating, 'minRating', { min: 0, max: 5 }),
        search: parseOptionalString(req.query.search ?? req.query.q),
        excludeAllergens: parseOptionalAllergens(req.query.excludeAllergens),
        requireOpen: parseOptionalBoolean(req.query.requireOpen, 'requireOpen'),
      });

      res.status(200).json(result);
    }),
  );

  return router;
}
