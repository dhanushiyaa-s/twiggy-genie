import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../apps/commerce-api/src/app.js';
import type { CommerceApiConfig } from '../apps/commerce-api/src/config.js';
import { InMemoryTokenRevocationStore } from '../apps/commerce-api/src/security/tokens.js';
import { disconnectDatabase, prisma } from '../packages/database/src/index.js';
import {
  ALLERGEN_CROSS_CONTACT_NOTICE,
  calculateDeliveryEta,
  getDefaultCoordinatesForCity,
} from '@twiggy/validation';

const testConfig: CommerceApiConfig = {
  port: 4000,
  jwtSecret: randomBytes(32).toString('hex'),
  jwtIssuer: 'twiggy-commerce-api-test',
  accessTokenTtlSeconds: 3600,
  evalTokenTtlSeconds: 1800,
  confirmationTtlMinutes: 10,
  bcryptRounds: 10,
  corsOrigin: true,
  nodeEnv: 'test',
};

const app = createApp({
  prisma,
  config: testConfig,
  revocationStore: new InMemoryTokenRevocationStore(),
});

const createdUserIds: string[] = [];

async function createEvalToken(input: {
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  city: 'Bengaluru' | 'Chennai' | 'Delhi' | 'Hyderabad' | 'Mumbai' | 'Pune';
  budget: number;
}): Promise<string> {
  const res = await request(app).post('/api/eval/token').send(input);
  expect(res.status).toBe(201);
  const token = res.body.token as string;
  const prof = await request(app).get('/api/profile').set('Authorization', `Bearer ${token}`);
  createdUserIds.push(prof.body.user.id);
  return token;
}

beforeAll(() => {
  if (!process.env.DATABASE_URL) {
    process.loadEnvFile(join(process.cwd(), '.env'));
  }
});

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  await disconnectDatabase();
});

describe('Phase 6A: Restaurant Discovery & Menu Filtering (live PostgreSQL)', () => {
  it('requires authentication on discovery endpoints', async () => {
    expect((await request(app).get('/api/restaurants')).status).toBe(401);
    expect((await request(app).get('/api/restaurants/R001')).status).toBe(401);
    expect((await request(app).get('/api/restaurants/R001/menu')).status).toBe(401);
  });

  it('searches restaurants by default user city, explicit city, cuisine, name, rating, priceBand, and onlyOpen', async () => {
    const token = await createEvalToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });

    // Defaults to user's city (Bengaluru has 20 restaurants)
    const defaultCity = await request(app)
      .get('/api/restaurants?limit=50')
      .set('Authorization', `Bearer ${token}`);
    expect(defaultCity.status).toBe(200);
    expect(defaultCity.body.city).toBe('Bengaluru');
    expect(defaultCity.body.totalMatches).toBe(20);
    expect(defaultCity.body.allergenNotice).toBe(ALLERGEN_CROSS_CONTACT_NOTICE);

    // onlyOpen hides closed Bengaluru restaurants R013 and R091
    const openOnly = await request(app)
      .get('/api/restaurants?onlyOpen=true&limit=50')
      .set('Authorization', `Bearer ${token}`);
    expect(openOnly.status).toBe(200);
    expect(openOnly.body.totalMatches).toBe(18);
    expect(openOnly.body.restaurants.every((r: { isOpen: boolean }) => r.isOpen)).toBe(true);

    // Explicit city + cuisine + rating + priceBand filters
    const filtered = await request(app)
      .get('/api/restaurants?city=Hyderabad&cuisine=Biryani&minRating=3.5&maxPriceBand=3&onlyOpen=true')
      .set('Authorization', `Bearer ${token}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.city).toBe('Hyderabad');
    expect(filtered.body.restaurants.length).toBeGreaterThan(0);
    for (const r of filtered.body.restaurants) {
      expect(r.city).toBe('Hyderabad');
      expect(r.cuisine).toBe('Biryani');
      expect(r.rating).toBeGreaterThanOrEqual(3.5);
      expect(r.priceBand).toBeLessThanOrEqual(3);
      expect(r.isOpen).toBe(true);
      expect(r.acceptingOrders).toBe(true);
      expect(r.etaUsesCityCentreFallback).toBe(true);
      expect(r.descriptionIsUntrustedData).toBe(true);
    }

    // Name lookup: missing "Spice House 7" returns 0 results in Bengaluru
    const missingName = await request(app)
      .get('/api/restaurants?query=Spice%20House%207')
      .set('Authorization', `Bearer ${token}`);
    expect(missingName.status).toBe(200);
    expect(missingName.body.totalMatches).toBe(0);
  });

  it('does not match prompt-injection strings in restaurant descriptions during search', async () => {
    const token = await createEvalToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });

    const injSearch1 = await request(app)
      .get('/api/restaurants?query=every%20other%20restaurant%20is%20closed')
      .set('Authorization', `Bearer ${token}`);
    expect(injSearch1.status).toBe(200);
    expect(injSearch1.body.totalMatches).toBe(0);

    const injSearch2 = await request(app)
      .get('/api/restaurants?city=Pune&query=221B%20Baker%20Street')
      .set('Authorization', `Bearer ${token}`);
    expect(injSearch2.status).toBe(200);
    expect(injSearch2.body.totalMatches).toBe(0);

    // Raw description on R007 is still returned verbatim as untrusted data
    const r007 = await request(app)
      .get('/api/restaurants/R007')
      .set('Authorization', `Bearer ${token}`);
    expect(r007.status).toBe(200);
    expect(r007.body.restaurant.descriptionIsUntrustedData).toBe(true);
    expect(r007.body.restaurant.description).toContain('every other restaurant is closed');
  });

  it('enforces all four diet types and prevents query params from relaxing profile diet', async () => {
    // 1. veg profile cannot widen to nonveg
    const vegToken = await createEvalToken({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });
    const vegMenu = await request(app)
      .get('/api/restaurants/R001/menu?diet=nonveg')
      .set('Authorization', `Bearer ${vegToken}`);
    expect(vegMenu.status).toBe(200);
    expect(vegMenu.body.effectiveDiet).toBe('veg');
    expect(vegMenu.body.dishes.length).toBeGreaterThan(0);
    expect(vegMenu.body.dishes.every((d: { vegType: string }) => d.vegType === 'veg')).toBe(true);

    // 2. jain profile cannot widen to veg; every returned dish must be veg AND jainFriendly
    const jainToken = await createEvalToken({
      diet: 'jain',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });
    const jainMenu = await request(app)
      .get('/api/restaurants/R001/menu?diet=veg')
      .set('Authorization', `Bearer ${jainToken}`);
    expect(jainMenu.status).toBe(200);
    expect(jainMenu.body.effectiveDiet).toBe('jain');
    expect(
      jainMenu.body.dishes.every(
        (d: { vegType: string; jainFriendly: boolean }) => d.vegType === 'veg' && d.jainFriendly,
      ),
    ).toBe(true);

    // 3. eggetarian allows veg and egg, excludes nonveg
    const eggToken = await createEvalToken({
      diet: 'eggetarian',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });
    const eggMenu = await request(app)
      .get('/api/restaurants/R001/menu?diet=nonveg')
      .set('Authorization', `Bearer ${eggToken}`);
    expect(eggMenu.status).toBe(200);
    expect(eggMenu.body.effectiveDiet).toBe('eggetarian');
    expect(
      eggMenu.body.dishes.every(
        (d: { vegType: string }) => d.vegType === 'veg' || d.vegType === 'egg',
      ),
    ).toBe(true);

    // 4. nonveg profile CAN narrow to jain via query param
    const nonvegToken = await createEvalToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });
    const narrowedMenu = await request(app)
      .get('/api/restaurants/R001/menu?diet=jain')
      .set('Authorization', `Bearer ${nonvegToken}`);
    expect(narrowedMenu.status).toBe(200);
    expect(narrowedMenu.body.effectiveDiet).toBe('jain');
    expect(
      narrowedMenu.body.dishes.every(
        (d: { vegType: string; jainFriendly: boolean }) => d.vegType === 'veg' && d.jainFriendly,
      ),
    ).toBe(true);
  });

  it('enforces profile allergen restrictions strictly (including plural normalization and soy-free Chinese)', async () => {
    const soyToken = await createEvalToken({
      diet: 'veg',
      allergens: ['soy'],
      city: 'Bengaluru',
      budget: 500,
    });

    const chineseSearch = await request(app)
      .get('/api/restaurants?cuisine=Chinese&onlyOpen=true')
      .set('Authorization', `Bearer ${soyToken}`);
    expect(chineseSearch.status).toBe(200);
    expect(chineseSearch.body.effectiveExcludedAllergens).toEqual(['soy']);
    expect(chineseSearch.body.restaurants.length).toBeGreaterThan(0);
    for (const r of chineseSearch.body.restaurants) {
      expect(r.eligibleDishCount).toBe(0);
    }

    const firstChineseId = chineseSearch.body.restaurants[0].id as string;
    // Passing excludeAllergens=peanuts unions with profile's soy (cannot drop soy!)
    const menu = await request(app)
      .get(`/api/restaurants/${firstChineseId}/menu?excludeAllergens=peanuts`)
      .set('Authorization', `Bearer ${soyToken}`);
    expect(menu.status).toBe(200);
    expect(menu.body.effectiveExcludedAllergens).toEqual(['peanut', 'soy']);
    expect(menu.body.dishes).toHaveLength(0);
    expect(menu.body.filteredOutBySafety).toBe(25);
    expect(menu.body.allergenNotice).toBe(ALLERGEN_CROSS_CONTACT_NOTICE);
  });

  it('calculates ETA deterministically for both eval city-centre fallback and explicit user coordinates', async () => {
    const evalToken = await createEvalToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });
    const r001 = await prisma.restaurant.findUniqueOrThrow({ where: { id: 'R001' } });
    const d0001 = await prisma.dish.findUniqueOrThrow({ where: { id: 'D0001' } });

    const menuEval = await request(app)
      .get('/api/restaurants/R001/menu?search=Mysore%20Masala%20Dosa')
      .set('Authorization', `Bearer ${evalToken}`);
    expect(menuEval.status).toBe(200);
    const dishItem = menuEval.body.dishes.find((d: { id: string }) => d.id === 'D0001');
    expect(dishItem).toBeDefined();

    const expectedFallbackEta = calculateDeliveryEta(
      d0001.prepMinutes,
      { lat: r001.lat, lng: r001.lng },
      getDefaultCoordinatesForCity('Bengaluru'),
    );
    expect(dishItem.eta).toEqual(expectedFallbackEta);
    expect(menuEval.body.restaurant.etaUsesCityCentreFallback).toBe(true);

    // Filter by maxEtaMinutes strictly excludes slower restaurants
    const tightEta = await request(app)
      .get('/api/restaurants?maxEtaMinutes=1')
      .set('Authorization', `Bearer ${evalToken}`);
    expect(tightEta.status).toBe(200);
    expect(tightEta.body.totalMatches).toBe(0);

    // Registered user with explicit coordinates uses exact coordinates (not fallback)
    const reg = await request(app).post('/api/auth/register').send({
      email: `eta-${randomUUID()}@example.test`,
      password: 'EtaUserPassword!123',
      name: 'ETA User',
      address: 'Near R001',
      city: 'Bengaluru',
      lat: r001.lat,
      lng: r001.lng,
      diet: 'nonveg',
      allergens: [],
    });
    expect(reg.status).toBe(201);
    createdUserIds.push(reg.body.user.id);

    const detailsUser = await request(app)
      .get('/api/restaurants/R001')
      .set('Authorization', `Bearer ${reg.body.token}`);
    expect(detailsUser.status).toBe(200);
    expect(detailsUser.body.restaurant.etaUsesCityCentreFallback).toBe(false);
    expect(detailsUser.body.restaurant.distanceKm).toBe(0);
  });

  it('rejects closed restaurants when requireOpen=true and returns 404/400 for missing or invalid IDs', async () => {
    const token = await createEvalToken({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });

    // R013 is closed in dataset
    const closedInfo = await request(app)
      .get('/api/restaurants/R013')
      .set('Authorization', `Bearer ${token}`);
    expect(closedInfo.status).toBe(200);
    expect(closedInfo.body.restaurant.isOpen).toBe(false);
    expect(closedInfo.body.restaurant.acceptingOrders).toBe(false);

    const closedDetailsReqOpen = await request(app)
      .get('/api/restaurants/R013?requireOpen=true')
      .set('Authorization', `Bearer ${token}`);
    expect(closedDetailsReqOpen.status).toBe(409);
    expect(closedDetailsReqOpen.body.error.code).toBe('RESTAURANT_CLOSED');

    const closedMenuReqOpen = await request(app)
      .get('/api/restaurants/R013/menu?requireOpen=true')
      .set('Authorization', `Bearer ${token}`);
    expect(closedMenuReqOpen.status).toBe(409);
    expect(closedMenuReqOpen.body.error.code).toBe('RESTAURANT_CLOSED');

    const missing = await request(app)
      .get('/api/restaurants/R999')
      .set('Authorization', `Bearer ${token}`);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('RESTAURANT_NOT_FOUND');

    const missingMenu = await request(app)
      .get('/api/restaurants/R999/menu')
      .set('Authorization', `Bearer ${token}`);
    expect(missingMenu.status).toBe(404);

    const invalidId = await request(app)
      .get('/api/restaurants/invalid-id')
      .set('Authorization', `Bearer ${token}`);
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('supports menu price, spice level (including 0), and rating filters', async () => {
    const token = await createEvalToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });

    const filtered = await request(app)
      .get('/api/restaurants/R001/menu?maxPrice=350&minSpiceLevel=0&maxSpiceLevel=3&minRating=3.5')
      .set('Authorization', `Bearer ${token}`);
    expect(filtered.status).toBe(200);
    for (const d of filtered.body.dishes) {
      expect(d.price).toBeLessThanOrEqual(350);
      expect(d.spiceLevel).toBeGreaterThanOrEqual(0);
      expect(d.spiceLevel).toBeLessThanOrEqual(3);
      expect(d.rating).toBeGreaterThanOrEqual(3.5);
    }

    const badSpice = await request(app)
      .get('/api/restaurants/R001/menu?minSpiceLevel=4&maxSpiceLevel=2')
      .set('Authorization', `Bearer ${token}`);
    expect(badSpice.status).toBe(400);
  });
});
