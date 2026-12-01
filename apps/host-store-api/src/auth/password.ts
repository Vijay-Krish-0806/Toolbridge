/**
 * Password hashing with scrypt (Node built-in). Stored as `scrypt$<salt>$<hash>`.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** Bytes of scrypt output stored per password. */
const KEY_LENGTH = 64;

/**
 * Hashes a password with scrypt, a deliberately slow, memory-hard function built into Node.
 * The salt makes equal passwords produce different hashes. Pass a salt only for repeatable
 * seed data; real sign-ups must use the random default.
 */
export function hashPassword(password: string, salt: string = randomBytes(16).toString('hex')) {
  return `scrypt$${salt}$${scryptSync(password, salt, KEY_LENGTH).toString('hex')}`;
}

/**
 * A real scrypt hash that no password matches in practice, checked when the email is unknown.
 * Without it, "no such user" answers in about 1 ms and "wrong password" only after scrypt has
 * run, so response times would tell an attacker which emails exist (user enumeration). Made once
 * at startup with a fixed salt, so it costs nothing per request.
 */
export const DUMMY_PASSWORD_HASH = hashPassword('no-such-user', 'no-such-user-salt');

/** Constant-time comparison, so response timing does not leak how much of the hash matched. */
export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, salt, expected.length);
  return timingSafeEqual(actual, expected);
}
