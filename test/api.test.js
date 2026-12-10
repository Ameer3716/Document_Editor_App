import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { createApp } from '../server/app.js';
import { createDb } from '../server/db.js';
import { seedIfEmpty } from '../server/seed.js';
import { send } from './helpers/client.js';

let db, server, base;
const tokens = {};

const http = (method, path, opts) => send(base, method, path, opts);

const asUser = (name) => ({
  get: (p) => http('GET', p, { token: tokens[name] }),
  post: (p, json) => http('POST', p, { token: tokens[name], json }),
  patch: (p, json) => http('PATCH', p, { token: tokens[name], json }),
  del: (p) => http('DELETE', p, { token: tokens[name] }),
  upload: (filename, content) => {
    const form = new FormData();
    form.append('file', new Blob([content]), filename);
    return http('POST', '/api/documents/import', { token: tokens[name], form });
  },
});

before(async () => {
  db = await createDb({ memory: true });
  await seedIfEmpty(db);
  const app = createApp({ db, sessionSecret: 'test-secret', demoLogin: true });
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const name of ['alice', 'bob', 'carol']) {
    const r = await http('POST', '/api/auth/demo', { json: { email: `${name}@example.com` } });
    assert.equal(r.status, 200);
    tokens[name] = r.cookie;
  }
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.close();
});

test('requests without a valid session are rejected', async () => {
  assert.equal((await http('GET', '/api/documents')).status, 401);
  assert.equal((await http('GET', '/api/documents', { token: 'cd_session=u-alice.forged' })).status, 401);
});

test('create, rename, edit, and reopen a document keeps formatting', async () => {
  const alice = asUser('alice');
  const created = await alice.post('/api/documents', {});
  assert.equal(created.status, 201);
  assert.equal(created.body.document.title, 'Untitled document');
  const { id, version } = created.body.document;

  const html = '<h1>Plan</h1><p>Some <strong>bold</strong>, <em>italic</em> and <u>underlined</u> text.</p><ul><li>one</li></ul><ol><li>two</li></ol>';
  const saved = await alice.patch(`/api/documents/${id}`, { title: '  Roadmap   2027 ', content: html, version });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.document.title, 'Roadmap 2027');
  assert.equal(saved.body.document.version, version + 1);

  const reopened = await alice.get(`/api/documents/${id}`);
  assert.equal(reopened.status, 200);
  assert.equal(reopened.body.document.content, html);
  assert.equal(reopened.body.document.role, 'owner');
});

test('sharing: owner vs shared lists, editor can edit, viewer cannot, stranger sees nothing', async () => {
  const alice = asUser('alice');
  const bob = asUser('bob');
  const carol = asUser('carol');

  const { body } = await alice.post('/api/documents', { title: 'Shared plan' });
  const id = body.document.id;

  // Before sharing, nobody else can even tell it exists.
  assert.equal((await bob.get(`/api/documents/${id}`)).status, 404);
  assert.equal((await carol.get(`/api/documents/${id}`)).status, 404);

  // Only the owner can share.
  assert.equal((await bob.post(`/api/documents/${id}/shares`, { email: 'carol@example.com', role: 'editor' })).status, 404);

  const shared = await alice.post(`/api/documents/${id}/shares`, { email: 'bob@example.com', role: 'editor' });
  assert.equal(shared.status, 201);
  await alice.post(`/api/documents/${id}/shares`, { email: 'carol@example.com', role: 'viewer' });

  // Owned vs shared distinction in the lists.
  const aliceList = (await alice.get('/api/documents')).body;
  assert.ok(aliceList.owned.some((d) => d.id === id && d.shareCount === 2));
  assert.ok(!aliceList.shared.some((d) => d.id === id));
  const bobList = (await bob.get('/api/documents')).body;
  const entry = bobList.shared.find((d) => d.id === id);
  assert.equal(entry.role, 'editor');
  assert.equal(entry.owner.email, 'alice@example.com');
  assert.ok(!bobList.owned.some((d) => d.id === id));

  // Editor edits; viewer is refused; neither may re-share or delete.
  const edit = await bob.patch(`/api/documents/${id}`, { content: '<p>Bob was here</p>', version: 1 });
  assert.equal(edit.status, 200);
  const viewerEdit = await asUser('carol').patch(`/api/documents/${id}`, { content: '<p>nope</p>', version: 2 });
  assert.equal(viewerEdit.status, 403);
  assert.equal((await bob.post(`/api/documents/${id}/shares`, { email: 'carol@example.com', role: 'editor' })).status, 403);
  assert.equal((await bob.del(`/api/documents/${id}`)).status, 403);

  // Viewer sees Bob's edit and a role of viewer; the sharing list is hidden from non-owners.
  const seen = (await carol.get(`/api/documents/${id}`)).body;
  assert.equal(seen.document.content, '<p>Bob was here</p>');
  assert.equal(seen.document.role, 'viewer');
  assert.deepEqual(seen.shares, []);

  // Revoking access takes effect immediately.
  const aliceView = (await alice.get(`/api/documents/${id}`)).body;
  assert.equal(aliceView.shares.length, 2);
  await alice.del(`/api/documents/${id}/shares/u-bob`);
  assert.equal((await bob.get(`/api/documents/${id}`)).status, 404);
});

test('sharing validates its input', async () => {
  const alice = asUser('alice');
  const id = (await alice.post('/api/documents', {})).body.document.id;
  assert.equal((await alice.post(`/api/documents/${id}/shares`, { email: '', role: 'viewer' })).status, 400);
  assert.equal((await alice.post(`/api/documents/${id}/shares`, { email: 'bob@example.com', role: 'admin' })).status, 400);
  assert.equal((await alice.post(`/api/documents/${id}/shares`, { email: 'nobody@example.com', role: 'viewer' })).status, 404);
  assert.equal((await alice.post(`/api/documents/${id}/shares`, { email: 'alice@example.com', role: 'viewer' })).status, 400);
});

test('stale saves are rejected instead of overwriting (optimistic concurrency)', async () => {
  const alice = asUser('alice');
  const { id, version } = (await alice.post('/api/documents', {})).body.document;
  assert.equal((await alice.patch(`/api/documents/${id}`, { content: '<p>first</p>', version })).status, 200);
  const stale = await alice.patch(`/api/documents/${id}`, { content: '<p>stale</p>', version });
  assert.equal(stale.status, 409);
  assert.equal((await alice.get(`/api/documents/${id}`)).body.document.content, '<p>first</p>');
  assert.equal((await alice.patch(`/api/documents/${id}`, { content: '<p>x</p>' })).status, 400); // version required
});

test('content is sanitized on the way in (no script injection into shared documents)', async () => {
  const alice = asUser('alice');
  const { id, version } = (await alice.post('/api/documents', {})).body.document;
  const evil = '<p onclick="steal()">hi</p><script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a><strong>ok</strong>';
  await alice.patch(`/api/documents/${id}`, { content: evil, version });
  const { content } = (await alice.get(`/api/documents/${id}`)).body.document;
  assert.ok(!/script|onclick|onerror|javascript:|<img/i.test(content), content);
  assert.ok(content.includes('<strong>ok</strong>'));
});

test('file upload: .txt and .md become editable documents', async () => {
  const alice = asUser('alice');
  const txt = await alice.upload('meeting notes.txt', 'First paragraph <b>raw</b>\nsame paragraph\n\nSecond paragraph');
  assert.equal(txt.status, 201);
  assert.equal(txt.body.document.title, 'meeting notes');
  assert.equal(
    txt.body.document.content,
    '<p>First paragraph &lt;b&gt;raw&lt;/b&gt;<br />same paragraph</p><p>Second paragraph</p>',
  );

  const md = await alice.upload('readme.md', '# Title\n\n- a\n- b\n\n**bold** text');
  assert.equal(md.status, 201);
  assert.match(md.body.document.content, /<h1>Title<\/h1>/);
  assert.match(md.body.document.content, /<li>a<\/li>/);
  assert.match(md.body.document.content, /<strong>bold<\/strong>/);
  assert.equal(md.body.document.role, 'owner');
});

test('file upload: .docx is converted, with headings and bold preserved', async () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Report</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Bold words</w:t></w:r><w:r><w:t xml:space="preserve"> and plain.</w:t></w:r></w:p></w:body></w:document>',
  );
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const res = await asUser('alice').upload('Quarterly Report.docx', buffer);
  assert.equal(res.status, 201);
  assert.equal(res.body.document.title, 'Quarterly Report');
  assert.match(res.body.document.content, /<h1>Report<\/h1>/);
  assert.match(res.body.document.content, /<strong>Bold words<\/strong> and plain\./);
});

test('file upload: rejects unsupported, empty, oversized and corrupt files with clear errors', async () => {
  const alice = asUser('alice');
  const exe = await alice.upload('virus.exe', 'MZ');
  assert.equal(exe.status, 415);
  assert.match(exe.body.error, /Supported: \.txt, \.md, \.markdown, \.docx/);
  assert.equal((await alice.upload('empty.txt', '')).status, 400);
  assert.equal((await alice.upload('big.txt', 'a'.repeat(2 * 1024 * 1024 + 10))).status, 413);
  assert.equal((await alice.upload('broken.docx', 'this is not a zip file')).status, 422);
  const none = await http('POST', '/api/documents/import', { token: tokens.alice, form: new FormData() });
  assert.equal(none.status, 400);
});

test('import into an existing draft: the file is converted and sanitized, and nothing is stored', async () => {
  const preview = (name, content, token = tokens.alice) => {
    const form = new FormData();
    form.append('file', new Blob([content]), name);
    return http('POST', '/api/documents/import/preview', { token, form });
  };
  const before = (await asUser('alice').get('/api/documents')).body.owned.length;

  const md = await preview('notes.md', '# Heading\n\nSome **bold** text <script>alert(1)</script>\n\n- one\n- two');
  assert.equal(md.status, 200);
  assert.match(md.body.content, /<h1>Heading<\/h1>/);
  assert.match(md.body.content, /<strong>bold<\/strong>/);
  assert.match(md.body.content, /<ul>/);
  assert.ok(!/<script/i.test(md.body.content), 'script is stripped before it can reach the editor');
  assert.equal((await preview('plain.txt', 'first\n\nsecond')).body.content, '<p>first</p><p>second</p>');

  assert.equal((await preview('virus.exe', 'MZ')).status, 415);
  assert.equal((await preview('empty.txt', '')).status, 400);
  assert.equal((await http('POST', '/api/documents/import/preview', { token: tokens.alice, form: new FormData() })).status, 400);
  assert.equal((await preview('notes.md', '# x', null)).status, 401, 'signed-in users only');

  assert.equal((await asUser('alice').get('/api/documents')).body.owned.length, before, 'previewing creates no document');
});

test('malformed requests get helpful errors, not stack traces', async () => {
  const res = await fetch(`${base}/api/documents`, {
    method: 'POST',
    headers: { cookie: tokens.alice, origin: base, 'content-type': 'application/json' },
    body: '{not json',
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /valid JSON/);
  assert.equal((await asUser('alice').get('/api/documents/does-not-exist')).status, 404);
});
