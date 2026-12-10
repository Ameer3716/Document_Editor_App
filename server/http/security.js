// Cross-cutting HTTP protections, each a small middleware (Chain of Responsibility, the Express way).
import { HttpError } from '../errors.js';
import { isSecure } from './session.js';

// `default-src 'self'` blocks inline scripts and third-party code, so injected markup cannot run.
// Keep in step with the header in vercel.json, which covers the static files Vercel serves itself.
export const CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

export function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': CSP,
  });
  if (isSecure(req)) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
}

/** Answers are per-user: never let a shared cache keep them. */
export function noStore(_req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF defence in depth, on top of the SameSite=Strict cookie. A state-changing request must come from
 * this site:
 *   - a browser always sends Origin on such requests; it has to equal this server's own origin
 *     (or one listed in `trustedOrigins`), otherwise 403;
 *   - if Origin is missing, a browser's Sec-Fetch-Site header, when present, must say same-origin;
 *   - no Origin and no Sec-Fetch-Site means a non-browser client (curl, a script). It carries no ambient
 *     cookie of someone else, so there is no CSRF to defend against.
 * No CORS headers are sent either, so other sites cannot read responses or make credentialed JSON calls.
 */
export function originGuard({ trustedOrigins = [] } = {}) {
  const trusted = new Set(trustedOrigins);
  return (req, _res, next) => {
    if (!UNSAFE.has(req.method)) return next();
    const origin = req.get('origin');
    if (origin) {
      const own = `${isSecure(req) ? 'https' : 'http'}://${req.get('host')}`;
      if (origin === own || trusted.has(origin)) return next();
      return next(new HttpError(403, 'Cross-site request blocked.'));
    }
    const site = req.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none') return next(new HttpError(403, 'Cross-site request blocked.'));
    next();
  };
}
