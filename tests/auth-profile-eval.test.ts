import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../apps/commerce-api/src/app.js';
import type { CommerceApiConfig } from '../apps/commerce-api/src/config.js';
import { InMemoryTokenRevocationStore } from '../apps/commerce-api/src/security/tokens.js';
import { disconnectDatabase, prisma } from '../packages/database/src/index.js';

const TEST_SECRET = randomBytes(32).toString('hex');

const testConfig: CommerceApiConfig = {
  port: 4000,
  jwtSecret: TEST_SECRET,
  jwtIssuer: 'twiggy-commerce-api-test',
  accessTokenTtlSeconds: 3600,
  evalTokenTtlSeconds: 1800,
  confirmationTtlMinutes: 10,
  bcryptRounds: 10, // Fast enough for tests while still exercising real bcrypt hashing
  corsOrigin: true,
  nodeEnv: 'test',
};

const revocationStore = new InMemoryTokenRevocationStore();
const app = createApp({ prisma, config: testConfig, revocationStore });

const createdUserIds: string[] = [];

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

function trackUserId(id: string): void {
  createdUserIds.push(id);
}

function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomUUID()}@example.test`;
}

describe('Phase 5: Authentication, User Profiles & Evaluation Token API (live PostgreSQL)', () => {
  it('registers a user, hashes password with bcrypt, never returns passwordHash, and rejects duplicate email', async () => {
    const email = uniqueEmail('signup');
    const plainPassword = 'StrongPassword!123';

    const res = await request(app).post('/api/auth/register').send({
      email,
      password: plainPassword,
      name: 'Test User',
      address: '100 MG Road, Indiranagar',
      city: 'Bengaluru',
      lat: 12.9716,
      lng: 77.5946,
      diet: 'veg',
      allergens: ['peanuts', 'tree nuts'],
      defaultBudget: 500,
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      email: email.toLowerCase(),
      name: 'Test User',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut', 'tree_nut'],
      defaultBudget: 500,
      isEvalUser: false,
    });
    expect(res.body.user).not.toHaveProperty('passwordHash');
    expect(res.body.user).not.toHaveProperty('password_hash');

    trackUserId(res.body.user.id);

    // Verify stored hash in PostgreSQL is real bcrypt and NOT plaintext
    const dbRow = await prisma.user.findUnique({
      where: { id: res.body.user.id },
      select: { passwordHash: true },
    });
    expect(dbRow?.passwordHash).toBeTruthy();
    expect(dbRow?.passwordHash).not.toBe(plainPassword);
    expect(dbRow?.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(await bcrypt.compare(plainPassword, dbRow!.passwordHash!)).toBe(true);

    // Duplicate email rejected with 409
    const dup = await request(app).post('/api/auth/register').send({
      email,
      password: plainPassword,
      name: 'Duplicate',
      address: '100 MG Road',
      city: 'Bengaluru',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('logs in with valid credentials and rejects incorrect password or unknown email', async () => {
    const email = uniqueEmail('login');
    const plainPassword = 'CorrectPassword!456';

    const reg = await request(app).post('/api/auth/register').send({
      email,
      password: plainPassword,
      name: 'Login User',
      address: '12 Park Street',
      city: 'Delhi',
      diet: 'eggetarian',
      allergens: [],
    });
    expect(reg.status).toBe(201);
    trackUserId(reg.body.user.id);

    const ok = await request(app).post('/api/auth/login').send({ email, password: plainPassword });
    expect(ok.status).toBe(200);
    expect(typeof ok.body.token).toBe('string');
    expect(ok.body.user.email).toBe(email.toLowerCase());
    expect(ok.body.user).not.toHaveProperty('passwordHash');

    const badPass = await request(app).post('/api/auth/login').send({ email, password: 'WrongPassword!' });
    expect(badPass.status).toBe(401);
    expect(badPass.body.error.code).toBe('INVALID_CREDENTIALS');

    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: uniqueEmail('missing'), password: plainPassword });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects unauthenticated, malformed, tampered, and expired tokens', async () => {
    expect((await request(app).get('/api/profile')).status).toBe(401);
    expect((await request(app).get('/api/profile').set('Authorization', 'Basic abc')).status).toBe(401);
    expect(
      (await request(app).get('/api/profile').set('Authorization', 'Bearer not-a-real-jwt')).status,
    ).toBe(401);

    const expiredToken = jwt.sign(
      { typ: 'access', isEvalUser: false },
      testConfig.jwtSecret,
      {
        algorithm: 'HS256',
        subject: randomUUID(),
        jwtid: randomUUID(),
        issuer: testConfig.jwtIssuer,
        expiresIn: -10,
      },
    );
    const expRes = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expRes.status).toBe(401);
    expect(expRes.body.error.code).toBe('TOKEN_EXPIRED');

    const wrongSecretToken = jwt.sign(
      { typ: 'access', isEvalUser: false },
      'another-secret-that-is-definitely-wrong',
      {
        algorithm: 'HS256',
        subject: randomUUID(),
        jwtid: randomUUID(),
        issuer: testConfig.jwtIssuer,
        expiresIn: 600,
      },
    );
    const badSig = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${wrongSecretToken}`);
    expect(badSig.status).toBe(401);
    expect(badSig.body.error.code).toBe('INVALID_TOKEN');
  });

  it('revokes tokens on logout and blocks subsequent requests with the revoked token', async () => {
    const email = uniqueEmail('logout');
    const reg = await request(app).post('/api/auth/register').send({
      email,
      password: 'LogoutPassword!789',
      name: 'Logout User',
      address: '45 Jubilee Hills',
      city: 'Hyderabad',
    });
    expect(reg.status).toBe(201);
    trackUserId(reg.body.user.id);

    const token = reg.body.token as string;
    const before = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${token}`);
    expect(before.status).toBe(200);

    const logout = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${token}`);
    expect(logout.status).toBe(200);

    const after = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${token}`);
    expect(after.status).toBe(401);
    expect(after.body.error.code).toBe('TOKEN_REVOKED');
  });

  it('retrieves and updates user profile with strict validation including lat/lng pairing', async () => {
    const email = uniqueEmail('profile');
    const reg = await request(app).post('/api/auth/register').send({
      email,
      password: 'ProfilePassword!123',
      name: 'Profile User',
      address: '10 Marine Drive',
      city: 'Mumbai',
      diet: 'veg',
      allergens: [],
    });
    expect(reg.status).toBe(201);
    trackUserId(reg.body.user.id);
    const token = reg.body.token as string;

    // Invalid: updating lat without lng
    const halfCoord = await request(app)
      .patch('/api/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ lat: 19.076 });
    expect(halfCoord.status).toBe(400);
    expect(halfCoord.body.error.code).toBe('VALIDATION_ERROR');

    // Invalid: empty update
    const empty = await request(app)
      .patch('/api/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(empty.status).toBe(400);

    // Valid update with allergen normalization & all four diet support (jain)
    const updated = await request(app)
      .patch('/api/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({
        diet: 'jain',
        allergens: ['peanuts', 'dairy'],
        city: 'Pune',
        address: '88 FC Road',
        lat: 18.5204,
        lng: 73.8567,
        defaultBudget: 650,
      });
    expect(updated.status).toBe(200);
    expect(updated.body.user).toMatchObject({
      diet: 'jain',
      allergens: ['dairy', 'peanut'],
      city: 'Pune',
      address: '88 FC Road',
      lat: 18.5204,
      lng: 73.8567,
      defaultBudget: 650,
    });
    expect(updated.body.user).not.toHaveProperty('passwordHash');
  });

  it('creates isolated fresh eval users via POST /api/eval/token with exact { token } response', async () => {
    const res1 = await request(app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Bengaluru',
      budget: 500,
    });
    const res2 = await request(app).post('/api/eval/token').send({
      diet: 'jain',
      allergens: ['gluten'],
      city: 'Mumbai',
      budget: 350,
    });

    expect(res1.status).toBe(201);
    expect(Object.keys(res1.body)).toEqual(['token']);
    expect(res2.status).toBe(201);
    expect(Object.keys(res2.body)).toEqual(['token']);
    expect(res1.body.token).not.toBe(res2.body.token);

    const prof1 = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${res1.body.token}`);
    const prof2 = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${res2.body.token}`);

    expect(prof1.status).toBe(200);
    expect(prof2.status).toBe(200);
    trackUserId(prof1.body.user.id);
    trackUserId(prof2.body.user.id);

    // Strictly separate eval users with nullable address/lat/lng supported
    expect(prof1.body.user.id).not.toBe(prof2.body.user.id);
    expect(prof1.body.user).toMatchObject({
      email: null,
      address: null,
      lat: null,
      lng: null,
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      defaultBudget: 500,
      isEvalUser: true,
    });
    expect(prof2.body.user).toMatchObject({
      email: null,
      address: null,
      lat: null,
      lng: null,
      city: 'Mumbai',
      diet: 'jain',
      allergens: ['gluten'],
      defaultBudget: 350,
      isEvalUser: true,
    });

    // Supports all 4 diets (eggetarian/nonveg) with mandatory budget
    const res3 = await request(app).post('/api/eval/token').send({
      diet: 'nonveg',
      allergens: [],
      city: 'Chennai',
      budget: 800,
    });
    expect(res3.status).toBe(201);
    const prof3 = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${res3.body.token}`);
    expect(prof3.status).toBe(200);
    trackUserId(prof3.body.user.id);
    expect(prof3.body.user.defaultBudget).toBe(800);
  });

  it('rejects invalid POST /api/eval/token payloads strictly', async () => {
    const missingBudget = await request(app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
    });
    expect(missingBudget.status).toBe(400);

    const badDiet = await request(app).post('/api/eval/token').send({
      diet: 'vegan',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });
    expect(badDiet.status).toBe(400);

    const badCity = await request(app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: [],
      city: 'Kolkata',
      budget: 500,
    });
    expect(badCity.status).toBe(400);

    const badAllergen = await request(app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: ['sesame'],
      city: 'Bengaluru',
      budget: 500,
    });
    expect(badAllergen.status).toBe(400);

    const badBudget = await request(app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: -100,
    });
    expect(badBudget.status).toBe(400);

    const floatBudget = await request(app).post('/api/eval/token').send({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500.5,
    });
    expect(floatBudget.status).toBe(400);
  });
});
