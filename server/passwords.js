// Password hashing with scrypt (built into Node, memory-hard, no native dependency to install).
//
// Stored format:  scrypt$N$r$p$<salt, base64>$<hash, base64>
// The cost parameters travel with the hash, so they can be raised later without invalidating existing
// passwords: verify() reads them back from the stored string.
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

const N = 16384; // CPU/memory cost (2^14, about 16 MB and a few tens of ms)
const R = 8;
const P = 1;
const KEY_LEN = 64;
const SALT_LEN = 16;

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128; // bounds the work an attacker can make the server do per request

export async function hashPassword(password) {
  const salt = crypto.randomBytes(SALT_LEN);
  const key = await scrypt(password, salt, KEY_LEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/** True only when `password` matches `stored`. Never throws on malformed input: it just answers false. */
export async function verifyPassword(password, stored) {
  try {
    if (typeof password !== 'string' || typeof stored !== 'string') return false;
    const [scheme, n, r, p, salt, hash] = stored.split('$');
    if (scheme !== 'scrypt' || !salt || !hash) return false;
    const expected = Buffer.from(hash, 'base64');
    const key = await scrypt(password, Buffer.from(salt, 'base64'), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    });
    return key.length === expected.length && crypto.timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

// Verified against when the account does not exist (or has no password), so that "no such email" and
// "wrong password" take the same time and cannot be told apart by timing.
let dummy;
export async function burnPasswordCheck(password) {
  dummy ??= await hashPassword('not-a-real-password');
  await verifyPassword(password, dummy);
}
