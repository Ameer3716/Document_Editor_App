// Upgrading a database created by the PREVIOUS release (users / documents / shares only, roles limited
// to viewer+editor, no accounts). This is exactly the situation of the live Supabase database when this
// version is deployed: the schema runs on every cold start and must upgrade it in place without losing
// a row. The old schema below is copied verbatim from the previous release.
//
// It goes through the real `pg` driver (PGlite served over a TCP socket), like the production path.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { seedIfEmpty } from '../server/seed.js';

const OLD_SCHEMA = [
  `create table if not exists users (id text primary key, email text unique not null, name text not null)`,
  `create table if not exists documents (
     id text primary key, owner_id text not null references users(id) on delete cascade,
     title text not null default 'Untitled document', content text not null default '',
     version integer not null default 1,
     created_at timestamptz not null default now(), updated_at timestamptz not null default now())`,
  `create table if not exists shares (
     document_id text not null references documents(id) on delete cascade,
     user_id text not null references users(id) on delete cascade,
     role text not null check (role in ('viewer', 'editor')),
     created_at timestamptz not null default now(),
     primary key (document_id, user_id))`,
  `create index if not exists shares_user_idx on shares(user_id)`,
  `create index if not exists documents_owner_idx on documents(owner_id)`,
  `alter table users enable row level security`,
  `alter table documents enable row level security`,
  `alter table shares enable row level security`,
];

let lite, socket, url;
let fresh; // a database created by the new schema, to compare against

before(async () => {
  lite = new PGlite();
  await lite.waitReady;
  for (const sql of OLD_SCHEMA) await lite.query(sql);
  await lite.query(`insert into users (id, email, name) values
    ('u-alice', 'alice@example.com', 'Alice Anderson'),
    ('u-bob',   'bob@example.com',   'Bob Brown'),
    ('u-carol', 'carol@example.com', 'Carol Chen'),
    ('u-zed',   'zed@example.org',   'Zed Zimmer')`);
  await lite.query(`insert into documents (id, owner_id, title, content, version) values
    ('d-welcome', 'u-alice', 'Welcome', '<p>kept <strong>intact</strong></p>', 3),
    ('d-zed', 'u-zed', 'Zed notes', '<p>zed</p>', 1)`);
  await lite.query(`insert into shares (document_id, user_id, role) values
    ('d-welcome', 'u-bob', 'editor'), ('d-welcome', 'u-carol', 'viewer')`);

  socket = new PGLiteSocketServer({ db: lite, port: 0, host: '127.0.0.1', maxConnections: 5 });
  await socket.start();
  url = `postgres://postgres:postgres@${socket.getServerConn()}/postgres`;
  fresh = await createDb({ memory: true });
});

after(async () => {
  await fresh.close();
  await socket.stop();
  await lite.close();
});

test('an old database upgrades in place with every row intact', async () => {
  const db = await createDb({ url }); // runs the schema, as every cold start does
  try {
    const docs = await db.query('select id, owner_id, title, content, version from documents order by id');
    assert.deepEqual(docs.rows, [
      { id: 'd-welcome', owner_id: 'u-alice', title: 'Welcome', content: '<p>kept <strong>intact</strong></p>', version: 3 },
      { id: 'd-zed', owner_id: 'u-zed', title: 'Zed notes', content: '<p>zed</p>', version: 1 },
    ]);
    const shares = await db.query('select user_id, role, expires_at from shares where document_id = $1 order by user_id', ['d-welcome']);
    assert.deepEqual(shares.rows, [
      { user_id: 'u-bob', role: 'editor', expires_at: null },
      { user_id: 'u-carol', role: 'viewer', expires_at: null },
    ], 'existing shares keep their role and never expire');

    const users = await db.query('select id, password_hash, is_demo, failed_logins, locked_until from users order by id');
    assert.equal(users.rows.length, 4);
    assert.ok(users.rows.every((u) => u.password_hash === null && u.failed_logins === 0 && u.locked_until === null));
  } finally {
    await db.close();
  }
});

test('after the upgrade the seed flags only the demo users, and nothing is duplicated', async () => {
  const db = await createDb({ url });
  try {
    assert.equal(await seedIfEmpty(db), false, 'a database that has users is not re-seeded');
    const flags = await db.query('select id, is_demo from users order by id');
    assert.deepEqual(flags.rows, [
      { id: 'u-alice', is_demo: true },
      { id: 'u-bob', is_demo: true },
      { id: 'u-carol', is_demo: true },
      { id: 'u-zed', is_demo: false },
    ]);
    const n = await db.query('select (select count(*)::int from users) as u, (select count(*)::int from documents) as d, (select count(*)::int from shares) as s');
    assert.deepEqual(n.rows[0], { u: 4, d: 2, s: 2 });
  } finally {
    await db.close();
  }
});

test('a real account is never mistaken for a demo account, even with a demo id', async () => {
  const db = await createDb({ url });
  try {
    await db.query("insert into users (id, email, name, password_hash) values ('u-dave', 'dave@example.org', 'Dave', 'scrypt$x')");
    await db.query("update users set is_demo = false, password_hash = 'scrypt$x' where id = 'u-carol'"); // simulate a registered u-carol
    await seedIfEmpty(db);
    const rows = (await db.query("select id, is_demo from users where id in ('u-dave', 'u-carol') order by id")).rows;
    assert.deepEqual(rows, [{ id: 'u-carol', is_demo: false }, { id: 'u-dave', is_demo: false }]);
    await db.query("update users set is_demo = true, password_hash = null where id = 'u-carol'");
  } finally {
    await db.close();
  }
});

test('the role constraint now allows manager and still rejects anything else', async () => {
  const db = await createDb({ url });
  try {
    await db.query("insert into shares (document_id, user_id, role) values ('d-zed', 'u-bob', 'manager')");
    for (const role of ['owner', 'admin', 'MANAGER', '']) {
      await assert.rejects(
        db.query("insert into shares (document_id, user_id, role) values ('d-zed', 'u-carol', $1)", [role]),
        /violates check constraint/,
        role,
      );
    }
    await db.query("delete from shares where document_id = 'd-zed'");
  } finally {
    await db.close();
  }
});

test('running the upgrade again changes nothing (every cold start runs it)', async () => {
  const before = async (db) => JSON.stringify([
    (await db.query('select * from users order by id')).rows,
    (await db.query('select * from documents order by id')).rows,
    (await db.query('select * from shares order by document_id, user_id')).rows,
  ]);
  const a = await createDb({ url });
  const snapshot = await before(a);
  await a.close();
  for (let i = 0; i < 3; i++) {
    const b = await createDb({ url });
    assert.equal(await before(b), snapshot);
    await b.close();
  }
});

test('an upgraded database ends up with the same schema as a fresh one', async () => {
  const db = await createDb({ url });
  try {
    const shape = async (d) => ({
      columns: (await d.query(
        `select table_name, column_name, data_type, is_nullable, column_default, is_identity
           from information_schema.columns where table_schema = 'public' order by table_name, column_name`,
      )).rows,
      constraints: (await d.query(
        `select conrelid::regclass::text as tbl, contype, pg_get_constraintdef(oid) as def
           from pg_constraint where connamespace = 'public'::regnamespace
          order by tbl, contype, def`,
      )).rows,
      indexes: (await d.query(`select indexname from pg_indexes where schemaname = 'public' and indexname not like '%_pkey' and indexname not like '%_key' order by indexname`)).rows,
      rls: (await d.query(`select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname`)).rows,
    });
    const upgraded = await shape(db);
    const created = await shape(fresh);
    assert.deepEqual(upgraded.columns, created.columns, 'columns');
    assert.deepEqual(upgraded.constraints, created.constraints, 'constraints');
    assert.deepEqual(upgraded.indexes, created.indexes, 'indexes');
    assert.deepEqual(upgraded.rls, created.rls, 'row level security');
    assert.deepEqual(upgraded.rls.map((r) => r.relname), ['documents', 'share_events', 'shares', 'users']);
    assert.ok(upgraded.rls.every((r) => r.relrowsecurity === true), 'RLS is on for every table, including the new one');
  } finally {
    await db.close();
  }
});

test('the app works on the upgraded database: old shares still grant access, new roles can be used', async () => {
  const db = await createDb({ url });
  const app = createApp({ db, sessionSecret: 'migration-test' });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { token, json } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(json && { 'content-type': 'application/json' }) },
      body: json && JSON.stringify(json),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  try {
    const list = await call('GET', '/api/auth/users');
    assert.deepEqual(list.body.users.map((u) => u.id), ['u-alice', 'u-bob', 'u-carol'], 'zed is not a demo account');
    const [alice, bob, carol] = await Promise.all(
      ['alice', 'bob', 'carol'].map(async (n) => (await call('POST', '/api/auth/demo', { json: { email: `${n}@example.com` } })).body.token),
    );
    // Old shares keep working under the new rules.
    const asBob = (await call('GET', '/api/documents/d-welcome', { token: bob })).body.document;
    assert.equal(asBob.role, 'editor');
    assert.equal(asBob.version, 3);
    assert.equal((await call('GET', '/api/documents/d-welcome', { token: carol })).body.document.role, 'viewer');
    assert.equal((await call('GET', '/api/documents/d-zed', { token: alice })).status, 404);

    // The new role and expiry can be used straight away.
    const r = await call('POST', '/api/documents/d-welcome/shares', { token: alice, json: { email: 'bob@example.com', role: 'manager', expiresInDays: 14 } });
    assert.equal(r.status, 201);
    assert.equal((await call('GET', '/api/documents/d-welcome', { token: bob })).body.document.role, 'manager');
    assert.equal(r.body.events[0].action, 'changed');

    // A brand-new account can register and be shared with.
    const reg = await call('POST', '/api/auth/register', { json: { name: 'New Person', email: 'new@example.org', password: 'a-decent-password' } });
    assert.equal(reg.status, 201);
    assert.equal((await call('POST', '/api/documents/d-welcome/shares', { token: alice, json: { email: 'new@example.org', role: 'viewer' } })).status, 201);
    assert.equal((await call('GET', '/api/documents/d-welcome', { token: reg.body.token })).body.document.role, 'viewer');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await db.close();
  }
});
