import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { createAuth, normalizeEmail } from './auth.js';
import { HttpError } from './errors.js';
import { can, canManageRole, grantableRoles, permissionsFor, ROLE_LABELS, SHARE_ROLES } from './permissions.js';
import { sanitizeContent, cleanTitle } from './sanitize.js';
import { importFile, ImportError, MAX_UPLOAD_BYTES, SUPPORTED_EXTENSIONS } from './importer.js';

const MAX_EXPIRY_DAYS = 365;

// ---- access control -------------------------------------------------------------------------
// Single source of truth for "what is this user's role on this document?".
// Returns the document row plus `role`: 'owner' | 'manager' | 'editor' | 'viewer', or null when the
// user has no access. What each role may DO is decided in permissions.js. Routes answer 404 (not 403)
// for null so a document's existence is not leaked. A share whose expiry has passed grants nothing.
const ACCESS_SQL = `
  select d.id, d.title, d.content, d.version, d.created_at, d.updated_at, d.owner_id,
         o.name as owner_name, o.email as owner_email,
         case when d.owner_id = $2 then 'owner' else s.role end as role,
         s.expires_at as access_expires_at
  from documents d
  join users o on o.id = d.owner_id
  left join shares s on s.document_id = d.id and s.user_id = $2
                    and (s.expires_at is null or s.expires_at > now())
  where d.id = $1`;

async function getAccess(db, docId, userId) {
  const { rows } = await db.query(ACCESS_SQL, [docId, userId]);
  return rows[0]?.role ? rows[0] : null;
}

const serializeDoc = (r) => ({
  id: r.id,
  title: r.title,
  content: r.content,
  version: r.version,
  role: r.role,
  permissions: permissionsFor(r.role),
  accessExpiresAt: r.role === 'owner' ? null : r.access_expires_at,
  owner: { id: r.owner_id, name: r.owner_name, email: r.owner_email },
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function listShares(db, docId) {
  const { rows } = await db.query(
    `select u.id, u.name, u.email, s.role, s.expires_at,
            (s.expires_at is not null and s.expires_at <= now()) as expired
       from shares s join users u on u.id = s.user_id
      where s.document_id = $1
      order by u.name`,
    [docId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, role: r.role, expiresAt: r.expires_at, expired: r.expired }));
}

// Audit trail of who changed whose access, newest first.
async function listEvents(db, docId) {
  const { rows } = await db.query(
    `select e.id, e.action, e.role, e.expires_at, e.created_at,
            a.id as actor_id, a.name as actor_name, t.id as target_id, t.name as target_name
       from share_events e
       join users a on a.id = e.actor_id
       join users t on t.id = e.target_id
      where e.document_id = $1
      order by e.id desc
      limit 30`,
    [docId],
  );
  return rows.map((r) => ({
    id: Number(r.id), // bigint comes back as a string from pg
    action: r.action,
    role: r.role,
    expiresAt: r.expires_at,
    createdAt: r.created_at,
    actor: { id: r.actor_id, name: r.actor_name },
    target: { id: r.target_id, name: r.target_name },
  }));
}

const sameInstant = (a, b) => (a == null && b == null) || (a != null && b != null && new Date(a).getTime() === new Date(b).getTime());

// ---- app ------------------------------------------------------------------------------------
export function createApp({ db, sessionSecret, demoLogin = true, signUp = true, staticDir }) {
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
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store'); // answers are per-user; never let a shared cache keep them
    next();
  });

  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.get('/config', (_req, res) =>
    res.json({ supportedUploads: SUPPORTED_EXTENSIONS, maxUploadBytes: MAX_UPLOAD_BYTES, demoLogin, signUp }),
  );

  // -- auth (see auth.js) --
  api.post('/auth/register', async (req, res) => {
    if (!signUp) throw new HttpError(403, 'Creating accounts is turned off on this server.');
    res.status(201).json(await auth.register(req.body ?? {}));
  });

  api.post('/auth/login', async (req, res) => {
    res.json(await auth.login(req.body ?? {}));
  });

  // One-click demo accounts: only the seeded users, only when the deployment allows it.
  api.get('/auth/users', async (_req, res) => {
    if (!demoLogin) throw new HttpError(404, 'Not found.');
    res.json({ users: await auth.listDemoUsers() });
  });

  api.post('/auth/demo', async (req, res) => {
    if (!demoLogin) throw new HttpError(404, 'Not found.');
    res.json(await auth.demoLogin(req.body?.email));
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
              (select count(*)::int from shares x
                where x.document_id = d.id and (x.expires_at is null or x.expires_at > now())) as share_count
         from documents d
         join users o on o.id = d.owner_id
         left join shares s on s.document_id = d.id and s.user_id = $1
                           and (s.expires_at is null or s.expires_at > now())
        where d.owner_id = $1 or s.user_id = $1
        order by d.updated_at desc`,
      [req.user.id],
    );
    const items = rows.map((r) => ({
      id: r.id,
      title: r.title,
      role: r.role,
      permissions: permissionsFor(r.role),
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
    // Only people who may manage sharing get to see who else has access.
    const shares = can(doc.role, 'share') ? await listShares(db, doc.id) : [];
    res.json({ document: serializeDoc(doc), shares });
  });

  // Rename and/or edit. `version` is required: optimistic concurrency, so two people editing the same
  // document cannot silently overwrite each other.
  api.patch('/documents/:id', async (req, res) => {
    const doc = await getAccess(db, req.params.id, req.user.id);
    if (!doc) throw new HttpError(404, 'Document not found.');
    if (!can(doc.role, 'edit')) throw new HttpError(403, 'You have view-only access to this document.');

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
    if (!can(doc.role, 'delete')) throw new HttpError(403, 'Only the owner can delete a document.');
    await db.query('delete from documents where id = $1', [doc.id]);
    res.status(204).end();
  });

  // -- sharing (owner and managers) --
  async function requireSharer(req) {
    const doc = await getAccess(db, req.params.id, req.user.id);
    if (!doc) throw new HttpError(404, 'Document not found.');
    if (!can(doc.role, 'share')) throw new HttpError(403, 'You do not have permission to manage sharing on this document.');
    return doc;
  }

  const sharingState = async (docId) => ({ shares: await listShares(db, docId), events: await listEvents(db, docId) });

  const record = (docId, actorId, targetId, action, role, expiresAt) =>
    db.query(
      'insert into share_events (document_id, actor_id, target_id, action, role, expires_at) values ($1, $2, $3, $4, $5, $6)',
      [docId, actorId, targetId, action, role, expiresAt ?? null],
    );

  api.get('/documents/:id/sharing', async (req, res) => {
    const doc = await requireSharer(req);
    res.json(await sharingState(doc.id));
  });

  // Grant, change or renew someone's access.
  //   role           manager | editor | viewer, limited to what the caller may hand out (permissions.js)
  //   expiresInDays  omitted: keep the current expiry (none for a new share); null: never expires;
  //                  1..365: access ends that many days from now
  api.post('/documents/:id/shares', async (req, res) => {
    const doc = await requireSharer(req);
    const email = normalizeEmail(req.body?.email);
    const role = req.body?.role === undefined ? 'viewer' : req.body.role; // default only when omitted; an explicit bad value is an error
    if (!email) throw new HttpError(400, 'Enter the email of the person to share with.');
    if (!SHARE_ROLES.includes(role)) throw new HttpError(400, `Role must be one of: ${SHARE_ROLES.join(', ')}.`);
    if (!grantableRoles(doc.role).includes(role)) {
      throw new HttpError(403, `You cannot give someone the "${ROLE_LABELS[role]}" role. Ask the owner.`);
    }

    const setsExpiry = req.body !== null && typeof req.body === 'object' && Object.hasOwn(req.body, 'expiresInDays');
    const days = setsExpiry ? req.body.expiresInDays : null;
    if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= MAX_EXPIRY_DAYS)) {
      throw new HttpError(400, `"expiresInDays" must be a whole number from 1 to ${MAX_EXPIRY_DAYS}, or null.`);
    }

    const { rows } = await db.query('select id, name from users where email = $1', [email]);
    const target = rows[0];
    if (!target) throw new HttpError(404, 'No user with that email. They need to create an account first.');
    if (target.id === doc.owner_id) throw new HttpError(400, 'You already own this document.');

    const { rows: prev } = await db.query('select role, expires_at from shares where document_id = $1 and user_id = $2', [doc.id, target.id]);
    if (prev[0] && !canManageRole(doc.role, prev[0].role)) {
      throw new HttpError(403, `You cannot change ${target.name}'s access (they are a ${ROLE_LABELS[prev[0].role]}).`);
    }

    const { rows: saved } = await db.query(
      `insert into shares (document_id, user_id, role, expires_at)
       values ($1, $2, $3, case when $4::int is null then null else now() + make_interval(days => $4::int) end)
       on conflict (document_id, user_id) do update
         set role = excluded.role,
             expires_at = case when $5::boolean then excluded.expires_at else shares.expires_at end
       returning role, expires_at`,
      [doc.id, target.id, role, days, setsExpiry],
    );
    const now = saved[0];
    if (!prev[0]) await record(doc.id, req.user.id, target.id, 'granted', now.role, now.expires_at);
    else if (prev[0].role !== now.role || !sameInstant(prev[0].expires_at, now.expires_at)) {
      await record(doc.id, req.user.id, target.id, 'changed', now.role, now.expires_at);
    }
    res.status(201).json(await sharingState(doc.id));
  });

  api.delete('/documents/:id/shares/:userId', async (req, res) => {
    const doc = await requireSharer(req);
    const { rows } = await db.query('select role from shares where document_id = $1 and user_id = $2', [doc.id, req.params.userId]);
    if (rows[0]) {
      if (!canManageRole(doc.role, rows[0].role)) {
        throw new HttpError(403, `You cannot remove someone with the ${ROLE_LABELS[rows[0].role]} role.`);
      }
      await db.query('delete from shares where document_id = $1 and user_id = $2', [doc.id, req.params.userId]);
      await record(doc.id, req.user.id, req.params.userId, 'revoked', rows[0].role, null);
    }
    res.json(await sharingState(doc.id));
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
      if (err.headers) res.set(err.headers);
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
