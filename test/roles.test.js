// Role-based sharing over HTTP: the full role x action matrix, the manager's limits (no escalation),
// time-limited access, and the audit trail. Real accounts and demo accounts are mixed on purpose.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { createDb } from '../server/db.js';
import { seedIfEmpty } from '../server/seed.js';

let db, server, base;
const tok = {};
const email = (name) => (['alice', 'bob', 'carol'].includes(name) ? `${name}@example.com` : `${name}@example.org`);

async function http(method, path, { token, json } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(json !== undefined && { 'content-type': 'application/json' }) },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const as = (name) => ({
  get: (p) => http('GET', p, { token: tok[name] }),
  post: (p, json) => http('POST', p, { token: tok[name], json }),
  patch: (p, json) => http('PATCH', p, { token: tok[name], json }),
  del: (p) => http('DELETE', p, { token: tok[name] }),
});
const newDoc = async (owner = 'alice', title = 'Roles test') => (await as(owner).post('/api/documents', { title })).body.document;
const share = (owner, id, who, role, extra = {}) => as(owner).post(`/api/documents/${id}/shares`, { email: email(who), role, ...extra });
const userId = (name) => (['alice', 'bob', 'carol'].includes(name) ? `u-${name}` : null);

before(async () => {
  db = await createDb({ memory: true });
  await seedIfEmpty(db);
  const app = createApp({ db, sessionSecret: 'test-secret' });
  server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const name of ['alice', 'bob', 'carol']) {
    tok[name] = (await http('POST', '/api/auth/demo', { json: { email: email(name) } })).body.token;
  }
  for (const name of ['dana', 'eli', 'frank']) {
    const r = await http('POST', '/api/auth/register', { json: { name: name[0].toUpperCase() + name.slice(1), email: email(name), password: 'a-decent-password' } });
    assert.equal(r.status, 201);
    tok[name] = r.body.token;
  }
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.close();
});

test('the document tells the client what the caller may do', async () => {
  const doc = await newDoc();
  assert.deepEqual(doc.permissions, { edit: true, share: true, delete: true, grantableRoles: ['manager', 'editor', 'viewer'] });
  await share('alice', doc.id, 'bob', 'manager');
  await share('alice', doc.id, 'carol', 'viewer');
  assert.deepEqual((await as('bob').get(`/api/documents/${doc.id}`)).body.document.permissions, {
    edit: true, share: true, delete: false, grantableRoles: ['editor', 'viewer'],
  });
  assert.deepEqual((await as('carol').get(`/api/documents/${doc.id}`)).body.document.permissions, {
    edit: false, share: false, delete: false, grantableRoles: [],
  });
  const bobList = (await as('bob').get('/api/documents')).body.shared.find((d) => d.id === doc.id);
  assert.equal(bobList.role, 'manager');
  assert.equal(bobList.permissions.delete, false);
});

test('role x action matrix over HTTP: owner, manager, editor, viewer, stranger', async () => {
  const doc = await newDoc('alice', 'Matrix');
  const id = doc.id;
  await share('alice', id, 'bob', 'manager');
  await share('alice', id, 'carol', 'editor');
  await share('alice', id, 'dana', 'viewer');
  // eli has no access at all.

  const matrix = {
    //          read  edit  share people activity
    alice: { read: 200, edit: 200, share: 201, people: true, activity: 200 },
    bob: { read: 200, edit: 200, share: 201, people: true, activity: 200 },
    carol: { read: 200, edit: 200, share: 403, people: false, activity: 403 },
    dana: { read: 200, edit: 403, share: 403, people: false, activity: 403 },
    eli: { read: 404, edit: 404, share: 404, people: false, activity: 404 },
  };
  for (const [who, want] of Object.entries(matrix)) {
    const u = as(who);
    const got = await u.get(`/api/documents/${id}`);
    assert.equal(got.status, want.read, `${who} read`);
    assert.equal(got.body?.shares?.length > 0, want.people, `${who} sees the people list`);

    const { body } = await as('alice').get(`/api/documents/${id}`);
    const edit = await u.patch(`/api/documents/${id}`, { content: `<p>by ${who}</p>`, version: body.document.version });
    assert.equal(edit.status, want.edit, `${who} edit`);

    assert.equal((await share(who, id, 'frank', 'viewer')).status, want.share, `${who} share`);
    assert.equal((await u.get(`/api/documents/${id}/sharing`)).status, want.activity, `${who} activity`);
  }

  // Deleting: only the owner; everyone else is refused (or does not even see the document).
  for (const [who, status] of [['bob', 403], ['carol', 403], ['dana', 403], ['eli', 404]]) {
    assert.equal((await as(who).del(`/api/documents/${id}`)).status, status, `${who} delete`);
  }
  assert.equal((await as('alice').del(`/api/documents/${id}`)).status, 204);
  assert.equal((await as('bob').get(`/api/documents/${id}`)).status, 404);
});

test('a manager runs everyday sharing but cannot escalate privileges', async () => {
  const { id } = await newDoc();
  await share('alice', id, 'bob', 'manager');
  await share('alice', id, 'dana', 'manager');
  await share('alice', id, 'carol', 'viewer');

  const bob = as('bob');
  // Allowed: hand out editor/viewer, change those, remove those.
  assert.equal((await share('bob', id, 'eli', 'editor')).status, 201);
  assert.equal((await share('bob', id, 'carol', 'editor')).status, 201);
  assert.equal((await share('bob', id, 'carol', 'viewer')).status, 201);
  assert.equal((await bob.del(`/api/documents/${id}/shares/${(await as('eli').get('/api/me')).body.user.id}`)).status, 200);
  assert.equal((await as('eli').get(`/api/documents/${id}`)).status, 404, 'removal is immediate');

  // Refused: create a manager, promote someone, promote self, touch another manager or the owner.
  const refused = [
    await share('bob', id, 'frank', 'manager'),
    await share('bob', id, 'carol', 'manager'),
    await share('bob', id, 'bob', 'manager'),
    await share('bob', id, 'dana', 'editor'), // demoting another manager
    await share('bob', id, 'bob', 'editor'), // demoting themselves is also a manager-level change
    await bob.del(`/api/documents/${id}/shares/${(await as('dana').get('/api/me')).body.user.id}`),
    await bob.del(`/api/documents/${id}/shares/u-bob`),
  ];
  refused.forEach((r, i) => assert.equal(r.status, 403, `refused[${i}]`));
  assert.equal((await share('bob', id, 'alice', 'viewer')).status, 400, 'the owner cannot be re-shared');
  assert.equal((await bob.del(`/api/documents/${id}/shares/${userId('alice')}`)).status, 200, 'removing a non-share is a harmless no-op');
  assert.equal((await as('alice').get(`/api/documents/${id}`)).body.document.role, 'owner', 'owner untouched');

  // Nothing above changed who the managers are.
  const people = (await as('alice').get(`/api/documents/${id}`)).body.shares;
  assert.deepEqual(people.filter((p) => p.role === 'manager').map((p) => p.name).sort(), ['Bob Brown', 'Dana']);
});

test('only the owner decides who is a manager, and demotion takes effect immediately', async () => {
  const { id, version } = await newDoc();
  assert.equal((await share('alice', id, 'bob', 'manager')).status, 201);
  assert.equal((await share('bob', id, 'carol', 'viewer')).status, 201, 'manager works');

  assert.equal((await share('alice', id, 'bob', 'editor')).status, 201, 'owner demotes the manager');
  assert.equal((await share('bob', id, 'carol', 'editor')).status, 403, 'and the manager powers are gone at once');
  assert.equal((await as('bob').get(`/api/documents/${id}`)).body.shares.length, 0, 'people list is hidden again');
  assert.equal((await as('bob').patch(`/api/documents/${id}`, { content: '<p>still edits</p>', version })).status, 200);

  assert.equal((await as('alice').del(`/api/documents/${id}/shares/u-bob`)).status, 200);
  assert.equal((await as('bob').get(`/api/documents/${id}`)).status, 404);
});

test('time-limited access: ends on time, is invisible afterwards, and can be renewed', async () => {
  const { id } = await newDoc();
  const r = await share('alice', id, 'carol', 'viewer', { expiresInDays: 7 });
  assert.equal(r.status, 201);
  const entry = r.body.shares.find((s) => s.email === 'carol@example.com');
  const days = (new Date(entry.expiresAt) - Date.now()) / 86_400_000;
  assert.ok(days > 6.99 && days < 7.01, `expires in ${days} days`);
  assert.equal(entry.expired, false);

  const seen = (await as('carol').get(`/api/documents/${id}`)).body.document;
  assert.equal(seen.role, 'viewer');
  assert.ok(seen.accessExpiresAt, 'the sharee can see when their access ends');
  assert.equal((await as('alice').get(`/api/documents/${id}`)).body.document.accessExpiresAt, null);
  assert.equal((await as('alice').get('/api/documents')).body.owned.find((d) => d.id === id).shareCount, 1);

  // Time passes (the clock is the database's: move the expiry into the past).
  await db.query("update shares set expires_at = now() - interval '1 minute' where document_id = $1", [id]);
  assert.equal((await as('carol').get(`/api/documents/${id}`)).status, 404, 'expired access reads as no access');
  assert.equal((await as('carol').patch(`/api/documents/${id}`, { content: '<p>x</p>', version: 1 })).status, 404);
  assert.ok(!(await as('carol').get('/api/documents')).body.shared.some((d) => d.id === id));
  const owner = (await as('alice').get(`/api/documents/${id}`)).body;
  assert.equal(owner.shares[0].expired, true, 'the owner still sees the entry, marked expired');
  assert.equal((await as('alice').get('/api/documents')).body.owned.find((d) => d.id === id).shareCount, 0);

  // Renewing brings it back.
  assert.equal((await share('alice', id, 'carol', 'viewer', { expiresInDays: 3 })).status, 201);
  assert.equal((await as('carol').get(`/api/documents/${id}`)).status, 200);
});

test('expiry on updates: omitted keeps it, null clears it, and bad values are rejected', async () => {
  const { id } = await newDoc();
  const expiry = async () => (await as('alice').get(`/api/documents/${id}`)).body.shares[0].expiresAt;

  await share('alice', id, 'dana', 'viewer', { expiresInDays: 5 });
  const original = await expiry();
  assert.ok(original);
  await share('alice', id, 'dana', 'editor'); // role change only
  assert.equal(await expiry(), original, 'omitting expiresInDays keeps the existing expiry');
  assert.equal((await as('alice').get(`/api/documents/${id}`)).body.shares[0].role, 'editor');
  await share('alice', id, 'dana', 'editor', { expiresInDays: null });
  assert.equal(await expiry(), null, 'null means never expires');

  for (const bad of [0, -1, 366, 1.5, '7', true, [], {}]) { // (NaN is not listed: JSON turns it into null, which is valid)
    const r = await share('alice', id, 'dana', 'viewer', { expiresInDays: bad });
    assert.equal(r.status, 400, `expiresInDays: ${JSON.stringify(bad)}`);
  }
  assert.equal((await share('alice', id, 'dana', 'viewer', { expiresInDays: 365 })).status, 201);
});

test('role input cannot be tricked: only manager, editor or viewer are accepted', async () => {
  const { id } = await newDoc();
  for (const role of ['owner', 'admin', 'MANAGER', 'Editor', '', null, ['manager'], { role: 'manager' }, 7]) {
    const r = await as('alice').post(`/api/documents/${id}/shares`, { email: email('dana'), role });
    assert.equal(r.status, 400, `role ${JSON.stringify(role)}`);
  }
  assert.equal((await as('alice').get(`/api/documents/${id}`)).body.shares.length, 0, 'nothing was granted');
});

test('audit trail: who gave or changed whose access, in order, visible only to people who manage sharing', async () => {
  const { id } = await newDoc();
  await share('alice', id, 'bob', 'editor'); // granted
  await share('alice', id, 'bob', 'manager', { expiresInDays: 30 }); // changed (role and expiry)
  await share('alice', id, 'bob', 'manager', { expiresInDays: 30 }); // identical request: not a change... (new expiry instant differs!)
  await share('bob', id, 'carol', 'viewer'); // granted, by the manager
  await as('bob').del(`/api/documents/${id}/shares/u-carol`); // revoked
  await as('bob').del(`/api/documents/${id}/shares/u-carol`); // already gone: no event

  const { events } = (await as('alice').get(`/api/documents/${id}/sharing`)).body;
  const brief = events.map((e) => `${e.actor.name}|${e.action}|${e.target.name}|${e.role}`);
  // Newest first. The repeated "30 days" request moves the expiry instant by a few ms, so it is a change.
  assert.deepEqual(brief, [
    'Bob Brown|revoked|Carol Chen|viewer',
    'Bob Brown|granted|Carol Chen|viewer',
    'Alice Anderson|changed|Bob Brown|manager',
    'Alice Anderson|changed|Bob Brown|manager',
    'Alice Anderson|granted|Bob Brown|editor',
  ]);
  assert.ok(events.every((e) => Number.isInteger(e.id) && !Number.isNaN(Date.parse(e.createdAt))));
  assert.ok(events[3].expiresAt, 'the expiry that was set is recorded');

  // A no-op (same role, expiry left alone) writes nothing.
  const before = events.length;
  await share('alice', id, 'bob', 'manager');
  assert.equal((await as('alice').get(`/api/documents/${id}/sharing`)).body.events.length, before);

  // The manager can read the trail; the editor-level and below cannot; strangers cannot tell it exists.
  assert.equal((await as('bob').get(`/api/documents/${id}/sharing`)).status, 200);
  await share('alice', id, 'carol', 'editor');
  assert.equal((await as('carol').get(`/api/documents/${id}/sharing`)).status, 403);
  assert.equal((await as('eli').get(`/api/documents/${id}/sharing`)).status, 404);

  // Deleting the document deletes its trail.
  await as('alice').del(`/api/documents/${id}`);
  const left = await db.query('select count(*)::int as n from share_events where document_id = $1', [id]);
  assert.equal(left.rows[0].n, 0);
});

test('sharing with someone who has no account says so', async () => {
  const { id } = await newDoc();
  const r = await as('alice').post(`/api/documents/${id}/shares`, { email: 'nobody@example.org', role: 'viewer' });
  assert.equal(r.status, 404);
  assert.match(r.body.error, /create an account/i);
});
