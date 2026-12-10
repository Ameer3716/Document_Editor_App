// Session-cookie hardening, CSRF defences and SQL-injection resistance.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { createDb } from '../server/db.js';
import { seedIfEmpty } from '../server/seed.js';
import { send } from './helpers/client.js';

let db, server, base, alice;
const call = (method, path, opts) => send(base, method, path, opts);
const as = (token) => ({
  get: (p) => call('GET', p, { token }),
  post: (p, json) => call('POST', p, { token, json }),
  patch: (p, json) => call('PATCH', p, { token, json }),
  del: (p) => call('DELETE', p),
});

before(async () => {
  db = await createDb({ memory: true });
  await seedIfEmpty(db);
  server = await new Promise((resolve) => {
    const s = createApp({ db, sessionSecret: 'test-secret' }).listen(0, () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
  alice = (await call('POST', '/api/auth/demo', { json: { email: 'alice@example.com' } })).cookie;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.close();
});

// ---- the session cookie (XSS: the token is out of reach of page scripts) ------------------------
test('session cookie: HttpOnly, SameSite=Strict, 7-day lifetime, and the token is never in a body', async () => {
  const r = await call('POST', '/api/auth/demo', { json: { email: 'bob@example.com' } });
  const [cookie] = r.headers.getSetCookie();
  assert.match(cookie, /^cd_session=v1\./);
  for (const part of ['HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=604800']) assert.ok(cookie.includes(part), `${part} in ${cookie}`);
  assert.ok(!cookie.includes('Secure'), 'plain http (local dev) cannot carry a Secure cookie');
  assert.ok(!JSON.stringify(r.body).includes('v1.'), 'the response body has no token');

  const register = await call('POST', '/api/auth/register', { json: { name: 'Ida', email: 'ida@example.org', password: 'a-decent-password' } });
  assert.ok(register.headers.getSetCookie()[0].includes('HttpOnly'));
  assert.ok(!JSON.stringify(register.body).includes('v1.'));
});

test('session cookie over HTTPS: Secure, host-bound __Host- name, HSTS', async () => {
  const origin = base.replace('http:', 'https:');
  const r = await call('POST', '/api/auth/demo', { json: { email: 'bob@example.com' }, headers: { 'x-forwarded-proto': 'https', origin } });
  const [cookie] = r.headers.getSetCookie();
  assert.match(cookie, /^__Host-cd_session=v1\./);
  assert.ok(cookie.includes('Secure') && cookie.includes('HttpOnly') && cookie.includes('SameSite=Strict') && cookie.includes('Path=/'));
  assert.ok(!/domain=/i.test(cookie), '__Host- cookies must not set Domain');
  assert.match(r.headers.get('strict-transport-security'), /max-age=\d+/);
  const me = await call('GET', '/api/me', { token: r.cookie, headers: { 'x-forwarded-proto': 'https' } });
  assert.equal(me.status, 200);
  assert.equal((await call('GET', '/api/me', { token: r.cookie })).status, 401, 'the https cookie is not accepted on a plain-http request');
});

test('only the cookie authenticates: a bearer header is ignored', async () => {
  const value = alice.split('=')[1];
  assert.equal((await call('GET', '/api/me', { headers: { authorization: `Bearer ${value}` } })).status, 401);
  assert.equal((await call('GET', '/api/me', { token: alice })).status, 200);
});

test('logout clears the cookie', async () => {
  const r = await call('POST', '/api/auth/logout', { token: alice });
  assert.equal(r.status, 204);
  const [cleared] = r.headers.getSetCookie();
  assert.match(cleared, /^cd_session=;/);
  assert.match(cleared, /Expires=Thu, 01 Jan 1970/);
  assert.equal(r.cookie, null);
});

// ---- CSRF ---------------------------------------------------------------------------------------
test('CSRF: a state-changing request from another origin is refused even with a valid cookie', async () => {
  const before = (await as(alice).get('/api/documents')).body.owned.length;
  const evil = { origin: 'https://evil.example' };
  for (const [method, path, json] of [
    ['POST', '/api/documents', { title: 'forged' }],
    ['PATCH', '/api/documents/d-welcome', { title: 'defaced', version: 1 }],
    ['DELETE', '/api/documents/d-plan'],
    ['POST', '/api/documents/d-welcome/shares', { email: 'bob@example.com', role: 'manager' }],
    ['POST', '/api/auth/logout'],
  ]) {
    const r = await call(method, path, { token: alice, json, headers: evil });
    assert.equal(r.status, 403, `${method} ${path}`);
    assert.match(r.body.error, /Cross-site/);
  }
  assert.equal((await call('POST', '/api/documents', { token: alice, json: {}, headers: { origin: 'null' } })).status, 403, 'opaque origins are refused');
  assert.equal((await call('POST', '/api/documents', { token: alice, json: {}, headers: { origin: null, 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await call('POST', '/api/documents', { token: alice, json: {}, headers: { origin: null, 'sec-fetch-site': 'same-site' } })).status, 403, 'a sibling subdomain is not this site');
  const list = (await as(alice).get('/api/documents')).body;
  assert.equal(list.owned.length, before, 'nothing was created, changed or deleted');
  assert.ok(list.owned.some((d) => d.id === 'd-plan' && d.title === 'Q1 planning notes'));
});

test('CSRF: same-origin browser requests and cookie-less API clients still work; reads are never blocked', async () => {
  assert.equal((await call('POST', '/api/documents', { token: alice, json: { title: 'ok' }, headers: { origin: base } })).status, 201);
  assert.equal((await call('POST', '/api/documents', { token: alice, json: {}, headers: { origin: null, 'sec-fetch-site': 'same-origin' } })).status, 201);
  assert.equal((await call('GET', '/api/documents', { token: alice, headers: { origin: 'https://evil.example' } })).status, 200);
});

// ---- SQL injection --------------------------------------------------------------------------------
const PAYLOADS = [
  "' OR '1'='1",
  "alice@example.com'--",
  "'; DROP TABLE users; --",
  "x' UNION SELECT password_hash FROM users --",
  '" OR ""="',
  '1; DELETE FROM documents',
  "Robert'); DROP TABLE documents;--",
];
const counts = async () =>
  (await db.query('select (select count(*)::int from users) as u, (select count(*)::int from documents) as d, (select count(*)::int from shares) as s')).rows[0];

test('SQL injection: hostile input in every field is data, never SQL', async () => {
  const me = (await call('POST', '/api/auth/demo', { json: { email: 'alice@example.com' } })).cookie;
  const start = await counts();

  for (const p of PAYLOADS) {
    // sign-in and sign-up: no bypass, no server error
    for (const json of [{ email: p, password: p }, { email: 'alice@example.com', password: p }, { email: p, password: 'a-decent-password' }]) {
      const r = await call('POST', '/api/auth/login', { json });
      assert.ok([400, 401, 429].includes(r.status), `login ${p}: ${r.status}`); // 429 = the lockout kicking in
      assert.equal(r.cookie, null);
    }
    assert.equal((await call('POST', '/api/auth/demo', { json: { email: p } })).status, 404);

    // ids in the URL, share targets, titles and content
    const enc = encodeURIComponent(p);
    assert.equal((await as(me).get(`/api/documents/${enc}`)).status, 404);
    assert.equal((await call('PATCH', `/api/documents/${enc}`, { token: me, json: { title: 't', version: 1 } })).status, 404);
    assert.equal((await call('DELETE', `/api/documents/${enc}`, { token: me })).status, 404);
    assert.equal((await call('DELETE', `/api/documents/d-welcome/shares/${enc}`, { token: me })).status, 200);
    assert.equal((await as(me).post('/api/documents/d-welcome/shares', { email: p, role: 'viewer' })).status, 404);
    assert.equal((await as(me).post('/api/documents/d-welcome/shares', { email: 'bob@example.com', role: p })).status, 400);
    assert.equal((await as(me).post('/api/documents/d-welcome/shares', { email: 'bob@example.com', role: 'editor', expiresInDays: p })).status, 400);
  }
  assert.deepEqual(await counts(), start, 'no row was added, changed or removed by any of that');

  // Sign-up with hostile text: refused as an invalid email, or (when it still looks like an address)
  // stored exactly as typed. Either way nothing is executed.
  for (const p of PAYLOADS) {
    const r = await call('POST', '/api/auth/register', { json: { name: p, email: p, password: 'a-decent-password' } });
    assert.ok([201, 400].includes(r.status), `register ${p}: ${r.status}`);
    if (r.status === 201) {
      assert.equal((await db.query('select email from users where id = $1', [r.body.user.id])).rows[0].email, p.trim().toLowerCase());
    }
  }
  assert.ok((await db.query("select to_regclass('public.users') as u, to_regclass('public.documents') as d")).rows[0].u);

  // Stored verbatim (an apostrophe in a name is normal), which shows the value was bound, not spliced in.
  const odd = await call('POST', '/api/auth/register', { json: { name: "Robert'); DROP TABLE users;--", email: "o'brien@example.org", password: 'a-decent-password' } });
  assert.equal(odd.status, 201);
  const row = (await db.query("select name, email from users where email = $1", ["o'brien@example.org"])).rows[0];
  assert.deepEqual(row, { name: "Robert'); DROP TABLE users;--", email: "o'brien@example.org" });
  const doc = (await as(me).post('/api/documents', { title: "'; DROP TABLE documents; --" })).body.document;
  assert.equal((await as(me).get(`/api/documents/${doc.id}`)).body.document.title, "'; DROP TABLE documents; --");
});

test('SQL injection: no SQL text is ever built from values (static guard over all server code)', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) files.push(p);
    }
  };
  walk(path.join(root, 'server'));
  files.push(path.join(root, 'api', 'index.js'));

  // These identifiers hold fixed SQL: constants in repositories/documents.js, the schema statements,
  // and the (sql, params) pass-through of the driver wrapper. Everything else must pass a literal.
  const FIXED = new Set(['ACCESS', 'LIST', 'sql', 'statement']);
  let checked = 0;
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const rel = path.relative(root, file);
    for (const m of src.matchAll(/`([^`]*)`/g)) {
      if (/^\s*(select|insert|update|delete|with|create|alter|drop|do)\b/i.test(m[1])) {
        checked++;
        assert.ok(!m[1].includes('${'), `${rel}: SQL template literal interpolates a value:\n${m[1].slice(0, 120)}`);
      }
    }
    for (const m of src.matchAll(/\bquery\(\s*([^\s)])([A-Za-z_]*)/g)) {
      const first = m[1] + m[2];
      const literal = /['"`]/.test(m[1]);
      assert.ok(literal || FIXED.has(first), `${rel}: query() must be given a SQL literal or a fixed constant, got "${first}"`);
    }
  }
  assert.ok(checked > 25, `expected to inspect the SQL statements, saw ${checked}`);
});
