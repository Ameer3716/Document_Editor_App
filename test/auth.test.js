// Authentication: password hashing, session tokens, registration, login, lockout, demo accounts.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createApp } from '../server/app.js';
import { createAuth, TOKEN_TTL_SECONDS, MAX_FAILED_LOGINS } from '../server/auth.js';
import { createDb } from '../server/db.js';
import { hashPassword, verifyPassword } from '../server/passwords.js';
import { seedIfEmpty } from '../server/seed.js';

// ---- password hashing -----------------------------------------------------------------------
test('passwords: hashed with scrypt, salted, verifiable, and never stored in the clear', async () => {
  const a = await hashPassword('correct horse battery');
  const b = await hashPassword('correct horse battery');
  assert.match(a, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.notEqual(a, b, 'a fresh random salt per password');
  assert.ok(!a.includes('correct horse'));
  assert.equal(await verifyPassword('correct horse battery', a), true);
  assert.equal(await verifyPassword('correct horse batterz', a), false);
  assert.equal(await verifyPassword('', a), false);
});

test('passwords: malformed stored values and inputs answer false instead of throwing', async () => {
  for (const stored of [null, undefined, '', 'plaintext', 'scrypt$', 'scrypt$x$y$z$AA$BB', 'bcrypt$1$2$3$AA$BB', 'scrypt$16384$8$1$$']) {
    assert.equal(await verifyPassword('anything', stored), false, String(stored));
  }
  assert.equal(await verifyPassword(undefined, await hashPassword('x1234567')), false);
});

// ---- session tokens -------------------------------------------------------------------------
const SECRET = 'unit-test-secret';
const forge = (obj, secret = SECRET) => {
  const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `v1.${payload}.${crypto.createHmac('sha256', secret).update(`v1.${payload}`).digest('base64url')}`;
};

test('tokens: round trip, expiry, tampering, wrong secret, legacy format', () => {
  let clock = 1_800_000_000_000; // ms
  const auth = createAuth({ secret: SECRET, db: {}, now: () => clock });
  const token = auth.issueToken('u-123');
  assert.equal(auth.verifyToken(token), 'u-123');

  clock += (TOKEN_TTL_SECONDS - 1) * 1000;
  assert.equal(auth.verifyToken(token), 'u-123', 'still valid just before it expires');
  clock += 2000;
  assert.equal(auth.verifyToken(token), null, 'rejected once expired');

  clock = 1_800_000_000_000;
  const [v, payload, sig] = token.split('.');
  const evil = Buffer.from(JSON.stringify({ sub: 'u-alice', iat: 0, exp: 9_999_999_999 })).toString('base64url');
  assert.equal(auth.verifyToken(`${v}.${evil}.${sig}`), null, 'payload swapped, signature kept');
  assert.equal(auth.verifyToken(`${v}.${payload}.${sig.slice(0, -2)}AA`), null, 'signature altered');
  assert.equal(createAuth({ secret: 'another-secret', db: {}, now: () => clock }).verifyToken(token), null, 'different secret');

  // correctly signed but structurally wrong
  assert.equal(auth.verifyToken(forge({ sub: 'u-1' })), null, 'no expiry');
  assert.equal(auth.verifyToken(forge({ exp: 9_999_999_999 })), null, 'no subject');
  assert.equal(auth.verifyToken(forge({ sub: 42, exp: 9_999_999_999 })), null, 'subject not a string');
  assert.equal(auth.verifyToken(forge({ sub: 'u-1', exp: 9_999_999_999 })), 'u-1', 'sanity: a well-formed forged-with-our-key token is valid');

  for (const bad of [null, undefined, 42, '', 'a.b', 'a.b.c.d', 'v2.x.y', 'u-alice.signature', `${v}..${sig}`]) {
    assert.equal(auth.verifyToken(bad), null, String(bad));
  }
});

// ---- HTTP: accounts -------------------------------------------------------------------------
async function start(options = {}) {
  const db = await createDb({ memory: true });
  await seedIfEmpty(db);
  const app = createApp({ db, sessionSecret: SECRET, ...options });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { token, json } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(json !== undefined && { 'content-type': 'application/json' }) },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
  return { db, call, close: async () => { await new Promise((r) => server.close(r)); await db.close(); } };
}

let s;
before(async () => {
  s = await start();
});
after(async () => {
  await s.close();
});

const PW = 'a-decent-password';

test('register: creates an account that can use the API, and stores only a hash', async () => {
  const r = await s.call('POST', '/api/auth/register', { json: { name: 'Dana Diaz', email: 'dana@example.org', password: PW } });
  assert.equal(r.status, 201);
  assert.deepEqual(Object.keys(r.body.user).sort(), ['email', 'id', 'name']);
  assert.match(r.body.user.id, /^u-/);
  assert.equal(r.headers.get('cache-control'), 'no-store');

  const me = await s.call('GET', '/api/me', { token: r.body.token });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, 'dana@example.org');

  const { rows } = await s.db.query("select password_hash, is_demo from users where email = 'dana@example.org'");
  assert.match(rows[0].password_hash, /^scrypt\$/);
  assert.ok(!rows[0].password_hash.includes(PW));
  assert.equal(rows[0].is_demo, false);
  assert.ok(!JSON.stringify(r.body).includes('scrypt'), 'the hash never leaves the server');
});

test('register: normalises email and name, and refuses duplicates in any letter case', async () => {
  const r = await s.call('POST', '/api/auth/register', { json: { name: '  Ann\u0000   Lee ', email: '  Ann.Lee@Example.ORG ', password: PW } });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.name, 'Ann Lee');
  assert.equal(r.body.user.email, 'ann.lee@example.org');
  const dup = await s.call('POST', '/api/auth/register', { json: { name: 'Other', email: 'ANN.LEE@example.org', password: PW } });
  assert.equal(dup.status, 409);
  const demo = await s.call('POST', '/api/auth/register', { json: { name: 'Fake Alice', email: 'alice@example.com', password: PW } });
  assert.equal(demo.status, 409, 'a demo account cannot be re-registered with a password');
});

test('register: validates name, email and password', async () => {
  const bad = async (json, re) => {
    const r = await s.call('POST', '/api/auth/register', { json });
    assert.equal(r.status, 400, JSON.stringify(json));
    assert.match(r.body.error, re);
  };
  await bad({ email: 'x@y.org', password: PW }, /name/i);
  await bad({ name: '   ', email: 'x@y.org', password: PW }, /name/i);
  await bad({ name: 'N'.repeat(81), email: 'x@y.org', password: PW }, /too long/i);
  for (const email of ['', 'plain', 'a@b', 'a b@c.d', '@c.d', 'a@.d']) await bad({ name: 'X', email, password: PW }, /email/i);
  await bad({ name: 'X', email: 'x@y.org', password: 'short' }, /at least 8/);
  await bad({ name: 'X', email: 'x@y.org', password: 12345678 }, /at least 8/);
  await bad({ name: 'X', email: 'x@y.org' }, /at least 8/);
  await bad({ name: 'X', email: 'x@y.org', password: 'p'.repeat(129) }, /at most 128/);
  assert.equal((await s.call('POST', '/api/auth/register', { json: { name: 'X', email: 'edge@y.org', password: 'p'.repeat(128) } })).status, 201);
});

test('login: right password signs in; wrong password and unknown email are indistinguishable', async () => {
  await s.call('POST', '/api/auth/register', { json: { name: 'Eli Evans', email: 'eli@example.org', password: PW } });
  const ok = await s.call('POST', '/api/auth/login', { json: { email: ' ELI@example.org ', password: PW } });
  assert.equal(ok.status, 200);
  assert.equal((await s.call('GET', '/api/me', { token: ok.body.token })).body.user.name, 'Eli Evans');

  const wrong = await s.call('POST', '/api/auth/login', { json: { email: 'eli@example.org', password: 'not-the-password' } });
  const unknown = await s.call('POST', '/api/auth/login', { json: { email: 'nobody@example.org', password: 'not-the-password' } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.body.error, unknown.body.error);
  assert.equal((await s.call('POST', '/api/auth/login', { json: { email: 'eli@example.org', password: '' } })).status, 400);
  assert.equal((await s.call('POST', '/api/auth/login', { json: {} })).status, 400);
  assert.equal((await s.call('POST', '/api/auth/login', { json: { email: 'eli@example.org', password: 'p'.repeat(5000) } })).status, 401);
});

test('login: demo accounts have no password, so the password form can never sign in to them', async () => {
  for (const password of ['password', 'alice', 'demo', PW, 'x'.repeat(20)]) {
    assert.equal((await s.call('POST', '/api/auth/login', { json: { email: 'alice@example.com', password } })).status, 401);
  }
});

test('login: five wrong passwords lock the account for a while; success resets the counter', async () => {
  await s.call('POST', '/api/auth/register', { json: { name: 'Fay Fox', email: 'fay@example.org', password: PW } });
  const attempt = (password) => s.call('POST', '/api/auth/login', { json: { email: 'fay@example.org', password } });
  for (let i = 1; i < MAX_FAILED_LOGINS; i++) assert.equal((await attempt('wrong-' + i)).status, 401, `attempt ${i}`);
  assert.equal((await attempt('wrong-5')).status, 401, 'the attempt that trips the lock is still a plain 401');

  const locked = await attempt('wrong-6');
  assert.equal(locked.status, 429);
  assert.match(locked.body.error, /Too many failed attempts.*minute/);
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
  assert.equal((await attempt(PW)).status, 429, 'even the correct password is refused while locked');

  await s.db.query("update users set locked_until = now() - interval '1 second' where email = 'fay@example.org'");
  assert.equal((await attempt(PW)).status, 200, 'works again once the lock has passed');
  const { rows } = await s.db.query("select failed_logins, locked_until from users where email = 'fay@example.org'");
  assert.deepEqual([rows[0].failed_logins, rows[0].locked_until], [0, null], 'counter reset by the successful login');
});

test('login: old failures do not count against you (the window slides)', async () => {
  await s.call('POST', '/api/auth/register', { json: { name: 'Gus Gray', email: 'gus@example.org', password: PW } });
  await s.db.query("update users set failed_logins = 4, last_failed_at = now() - interval '16 minutes' where email = 'gus@example.org'");
  const wrong = await s.call('POST', '/api/auth/login', { json: { email: 'gus@example.org', password: 'nope-nope' } });
  assert.equal(wrong.status, 401);
  const { rows } = await s.db.query("select failed_logins, locked_until from users where email = 'gus@example.org'");
  assert.deepEqual([rows[0].failed_logins, rows[0].locked_until], [1, null], 'counted as a first failure, not a fifth');
});

test('sessions: a token for a user that no longer exists is refused', async () => {
  const r = await s.call('POST', '/api/auth/register', { json: { name: 'Hal Hill', email: 'hal@example.org', password: PW } });
  assert.equal((await s.call('GET', '/api/me', { token: r.body.token })).status, 200);
  await s.db.query("delete from users where email = 'hal@example.org'");
  assert.equal((await s.call('GET', '/api/me', { token: r.body.token })).status, 401);
});

test('demo accounts: listed and enterable by one click, but only the seeded users', async () => {
  const list = await s.call('GET', '/api/auth/users');
  assert.deepEqual(list.body.users.map((u) => u.email), ['alice@example.com', 'bob@example.com', 'carol@example.com']);
  assert.ok(!JSON.stringify(list.body).includes('dana@example.org'), 'real accounts are never listed');

  const alice = await s.call('POST', '/api/auth/demo', { json: { email: 'alice@example.com' } });
  assert.equal(alice.status, 200);
  assert.equal((await s.call('GET', '/api/me', { token: alice.body.token })).body.user.id, 'u-alice');
  assert.equal((await s.call('POST', '/api/auth/demo', { json: { email: 'dana@example.org' } })).status, 404, 'a real account cannot be entered this way');
  assert.equal((await s.call('POST', '/api/auth/demo', { json: {} })).status, 404);
});

test('deployment switches: demo entry and sign-up can each be turned off', async () => {
  const locked = await start({ demoLogin: false, signUp: false });
  try {
    const cfg = (await locked.call('GET', '/api/config')).body;
    assert.equal(cfg.demoLogin, false);
    assert.equal(cfg.signUp, false);
    assert.equal((await locked.call('GET', '/api/auth/users')).status, 404);
    assert.equal((await locked.call('POST', '/api/auth/demo', { json: { email: 'alice@example.com' } })).status, 404);
    assert.equal((await locked.call('POST', '/api/auth/register', { json: { name: 'X', email: 'x@y.org', password: PW } })).status, 403);
    assert.equal((await locked.call('POST', '/api/auth/login', { json: { email: 'alice@example.com', password: PW } })).status, 401);
  } finally {
    await locked.close();
  }
  const open = (await s.call('GET', '/api/config')).body;
  assert.equal(open.demoLogin, true);
  assert.equal(open.signUp, true);
});
