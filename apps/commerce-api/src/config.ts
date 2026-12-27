export interface CommerceApiConfig {
  port: number;
  jwtSecret: string;
  jwtIssuer: string;
  accessTokenTtlSeconds: number;
  evalTokenTtlSeconds: number;
  confirmationTtlMinutes: number;
  bcryptRounds: number;
  corsOrigin: string | true;
  nodeEnv: string;
}

const DEFAULT_ISSUER = 'twiggy-commerce-api';

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer; received "${raw}".`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CommerceApiConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const jwtSecret = env.JWT_SECRET?.trim() ?? '';

  if (jwtSecret.length < 16) {
    throw new Error(
      'JWT_SECRET must be set and at least 16 characters long. Never use a hardcoded fallback.',
    );
  }
  if (nodeEnv === 'production' && jwtSecret.toLowerCase().includes('replace-with')) {
    throw new Error('JWT_SECRET must not use the .env.example placeholder in production.');
  }

  const bcryptRounds = parsePositiveInt(env.BCRYPT_ROUNDS, 12, 'BCRYPT_ROUNDS');
  if (bcryptRounds < 10 && nodeEnv === 'production') {
    throw new Error('BCRYPT_ROUNDS must be at least 10 in production.');
  }

  return {
    port: parsePositiveInt(env.COMMERCE_API_PORT ?? env.PORT, 4000, 'PORT'),
    jwtSecret,
    jwtIssuer: env.JWT_ISSUER?.trim() || DEFAULT_ISSUER,
    accessTokenTtlSeconds: parsePositiveInt(
      env.JWT_EXPIRES_IN_SECONDS,
      60 * 60 * 24,
      'JWT_EXPIRES_IN_SECONDS',
    ),
    evalTokenTtlSeconds: parsePositiveInt(
      env.EVAL_TOKEN_EXPIRES_IN_SECONDS,
      60 * 60 * 2,
      'EVAL_TOKEN_EXPIRES_IN_SECONDS',
    ),
    confirmationTtlMinutes: parsePositiveInt(
      env.CONFIRMATION_TTL_MINUTES,
      10,
      'CONFIRMATION_TTL_MINUTES',
    ),
    bcryptRounds,
    corsOrigin: env.CORS_ORIGIN?.trim() || true,
    nodeEnv,
  };
}
