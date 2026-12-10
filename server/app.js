import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { createAuth } from './auth.js';
import { sanitizeContent, cleanTitle } from './sanitize.js';
import { importFile, ImportError, MAX_UPLOAD_BYTES, SUPPORTED_EXTENSIONS } from './importer.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const ROLES = ['viewer', 'editor'];

// ---- access control -------------------------------------------------------------------------
// Single source of truth for "what can this user do with this document?".
// Returns the document row plus `role`: 'owner' | 'editor' | 'viewer', or null when the user has no
// access. Routes answer 404 (not 403) for null so a document's existence is not leaked.
const ACCESS_SQL = `
  select d.id, d.title, d.content, d.version, d.created_at, d.updated_at, d.owner_id,
         o.name as owner_name, o.email as owner_email,
         case when d.owner_id = $2 then 'owner' else s.role end as role
  from documents d
  join users o on o.id = d.owner_id
  left join shares s on s.document_id = d.id and s.user_id = $2
  where d.id = $1`;

async function getAccess(db, docId, userId) {
  const { rows } = await db.query(ACCESS_SQL, [docId, userId]);
  return rows[0]?.role ? rows[0] : null;
}

const canEdit = (role) => role === 'owner' || role === 'editor';

const serializeDoc = (r) => ({
  id: r.id,
  title: r.title,
  content: r.content,
  version: r.version,
  role: r.role,
  owner: { id: r.owner_id, name: r.owner_name, email: r.owner_email },
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function listShares(db, docId) {
  const { rows } = await db.query(
    `select u.id, u.name, u.email, s.role
       from shares s join users u on u.id = s.user_id
      where s.document_id = $1
      order by u.name`,
    [docId],
  );
  return rows;
}

// ---- app ------------------------------------------------------------------------------------
export function createApp({ db, sessionSecret, demoLogin = true, staticDir }) {
  const app = express();
  const auth = createAuth({ secret: sessionSecret, db });
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
    });
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  const api = express.Router();
  app.use('/api', api);

  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.get('/config', (_req, res) =>
    res.json({ supportedUploads: SUPPORTED_EXTENSIONS, maxUploadBytes: MAX_UPLOAD_BYTES, demoLogin }),
  );

  // -- auth (mocked; see auth.js) --
  api.get('/auth/users', async (_req, res) => {
    if (!demoLogin) throw new HttpError(404, 'Not found.');
    const { rows } = await db.query('select id, name, email from users order by name');
    res.json({ users: rows });
  });

  api.post('/auth/login', async (req, res) => {
    if (!demoLogin) throw new HttpError(404, 'Not found.');
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    if (!email) throw new HttpError(400, 'Email is required.');
    const { rows } = await db.query('select id, name, email from users where email = $1', [email]);
    if (!rows[0]) throw new HttpError(401, 'No account with that email.');
    res.json({ token: auth.issueToken(rows[0].id), user: rows[0] });
  });

  // Everything below needs a signed-in user.
  api.use(auth.requireUser);

  api.get('/me', (req, res) => res.json({ user: req.user }));

  // -- documents --
  api.get('/documents', async (req, res) => {
    const { rows } = await db.query(
      `select d.id, d.title, d.updated_at, d.owner_id,
              o.name as owner_name, o.email as owner_email,
              case when d.owner_id = $1 then 'owner' else s.role end as role,
              (select count(*)::int from shares x where x.document_id = d.id) as share_count
         from documents d
         join users o on o.id = d.owner_id
         left join shares s on s.document_id = d.id and s.user_id = $1
        where d.owner_id = $1 or s.user_id = $1
        order by d.updated_at desc`,
      [req.user.id],
    );
    const items = rows.map((r) => ({
      id: r.id,
      title: r.title,
      role: r.role,
      shareCount: r.share_count,
      updatedAt: r.updated_at,
      owner: { id: r.owner_id, name: r.owner_name, email: r.owner_email },
    }));
    res.json({
      owned: items.filter((d) => d.role === 'owner'),
      shared: items.filter((d) => d.role !== 'owner'),
    });
  });

  api.post('/documents', async (req, res) => {
    const id = crypto.randomUUID();
    await db.query(
      'insert into documents (id, owner_id, title, content) values ($1, $2, $3, $4)',
      [id, req.user.id, cleanTitle(req.body?.title), sanitizeContent(req.body?.content)],
    );
    const doc = await getAccess(db, id, req.user.id);
    res.status(201).json({ document: serializeDoc(doc), shares: [] });
  });

  // Declared before "/documents/:id" so "import" is never treated as an id.
  api.post('/documents/import', upload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Choose a file to upload.');
    const { title, content } = await importFile(req.file);
    const id = crypto.randomUUID();
    await db.query(
      'insert into documents (id, owner_id, title, content) values ($1, $2, $3, $4)',
      [id, req.user.id, title, content],
    );
    const doc = await getAccess(db, id, req.user.id);
    res.status(201).json({ document: serializeDoc(doc), shares: [] });
  });

  api.get('/documents/:id', async (req, res) => {
    const doc = await getAccess(db, req.params.id, req.user.id);
    if (!doc) throw new HttpError(404, 'Document not found.');
    // Only the owner needs (and may see) the sharing list.
    const shares = doc.role === 'owner' ? await listShares(db, doc.id) : [];
    res.json({ document: serializeDoc(doc), shares });
  });

  // Rename and/or edit. `version` is required: optimistic concurrency, so two people editing the same
  // document cannot silently overwrite each other.
  api.patch('/documents/:id', async (req, res) => {
    const doc = await getAccess(db, req.params.id, req.user.id);
    if (!doc) throw new HttpError(404, 'Document not found.');
    if (!canEdit(doc.role)) throw new HttpError(403, 'You have view-only access to this document.');

    const { title, content, version } = req.body ?? {};
    if (!Number.isInteger(version)) throw new HttpError(400, '"version" (integer) is required.');
    if (title === undefined && content === undefined) throw new HttpError(400, 'Nothing to update.');
    if (content !== undefined && typeof content !== 'string') throw new HttpError(400, '"content" must be a string.');
    if (title !== undefined && typeof title !== 'string') throw new HttpError(400, '"title" must be a string.');

    const { rows } = await db.query(
      `update documents
          set title = coalesce($3, title),
              content = coalesce($4, content),
              version = version + 1,
              updated_at = now()
        where id = $1 and version = $2
        returning id`,
      [
        doc.id,
        version,
        title === undefined ? null : cleanTitle(title, doc.title),
        content === undefined ? null : sanitizeContent(content),
      ],
    );
    if (!rows[0]) {
      throw new HttpError(409, 'This document was changed by someone else. Reload to get the latest version.');
    }
    const fresh = await getAccess(db, doc.id, req.user.id);
    res.json({ document: serializeDoc(fresh) });
  });

  api.delete('/documents/:id', async (req, res) => {
    const doc = await getAccess(db, req.params.id, req.user.id);
    if (!doc) throw new HttpError(404, 'Document not found.');
    if (doc.role !== 'owner') throw new HttpError(403, 'Only the owner can delete a document.');
    await db.query('delete from documents where id = $1', [doc.id]);
    res.status(204).end();
  });

  // -- sharing (owner only) --
  async function requireOwner(req) {
    const doc = await getAccess(db, req.params.id, req.user.id);
    if (!doc) throw new HttpError(404, 'Document not found.');
    if (doc.role !== 'owner') throw new HttpError(403, 'Only the owner can manage sharing.');
    return doc;
  }

  api.post('/documents/:id/shares', async (req, res) => {
    const doc = await requireOwner(req);
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const role = req.body?.role ?? 'viewer';
    if (!email) throw new HttpError(400, 'Enter the email of the person to share with.');
    if (!ROLES.includes(role)) throw new HttpError(400, `Role must be one of: ${ROLES.join(', ')}.`);

    const { rows } = await db.query('select id from users where email = $1', [email]);
    if (!rows[0]) throw new HttpError(404, 'No user with that email. (Use one of the demo accounts.)');
    if (rows[0].id === doc.owner_id) throw new HttpError(400, 'You already own this document.');

    await db.query(
      `insert into shares (document_id, user_id, role) values ($1, $2, $3)
       on conflict (document_id, user_id) do update set role = excluded.role`,
      [doc.id, rows[0].id, role],
    );
    res.status(201).json({ shares: await listShares(db, doc.id) });
  });

  api.delete('/documents/:id/shares/:userId', async (req, res) => {
    const doc = await requireOwner(req);
    await db.query('delete from shares where document_id = $1 and user_id = $2', [doc.id, req.params.userId]);
    res.json({ shares: await listShares(db, doc.id) });
  });

  api.use((_req, _res, next) => next(new HttpError(404, 'Not found.')));

  // -- static client (production build) --
  if (staticDir && fs.existsSync(path.join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  // -- errors --
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError || err instanceof ImportError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      return res
        .status(tooBig ? 413 : 400)
        .json({ error: tooBig ? `File is too large (max ${MAX_UPLOAD_BYTES / 1024 / 1024} MB).` : err.message });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Document is too large (max 2 MB).' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });

  return app;
}
