import { randomUUID } from 'node:crypto';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import type { CommerceApiConfig } from '../config.js';
import { AppError } from '../errors.js';

export interface AccessTokenClaims {
  sub: string;
  jti: string;
  typ: 'access';
  isEvalUser: boolean;
  iss: string;
  iat: number;
  exp: number;
}

export interface TokenRevocationStore {
  revoke(jti: string, expiresAtMs: number): void;
  isRevoked(jti: string, nowMs?: number): boolean;
  size(): number;
}

/**
 * In-memory revocation store with lazy TTL pruning.
 * Sufficient for single-instance local/eval runtime without altering DB migrations.
 * In multi-replica production deployments, swap this interface for Redis or a DB table.
 */
export class InMemoryTokenRevocationStore implements TokenRevocationStore {
  private readonly revoked = new Map<string, number>();

  private prune(nowMs: number): void {
    for (const [jti, expMs] of this.revoked.entries()) {
      if (expMs <= nowMs) {
        this.revoked.delete(jti);
      }
    }
  }

  revoke(jti: string, expiresAtMs: number): void {
    const nowMs = Date.now();
    this.prune(nowMs);
    if (expiresAtMs > nowMs) {
      this.revoked.set(jti, expiresAtMs);
    }
  }

  isRevoked(jti: string, nowMs = Date.now()): boolean {
    const expMs = this.revoked.get(jti);
    if (expMs === undefined) return false;
    if (expMs <= nowMs) {
      this.revoked.delete(jti);
      return false;
    }
    return true;
  }

  size(): number {
    this.prune(Date.now());
    return this.revoked.size;
  }
}

export function signAccessToken(
  payload: { userId: string; isEvalUser: boolean; ttlSeconds?: number },
  config: Pick<CommerceApiConfig, 'jwtSecret' | 'jwtIssuer' | 'accessTokenTtlSeconds' | 'evalTokenTtlSeconds'>,
): { token: string; jti: string; expiresAt: Date } {
  const jti = randomUUID();
  const ttlSeconds =
    payload.ttlSeconds ??
    (payload.isEvalUser ? config.evalTokenTtlSeconds : config.accessTokenTtlSeconds);

  const token = jwt.sign(
    {
      typ: 'access',
      isEvalUser: payload.isEvalUser,
    },
    config.jwtSecret,
    {
      algorithm: 'HS256',
      subject: payload.userId,
      jwtid: jti,
      issuer: config.jwtIssuer,
      expiresIn: ttlSeconds,
    },
  );

  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
  return { token, jti, expiresAt };
}

export function verifyAccessToken(
  token: string,
  config: Pick<CommerceApiConfig, 'jwtSecret' | 'jwtIssuer'>,
  revocationStore: TokenRevocationStore,
): AccessTokenClaims {
  let decoded: string | JwtPayload;
  try {
    decoded = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
      issuer: config.jwtIssuer,
    });
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Authentication token has expired.');
    }
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid authentication token.');
  }

  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.jti !== 'string' ||
    decoded.typ !== 'access' ||
    typeof decoded.exp !== 'number' ||
    typeof decoded.iat !== 'number' ||
    typeof decoded.iss !== 'string'
  ) {
    throw new AppError(401, 'INVALID_TOKEN', 'Authentication token payload is malformed.');
  }

  if (revocationStore.isRevoked(decoded.jti)) {
    throw new AppError(401, 'TOKEN_REVOKED', 'Authentication token has been revoked.');
  }

  return {
    sub: decoded.sub,
    jti: decoded.jti,
    typ: 'access',
    isEvalUser: Boolean(decoded.isEvalUser),
    iss: decoded.iss,
    iat: decoded.iat,
    exp: decoded.exp,
  };
}
