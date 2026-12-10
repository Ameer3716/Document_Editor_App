# Architecture note

## What I prioritised, and why

The brief says "depth in a few important areas over shallow coverage". I treated the *shared document* as the product and made four things solid before anything else:

1. **The edit → save → reopen loop** must never lose or corrupt work. Autosave, a visible save state, and optimistic concurrency exist for that.
2. **Access control must be real, not cosmetic.** One server-side function decides what a user may do with a document; every route goes through it.
3. **Formatting must survive and be safe.** Rich text is stored as HTML and shown to other people, so it is sanitized on write.
4. **Something a reviewer can run in two minutes.** One Node process, one command, seeded users, no external service required.

Everything else was cut on purpose (see "Deliberately not built").

## Shape of the system

```
Browser (React + TipTap)  ──JSON/HTTPS──►  Express API  ──SQL──►  PostgreSQL
  autosave queue, role-aware UI             auth, getAccess(), sanitize, import   (PGlite locally, pg in prod)
```

One deployable: Express serves the API under `/api` and the built client from `dist/`. No separate frontend host, no CORS.

### Design

The UI was designed before it was styled: a written design system (warm paper canvas, white surfaces, a single indigo accent, Inter for the interface and Newsreader for document text) plus one prompt per screen produced six mockups, and the client was then built to match them (`docs/design/DESIGN_PROMPT.md`). Decisions that are not obvious from the code:

- **Tokens at the top of one stylesheet.** The palette, fonts, shadows and top-bar height are CSS custom properties on `:root` in `client/src/styles.css` (a few one-off hover tints are written directly in their rules). Components use class names; the only inline style is the per-person avatar colour.
- **Fonts are self-hosted** (`@fontsource-variable`, Latin subset, bundled by Vite). The production CSP is `default-src 'self'`, which would block Google Fonts, and self-hosting also avoids a third-party request. Cost: about 170 KB of font files.
- **Icons are inline SVG** in one small file instead of an icon dependency.
- **Roles are readable at a glance**: the same three badges (Owner, Can edit, View only) appear in the list, the editor header and the share dialog, and a view-only page drops the toolbar and Share button entirely rather than disabling them.
- **Responsive**: the sign-in page stacks below 860 px; below 640 px the save status collapses to its icon (the words stay available to screen readers) and the back button to an arrow. Checked at 375 px on the sign-in, list and editor pages with no horizontal overflow.

### Data model

```
users      (id, email unique, name)
documents  (id, owner_id → users, title, content html, version int, created_at, updated_at)
shares     (document_id → documents, user_id → users, role 'manager'|'editor'|'viewer', expires_at null)   PK (document_id, user_id)
share_events (document → documents, actor → users, target → users, action granted|changed|revoked, role, expires_at)
```

- **One owner per document**, stored on the document. `shares` only ever holds *other* people, so "owner" can never be revoked or demoted by accident.
- Four roles: `owner` (implicit, one per document), `manager` (edit + manage sharing, below owner), `editor`, `viewer`. The brief lists richer roles as an optional stretch; this is it. Users also carry `password_hash`, `is_demo` and lockout counters.
- Cascading deletes: deleting a document removes its shares.

### Access control

`access.find(docId, userId)` (`services/access.js`, backed by one query in `repositories/documents.js`) is one SQL join returning the document plus the caller's role (`owner`, `manager`, `editor`, `viewer`) or nothing; a share whose `expires_at` has passed is simply not joined, so expired access *is* no access. What each role may do lives in `server/permissions.js` (pure functions, exhaustively tested) and every route asks it.

| Action | owner | manager | editor | viewer | no access |
|---|---|---|---|---|---|
| read | ✓ | ✓ | ✓ | ✓ | 404 |
| edit / rename | ✓ | ✓ | ✓ | 403 | 404 |
| see people + activity, share / change / remove | ✓ | ✓ (below manager only) | 403 | 403 | 404 |
| make a manager, delete the document | ✓ | 403 | 403 | 403 | 404 |

**Escalation rule:** an actor may grant a role only if it is strictly below their own, and may change or remove only people strictly below them. So a manager cannot create managers, promote themselves, or touch another manager or the owner (403). Every grant, change and removal writes a `share_events` row, shown to owners and managers. The document response includes `permissions` so the client draws only controls that will work; it is courtesy, the routes re-check.

"No access" is a 404, not a 403, so ids do not reveal which documents exist. The client hides controls the user cannot use, but that is only courtesy: the API enforces it, and tests assert it (viewer edit → 403, stranger → 404, revoked share → 404 immediately).

### Saving and concurrency

- The editor keeps a small **save state machine**: `saved → dirty → saving → saved | error | conflict`.
- Edits are debounced (about 0.7 s) and sent through a **single-file queue**, so requests never overlap and each carries the version returned by the previous one.
- Every `PATCH` includes the `version` it was based on; the update is `… WHERE id = $1 AND version = $2` and bumps the version. If someone else saved first, nothing is written and the API answers **409**. The user sees a banner with two explicit choices: *Load latest* (drop my edits) or *Keep mine* (overwrite). This is the cheapest mechanism that guarantees no silent data loss.
- Idle editors poll every 6 s and adopt a newer version only when there is nothing unsaved locally. That is why a viewer sees an owner's edit appear without refreshing, and why a revoked user gets told.

### Rich text and persistence format

TipTap (ProseMirror) produces HTML. I store **sanitized HTML** because it round-trips the editor exactly, renders anywhere, and needs no converter. Alternative considered: store ProseMirror JSON. It is more precise but unreadable to anything else and still needs sanitizing for HTML export; not worth it at this scope.

Because stored HTML is rendered into *other users'* browsers, `sanitize-html` runs on **every write** (create, edit, import) with an allow-list equal to the elements the editor can produce (headings, paragraphs, lists, bold/italic/underline, code, quotes, links with http/https/mailto only). Tested: `<script>`, inline handlers, `javascript:` URLs and `<img onerror>` are removed.

### File import

Upload → server converts to HTML → sanitized → a new document owned by the uploader. `.txt` (paragraph per blank line, HTML-escaped), `.md` via `marked`, `.docx` via `mammoth` (semantic conversion: headings, emphasis, lists). Limits and supported types are shown in the UI and enforced on the server with specific error messages. I chose importing over "attachment" because it makes the upload part of the editing workflow instead of a side feature. Two entry points share the same converters: the document list creates a *new* document, and the editor's **Import file** button inserts the converted content at the cursor of an *existing* draft. The second one is deliberately stateless on the server (`POST /documents/import/preview` converts and sanitizes, stores nothing): the editor inserts the HTML as a normal edit, so permissions (only editable documents show the button), autosave, undo and the version check come for free instead of a second write path.

### Database choice

PostgreSQL everywhere, with two drivers behind one `query(sql, params)` function:

- **PGlite** (Postgres compiled to WASM) when `DATABASE_URL` is unset: no install for a reviewer, persists to a folder, in-memory in tests.
- **`pg`** when `DATABASE_URL` is set: any managed Postgres; the live deployment uses **Supabase**.

Why not SQLite? It would be just as easy locally but free hosting tiers have ephemeral disks, so a deployed instance would lose its data on restart. Using one SQL dialect everywhere avoids "works on my machine" differences.

### Deployment shape (Vercel + Supabase)

The same Express app runs in two ways: as a long-running server (`server/index.js`, local and container hosts) and as a **Vercel serverless function** (`api/index.js`). The function holds no state: it initialises once per warm instance (connect, create tables if missing, seed if empty) and every request then goes through the same routes and the same `getAccess()` check. Choices that follow from running serverless on Supabase:

- **Transaction pooler, one connection per instance.** Serverless instances are many and short-lived; Supabase's pooler (port 6543) multiplexes them. The direct connection is IPv6-only on the free plan, so it is not usable from Vercel.
- **No named prepared statements** (the pooler does not support them in transaction mode). `pg` only uses them when asked, and the code never asks.
- **Idempotent seeding** with fixed ids and `ON CONFLICT DO NOTHING`, so two cold starts racing to seed cannot duplicate data.
- **Row level security on, no policies.** Supabase auto-exposes `public` tables through its REST API; with RLS enabled and no policies that API can read nothing, and only this server (the table owner) can.
- **Pool `error` listener.** Poolers drop idle connections; an unhandled pool error would otherwise crash the instance.
- **Static client on Vercel's CDN**, API under `/api/*` via one rewrite. Upload size stays below Vercel's 4.5 MB request cap (the app limit is 2 MB).

### Code structure

`routes` (HTTP only) -> `services` (use cases and rules, no Express) -> `repositories` (all SQL) -> `db`, wired in one composition root (`app.js`). Each layer gets its collaborators as arguments, so a service can be tested with a fake repository and the database driver can change without touching a route. Patterns in use: Repository, Service layer, dependency injection with a composition root, Strategy (one converter per import type, one `query()` adapter for pg and PGlite), Policy (`permissions.js`), DTO mappers (`http/serializers.js`) and middleware chains (security headers, origin check, error handler).

### Authentication

Real email + password accounts, kept deliberately small (`services/auth.js`, `tokens.js`, `passwords.js`, `http/session.js`):

- scrypt password hashes (salted, constant-time compare); identical timing and message for unknown email and wrong password.
- Session tokens carry `{sub, iat, exp}`, signed with HMAC-SHA256, 7-day expiry, constant-time verification. Stateless, so they work on serverless. They travel only in an **HttpOnly, SameSite=Strict, Secure** cookie (`__Host-` prefixed on HTTPS), never in a response body or `localStorage`, so XSS cannot read them and other sites cannot make the browser send them. Defence in depth against CSRF: state-changing requests must carry a same-origin `Origin` (or `Sec-Fetch-Site: same-origin`). Cost: logout clears the cookie but a copied token stays valid until expiry (no server-side revocation list).
- All SQL is parameterised and lives in `repositories/`; a test fails if any SQL string is built from a value.
- 5 failures in 15 minutes lock an account for 5 minutes (returns 429). Trade-off: a known email can be locked out by someone else; there is no per-IP limit (needs shared state).
- Demo accounts (`is_demo`, no password) can be entered with one click via `POST /auth/demo`, which can only ever sign in those users and can be switched off. The password form can never sign in to them.
- Not built: email verification, password reset, MFA (all need email delivery).

## Trade-offs I made knowingly

| Decision | Why | Cost |
|---|---|---|
| Autosave + version check instead of real-time co-editing | Real-time (CRDT/OT) is a project by itself and would eat the whole time box | Two people editing at the same moment get a conflict banner, not merged cursors |
| Polling (6 s) instead of WebSockets | One less moving part; correct enough for "shared document" | Up to 6 s before changes appear |
| Share by existing user email | Demonstrates the grant/revoke logic without an email system | No invites for people without an account |
| HTML storage | Round-trips the editor, readable, simple | Needs sanitizing (done) |
| One bundle, no code-splitting | Simplicity | ~640 kB (203 kB gzip) first load |
| Hash routing (`#/doc/:id`) | Static hosting friendly, zero router dependency | Not pretty URLs |

## Deliberately not built

Live cursors/presence, comments and suggestions, version history, export to PDF/Markdown, email verification / password reset / MFA, email invites, per-IP rate limiting, ownership transfer, image/table import from Word.

## What I would build next with another 2 to 4 hours

1. **Version history** (rows in a `document_versions` table written on save, with a restore button), the natural payoff of the existing version counter.
2. **Presence** ("Bob is editing") over a small WebSocket or SSE channel, replacing polling and shrinking the conflict window.
3. **Export to Markdown/PDF**.
4. **Real authentication** and invite-by-email, plus login rate limiting.
5. Code-split the editor and add an end-to-end browser test (Playwright) for the share flow on top of the API tests.
