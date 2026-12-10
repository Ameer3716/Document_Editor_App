// Session tokens: signed, expiring, stateless.
//
//   v1.<base64url {sub, iat, exp}>.<HMAC-SHA256 signature>
//
// The token only proves "this user id was signed by this server before `exp`". It is stored in an
// HttpOnly cookie (http/session.js), never in JavaScript-readable storage. Nothing is kept server-side.
import crypto from 'node:crypto';

export const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;

/** @param {{ secret: string, now?: () => number }} deps `now` is injectable so tests control the clock. */
export function createTokens({ secret, now = () => Date.now() }) {
  const sign = (data) => crypto.createHmac('sha256', secret).update(data).digest('base64url');

  function issue(userId) {
    const iat = Math.floor(now() / 1000);
    const payload = Buffer.from(JSON.stringify({ sub: userId, iat, exp: iat + TOKEN_TTL_SECONDS })).toString('base64url');
    return `v1.${payload}.${sign(`v1.${payload}`)}`;
  }

  /** Returns the user id, or null for anything forged, malformed or expired. Constant-time signature check. */
  function verify(token) {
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

  return { issue, verify };
}
