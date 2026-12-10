// Exercises the production code path: the real `pg` driver talking the Postgres wire protocol, and the
// Vercel serverless entry point (api/index.js). PGlite is served over a TCP socket so no Postgres
// install or Docker is needed. Locally this stands in for Supabase; it does not replace a smoke test
// against the real deployment.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createDb, poolConfig } from '../server/db.js';
import { seedIfEmpty } from '../server/seed.js';

let lite, socketServer, url, apiServer, base;
let handler;

const call = async (method, path, { token, json } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(json && { 'content-type': 'application/json' }) },
    body: json && JSON.stringify(json),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

before(async () => {
  lite = new PGlite();
  await lite.waitReady;
  socketServer = new PGLiteSocketServer({ db: lite, port: 0, host: '127.0.0.1', maxConnections: 5 });
  await socketServer.start();
  url = `postgres://postgres:postgres@${socketServer.getServerConn()}/postgres`;

  ({ default: handler } = await import('../api/index.js'));
  apiServer = http.createServer((req, res) => handler(req, res));
  await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${apiServer.address().port}`;
});

after(async () => {
  await new Promise((resolve) => apiServer.close(resolve));
  await socketServer.stop();
  await lite.close();
});

test('poolConfig: TLS for remote hosts, none for localhost, sslmode stripped, one connection on Vercel', () => {
  const supabase = poolConfig('postgresql://postgres.abc:pw@aws-0-eu-west-1.pooler.supabase.com:6543/postgres?sslmode=require');
  assert.deepEqual(supabase.ssl, { rejectUnauthorized: false });
  assert.ok(!supabase.connectionString.includes('sslmode'));
  assert.equal(poolConfig('postgres://u:p@localhost:5432/db').ssl, false);
  assert.equal(poolConfig('postgres://u:p@127.0.0.1:5432/db').ssl, false);
  assert.equal(poolConfig('postgres://u:p@db.example.com/db?sslmode=disable').ssl, false);

  const before = process.env.VERCEL;
  process.env.VERCEL = '1';
  assert.equal(poolConfig('postgres://u:p@h/db').max, 1);
  if (before === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = before;
});

test('serverless entry point answers with a clear error until it is configured', async () => {
  delete process.env.DATABASE_URL;
  delete process.env.SESSION_SECRET;
  const res = await call('GET', '/api/health');
  assert.equal(res.status, 500);
  assert.match(res.body.error, /DATABASE_URL and SESSION_SECRET/);
});

test('pg driver: schema (with row level security) is created and seeding is idempotent', async () => {
  const db = await createDb({ url });
  try {
    assert.equal(await seedIfEmpty(db), true);
    assert.equal(await seedIfEmpty(db), false); // second run sees data and does nothing
    const rls = await db.query(
      "select relname, relrowsecurity from pg_class where relname in ('users','documents','shares') order by relname",
    );
    assert.equal(rls.rows.length, 3);
    assert.ok(rls.rows.every((r) => r.relrowsecurity === true), JSON.stringify(rls.rows));
    // concurrent cold starts both "seeding" must not fail or duplicate anything
    await db.query('delete from shares');
    await db.query('delete from documents');
    await db.query('delete from users');
    await Promise.all([seedIfEmpty(db), seedIfEmpty(db)]);
    const n = await db.query('select (select count(*)::int from users) as u, (select count(*)::int from documents) as d, (select count(*)::int from shares) as s');
    assert.deepEqual(n.rows[0], { u: 3, d: 3, s: 3 });
  } finally {
    await db.close();
  }
});

test('Vercel handler on the real pg driver: sign in, edit, share, permissions', async () => {
  process.env.DATABASE_URL = url;
  process.env.SESSION_SECRET = 'test-secret';

  const login = async (name) => (await call('POST', '/api/auth/login', { json: { email: `${name}@example.com` } })).body.token;
  const [alice, bob, carol] = await Promise.all([login('alice'), login('bob'), login('carol')]);
  assert.ok(alice && bob && carol);

  const list = (await call('GET', '/api/documents', { token: alice })).body;
  assert.deepEqual(list.owned.map((d) => d.title).sort(), ['Q1 planning notes', 'Welcome to Collab Docs']);

  // create + edit + reopen (timestamps, integers and text all round-trip through pg)
  const created = (await call('POST', '/api/documents', { token: alice, json: {} })).body.document;
  const saved = await call('PATCH', `/api/documents/${created.id}`, {
    token: alice,
    json: { title: 'Via pg', content: '<p>hello <strong>world</strong></p>', version: created.version },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.document.version, 2);
  assert.ok(!Number.isNaN(Date.parse(saved.body.document.updatedAt)));

  // sharing and the permission matrix
  assert.equal((await call('GET', `/api/documents/${created.id}`, { token: bob })).status, 404);
  assert.equal((await call('POST', `/api/documents/${created.id}/shares`, { token: alice, json: { email: 'bob@example.com', role: 'viewer' } })).status, 201);
  assert.equal((await call('PATCH', `/api/documents/${created.id}`, { token: bob, json: { content: '<p>x</p>', version: 2 } })).status, 403);
  await call('POST', `/api/documents/${created.id}/shares`, { token: alice, json: { email: 'bob@example.com', role: 'editor' } });
  assert.equal((await call('PATCH', `/api/documents/${created.id}`, { token: bob, json: { content: '<p>x</p>', version: 2 } })).status, 200);
  assert.equal((await call('PATCH', `/api/documents/${created.id}`, { token: bob, json: { content: '<p>stale</p>', version: 2 } })).status, 409);

  // seeded sharing is visible to Carol as view-only
  const carolList = (await call('GET', '/api/documents', { token: carol })).body;
  assert.ok(carolList.shared.every((d) => d.role === 'viewer'));
  assert.equal(carolList.shared.length, 2);
});
