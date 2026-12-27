import bcrypt from 'bcryptjs';

// Precomputed valid bcrypt hash used to equalize login timing when an email is not found
const DUMMY_BCRYPT_HASH = '$2a$12$C6UzMDM.H6dfI/f/IKxGhuX.0qX6zJ9zQ2b3L5w2C3cA1N1qH6J2e';

export async function hashPassword(password: string, rounds: number): Promise<string> {
  return bcrypt.hash(password, rounds);
}

export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  if (!hash) {
    await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
    return false;
  }
  return bcrypt.compare(password, hash);
}
