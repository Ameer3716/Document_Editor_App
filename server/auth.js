// Authentication: who is making this request?
// (Authorization, "what may they do?", lives in permissions.js and the routes.)
//
//  - Accounts: email + password. Passwords are stored only as scrypt hashes (passwords.js).
//  - Sessions: a signed, expiring bearer token. It carries the user id and an expiry, is signed with
//    HMAC-SHA256 using SESSION_SECRET, and is checked in constant time. Nothing is stored server-side.
//  - Abuse limits: an account locks for a few minutes after repeated wrong passwords, and an unknown
//    email costs the same time as a wrong password, so neither gives an attacker a free oracle.
//  - Demo accounts: the seeded users have no password. They can be entered with one click when the
//    deployment allows it (DEMO_LOGIN), and that endpoint can only ever sign in those seeded users,
//    never a real account.
//
// Deliberately not built (see ARCHITECTURE.md): email verification, password reset, MFA, per-IP rate
// limiting. They need an email service or shared state that a free, zero-config deployment lacks.
import crypto from 'node:crypto';
import { HttpError } from './errors.js';
import { hashPassword, verifyPassword, burnPasswordCheck, PASSWORD_MIN, PASSWORD_MAX } from './passwords.js';

export const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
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

export function createAuth({ secret, db, now = () => Date.now() }) {
  const sign = (data) => crypto.createHmac('sha256', secret).update(data).digest('base64url');

  function issueToken(userId) {
    const iat = Math.floor(now() / 1000);
    const payload = Buffer.from(JSON.stringify({ sub: userId, iat, exp: iat + TOKEN_TTL_SECONDS })).toString('base64url');
    return `v1.${payload}.${sign(`v1.${payload}`)}`;
  }

  /** Returns the user id, or null for anything forged, malformed or expired. */
  function verifyToken(token) {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== 'v1') return null;
    const given = Buffer.from(parts[2]);
    const expected = Buffer.from(sign(`v1.${parts[1]}`));
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    try {
      const { sub, exp } = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
      if (typeof sub !== 'string' || !Number.isFinite(exp) || exp <= now() / 1000) return null;
      return sub;
    } catch {
      return null;
    }
  }

  /** Express middleware: resolves req.user or answers 401. */
  async function requireUser(req, res, next) {
    const header = req.get('authorization') || '';
    const userId = header.startsWith('Bearer ') ? verifyToken(header.slice(7)) : null;
    if (!userId) return res.status(401).json({ error: 'Please sign in.' });
    const { rows } = await db.query('select id, email, name from users where id = $1', [userId]);
    if (!rows[0]) return res.status(401).json({ error: 'Please sign in.' });
    req.user = rows[0];
    next();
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

    const id = `u-${crypto.randomUUID()}`;
    const { rows } = await db.query(
      `insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)
       on conflict (email) do nothing returning id, name, email`,
      [id, cleanedEmail, cleanedName, await hashPassword(password)],
    );
    if (!rows[0]) throw new HttpError(409, 'An account with that email already exists. Try signing in.');
    return { token: issueToken(rows[0].id), user: rows[0] };
  }

  async function login({ email, password }) {
    const cleanedEmail = normalizeEmail(email);
    if (!cleanedEmail || typeof password !== 'string' || !password) {
      throw new HttpError(400, 'Enter your email and password.');
    }
    if (password.length > PASSWORD_MAX) throw new HttpError(401, BAD_CREDENTIALS);

    const { rows } = await db.query(
      `select id, email, name, password_hash, failed_logins, locked_until,
              (locked_until is not null and locked_until > now()) as locked,
              coalesce(extract(epoch from (locked_until - now()))::int, 0) as lock_seconds
         from users where email = $1`,
      [cleanedEmail],
    );
    const user = rows[0];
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
      const { rows: counted } = await db.query(
        `update users
            set failed_logins = case when last_failed_at is null or last_failed_at < now() - make_interval(mins => $2)
                                     then 1 else failed_logins + 1 end,
                last_failed_at = now()
          where id = $1
        returning failed_logins`,
        [user.id, FAILURE_WINDOW_MINUTES],
      );
      if (counted[0].failed_logins >= MAX_FAILED_LOGINS) {
        await db.query('update users set locked_until = now() + make_interval(mins => $2) where id = $1', [user.id, LOCK_MINUTES]);
      }
      throw new HttpError(401, BAD_CREDENTIALS);
    }

    if (user.failed_logins > 0 || user.locked_until) {
      await db.query('update users set failed_logins = 0, last_failed_at = null, locked_until = null where id = $1', [user.id]);
    }
    return { token: issueToken(user.id), user: { id: user.id, name: user.name, email: user.email } };
  }

  /** One-click sign-in for the seeded demo users only. */
  async function demoLogin(email) {
    const { rows } = await db.query('select id, name, email from users where email = $1 and is_demo', [normalizeEmail(email)]);
    if (!rows[0]) throw new HttpError(404, 'No such demo account.');
    return { token: issueToken(rows[0].id), user: rows[0] };
  }

  async function listDemoUsers() {
    const { rows } = await db.query('select id, name, email from users where is_demo order by name');
    return rows;
  }

  return { issueToken, verifyToken, requireUser, register, login, demoLogin, listDemoUsers };
}
