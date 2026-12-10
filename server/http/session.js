// The session cookie: how the signed token travels between browser and server.
//
//   HttpOnly     JavaScript cannot read it, so an XSS bug cannot steal the session.
//   SameSite=Strict  the browser never sends it on a request started from another site (CSRF defence).
//   Secure       sent over HTTPS only (switched on automatically when the request arrived over HTTPS).
//   __Host- name on HTTPS the cookie is bound to this exact host and path "/", so a sibling subdomain
//                cannot plant a cookie of the same name. Needs Secure, so plain-http local dev uses a plain name.
//   Max-Age      the same 7 days as the token itself.
//
// No cookie-parser dependency: one cookie is read, so a few lines are enough.
import { TOKEN_TTL_SECONDS } from '../tokens.js';
import { HttpError } from '../errors.js';

const PLAIN = 'cd_session';
const HOST_BOUND = '__Host-cd_session';

/** Did this request reach us over HTTPS? (Vercel terminates TLS and tells us in X-Forwarded-Proto.) */
export const isSecure = (req) => req.secure || (req.get('x-forwarded-proto') ?? '').split(',')[0].trim() === 'https';

const nameFor = (req) => (isSecure(req) ? HOST_BOUND : PLAIN);
const attributes = (req) => ({ httpOnly: true, sameSite: 'strict', secure: isSecure(req), path: '/' });

export function setSessionCookie(req, res, token) {
  res.cookie(nameFor(req), token, { ...attributes(req), maxAge: TOKEN_TTL_SECONDS * 1000 });
}

export function clearSessionCookie(req, res) {
  res.clearCookie(nameFor(req), attributes(req));
}

export function readSessionToken(req) {
  const header = req.get('cookie');
  if (!header) return null;
  const wanted = nameFor(req);
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === wanted) return part.slice(i + 1).trim() || null;
  }
  return null;
}

/** Express middleware factory: resolves req.user from the cookie or answers 401. */
export function createRequireUser(auth) {
  return async (req, _res, next) => {
    const user = await auth.authenticate(readSessionToken(req));
    if (!user) throw new HttpError(401, 'Please sign in.');
    req.user = user;
    next();
  };
}
