// A tiny stand-in for a browser, for the API tests. Sessions travel in an HttpOnly cookie, so a test
// signs in, keeps the cookie it was given (`r.cookie`), and passes it back as `token` on later calls.
// Like a real browser it also sends the Origin header on state-changing requests.

/** The "name=value" pair of the session cookie in a response, or null (also null when it was cleared). */
export const sessionCookie = (headers) =>
  headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .find((c) => /^(__Host-)?cd_session=./.test(c)) ?? null;

export async function send(base, method, path, { token, json, form, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.cookie = token;
  if (method !== 'GET' && method !== 'HEAD' && !('origin' in h)) h.origin = base;
  if (h.origin === null) delete h.origin; // pass origin: null to send no Origin header at all
  let body;
  if (json !== undefined) {
    h['content-type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }
  const res = await fetch(base + path, { method, headers: h, body });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers, cookie: sessionCookie(res.headers) };
}
