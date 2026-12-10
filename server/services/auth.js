// Authentication use cases: who is making this request?
// (Authorization, "what may they do?", lives in permissions.js and services/access.js.)
//
//  - Accounts: email + password. Passwords are stored only as scrypt hashes (passwords.js).
//  - Sessions: a signed, expiring token (tokens.js) that the HTTP layer keeps in an HttpOnly cookie.
//  - Abuse limits: an account locks for a few minutes after repeated wrong passwords, and an unknown
//    email costs the same time as a wrong password, so neither gives an attacker a free oracle.
//  - Demo accounts: the seeded users have no password. They can be entered with one click when the
//    deployment allows it (DEMO_LOGIN), and that entry can only ever sign in those seeded users.
//
// Deliberately not built (see ARCHITECTURE.md): email verification, password reset, MFA, per-IP rate
// limiting. They need an email service or shared state that a free, zero-config deployment lacks.
import crypto from 'node:crypto';
import { HttpError } from '../errors.js';
import { hashPassword, verifyPassword, burnPasswordCheck, PASSWORD_MIN, PASSWORD_MAX } from '../passwords.js';

export const MAX_FAILED_LOGINS = 5; // wrong passwords in a row before the account locks...
export const FAILURE_WINDOW_MINUTES = 15; // ...counted only while failures keep arriving within this window
export const LOCK_MINUTES = 5;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BAD_CREDENTIALS = 'Incorrect email or password.';

export const normalizeEmail = (v) => String(v ?? '').trim().toLowerCase();

function cleanName(v) {
  // eslint-disable-next-line no-control-regex
  return String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** @param {{ users: ReturnType<typeof import('../repositories/users.js').createUserRepository>, tokens: ReturnType<typeof import('../tokens.js').createTokens> }} deps */
export function createAuthService({ users, tokens }) {
  // Every sign-in path returns { token, user }; the HTTP layer puts the token in a cookie.
  const session = (user) => ({ token: tokens.issue(user.id), user: { id: user.id, name: user.name, email: user.email } });

  /** Resolves a session token to the current user, or null (forged, expired, or the user was deleted). */
  async function authenticate(token) {
    const userId = tokens.verify(token);
    return userId ? users.findById(userId) : null;
  }

  async function register({ name, email, password }) {
    const cleanedName = cleanName(name);
    const cleanedEmail = normalizeEmail(email);
    if (!cleanedName) throw new HttpError(400, 'Enter your name.');
    if (cleanedName.length > 80) throw new HttpError(400, 'Name is too long (max 80 characters).');
    if (cleanedEmail.length > 254 || !EMAIL_RE.test(cleanedEmail)) throw new HttpError(400, 'Enter a valid email address.');
    if (typeof password !== 'string' || password.length < PASSWORD_MIN) {
      throw new HttpError(400, `Password must be at least ${PASSWORD_MIN} characters.`);
    }
    if (password.length > PASSWORD_MAX) throw new HttpError(400, `Password must be at most ${PASSWORD_MAX} characters.`);

    const user = await users.create({
      id: `u-${crypto.randomUUID()}`,
      email: cleanedEmail,
      name: cleanedName,
      passwordHash: await hashPassword(password),
    });
    if (!user) throw new HttpError(409, 'An account with that email already exists. Try signing in.');
    return session(user);
  }

  async function login({ email, password }) {
    const cleanedEmail = normalizeEmail(email);
    if (!cleanedEmail || typeof password !== 'string' || !password) {
      throw new HttpError(400, 'Enter your email and password.');
    }
    if (password.length > PASSWORD_MAX) throw new HttpError(401, BAD_CREDENTIALS);

    const user = await users.findCredentials(cleanedEmail);
    if (!user) {
      await burnPasswordCheck(password);
      throw new HttpError(401, BAD_CREDENTIALS);
    }
    if (user.locked) {
      const minutes = Math.max(1, Math.ceil(user.lock_seconds / 60));
      throw new HttpError(429, `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, {
        'Retry-After': String(Math.max(1, user.lock_seconds)),
      });
    }

    let ok = false;
    if (user.password_hash) ok = await verifyPassword(password, user.password_hash);
    else await burnPasswordCheck(password); // demo accounts have no password: they can only use the demo entry
    if (!ok) {
      const failures = await users.recordFailedLogin(user.id, FAILURE_WINDOW_MINUTES);
      if (failures >= MAX_FAILED_LOGINS) await users.lock(user.id, LOCK_MINUTES);
      throw new HttpError(401, BAD_CREDENTIALS);
    }

    if (user.failed_logins > 0 || user.locked_until) await users.clearFailures(user.id);
    return session(user);
  }

  /** One-click sign-in for the seeded demo users only. */
  async function demoLogin(email) {
    const user = await users.findDemoByEmail(normalizeEmail(email));
    if (!user) throw new HttpError(404, 'No such demo account.');
    return session(user);
  }

  const listDemoUsers = () => users.listDemo();

  return { authenticate, register, login, demoLogin, listDemoUsers };
}
