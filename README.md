# Collab Docs

A lightweight collaborative document editor inspired by Google Docs: create and edit rich-text documents, import files, and share documents with other people. Built as a time-boxed full-stack take-home.

| | |
|---|---|
| **Frontend** | React + [TipTap](https://tiptap.dev) (ProseMirror) rich-text editor, built with Vite |
| **Backend** | Node.js + Express 5 |
| **Storage** | PostgreSQL. Embedded [PGlite](https://pglite.dev) locally (zero install), real Postgres (Supabase) via `DATABASE_URL` in production |
| **Tests** | Node's built-in test runner, 61 tests (`npm test`) |

| | |
|---|---|
| ![Sign in](docs/screenshots/1-login.png) | ![Documents](docs/screenshots/2-documents.jpg) |
| **Sign in / create account** (demo accounts as a shortcut) | **Documents**: owned and shared, with role badges |
| ![Editor](docs/screenshots/3-editor.jpg) | ![Share dialog](docs/screenshots/4-share-dialog.png) |
| **Editor** (owner view) | **Share dialog**: Manager role, expiry, activity log |
| ![View only](docs/screenshots/5-view-only.jpg) | ![Conflict](docs/screenshots/6-conflict.jpg) |
| **View only**: no toolbar, read-only text | **Edit conflict**: two people saved at once |
| ![Manager view](docs/screenshots/7-manager-view.png) | ![Access changed](docs/screenshots/8-access-changed.png) |
| **Manager**: can share, but only editor/viewer, and cannot touch other managers | **Demoted mid-edit**: the refused save explains why |

The interface was designed first as mockups (prompts in [`docs/design/DESIGN_PROMPT.md`](docs/design/DESIGN_PROMPT.md)) and then built to match; see "Design" in ARCHITECTURE.md. The screenshots above are taken from the running app.

## Quick start (2 minutes)

Requires **Node.js 20+** (developed on 24). No database or other service to install.

```bash
npm install
npm run build      # builds the React client into ./dist
npm start          # http://localhost:3001
```

The first start creates the embedded database in `./data/pglite` and seeds three demo users and three documents. Open <http://localhost:3001> and pick a user.

**Development mode** (hot reload), in two terminals:

```bash
npm run dev:server   # API on :3001
npm run dev:client   # Vite on :5173, proxies /api to :3001
```

**Tests:** `npm test` (about 5 seconds, in-memory database, nothing to set up).

## Accounts

You can **create your own account** (name, email, password) on the sign-in screen, or use one of three **one-click demo accounts** that need no password. Demo accounts exist only so a reviewer can compare roles quickly; the one-click entry can sign in *only* those three seeded users, never a real account (and `DEMO_LOGIN=false` turns it off).

| Demo user | Email | In the seed data |
|---|---|---|
| Alice Anderson | `alice@example.com` | Owns "Welcome to Collab Docs" and "Q1 planning notes" |
| Bob Brown | `bob@example.com` | **Editor** on "Welcome…"; owns a private document nobody else can open |
| Carol Chen | `carol@example.com` | **View-only** on both of Alice's documents |

### Try the sharing flow (about 90 seconds)

1. Sign in as **Alice** → open *Welcome to Collab Docs* → **Share** to see who has what, change a role, or add/remove people.
2. Sign out, sign in as **Bob** → the same document is under **Shared with me** with a "Can edit" badge. Edit it; it autosaves.
3. Sign in as **Carol** → same document, badge "View only": no toolbar, text is read-only. If Alice or Bob edits while Carol has it open, her view refreshes within about 6 seconds.
4. As Alice, remove Carol in the Share dialog. Carol's next refresh shows "You no longer have access".
5. Bob's private notes cannot be opened by anyone else, even with the link (the API answers 404).
6. **Roles beyond editor/viewer:** register a second account, then as Alice share a document with it as **Manager** for 7 days. Sign in as that account: it can edit and open **Share**, but its role list offers only *Can edit* / *View only*, Alice's other managers are locked, and the **Activity** list shows who changed what. Demote it while it is typing and its next save explains that access changed.

## What is implemented

**1. Creating and editing**
- New document, rename (title field in the top bar), edit in the browser, reopen from the list.
- Rich text: **bold**, *italic*, underline, headings (H1 to H3), bulleted and numbered lists, undo/redo, keyboard shortcuts (Ctrl+B/I/U, Ctrl+S saves immediately).
- **Autosave** about 0.7 s after you stop typing, with a visible status (`Unsaved changes…` → `Saving…` → `Saved`, or a clear error with Retry). Closing the tab with unsaved work asks first; the “All documents” link saves before it leaves.

**2. File upload**
- **Import file** on the documents screen turns an uploaded file into a **new editable document**.
- **Import file** in an open document's toolbar (shown only to people who can edit) **inserts the file's content at the cursor** of that existing draft. The server only converts and sanitizes it (`POST /api/documents/import/preview`, nothing is stored); the editor inserts it as an ordinary edit, so autosave, undo and the version check apply.
- Supported: **`.txt`, `.md` / `.markdown`, `.docx`**, up to 2 MB. This is stated next to both buttons and enforced on the server (unsupported type → 415, too large → 413, empty/corrupt → clear message).
- `.docx` headings, bold/italic/underline and lists are kept. Images and tables in Word files are not imported (text inside tables is kept). Legacy `.doc` is not supported.
- Sample files to try are in [`samples/`](samples).

**3. Sharing**
- Every document has one **owner**. The owner shares by email with **Can edit** or **View only**, changes a role later, or removes access.
- **Owned vs shared** is visible: two separate sections, role badges, "Owned by you · shared with 2 people" / "Shared by Alice Anderson".
- Access is enforced on the server for every request; the UI merely mirrors it. People with no access get a 404, so a document's existence is not leaked.

**4. Persistence**
- Documents and shares live in PostgreSQL. Content is stored as sanitized HTML, so formatting survives refresh and is the same for every viewer.
- Saves use a **version number** (optimistic concurrency). If two people save over each other, the second gets a clear banner ("Load latest" or "Keep mine") instead of silently overwriting.

**5. Quality**
- Input validation and consistent JSON errors on every route (bad JSON, missing fields, wrong types, oversized bodies, unknown ids).
- Server-side HTML sanitization (documents are rendered in other users' browsers), security headers including a CSP, an HttpOnly session cookie, CSRF checks and parameterised SQL only (see Authentication and security below).
- 61 automated tests: save/reopen with formatting, the whole sharing matrix (owner / manager / editor / viewer / stranger, revoke), accounts and sessions (hashing, token expiry and tampering, lockout), manager escalation limits, expiring access, the audit log, cookie flags, CSRF refusals, SQL-injection payloads plus a static check that no SQL is built from values, an upgrade test that migrates a database created by the previous release without losing a row, validation, stale-save conflict, sanitization, `.txt`/`.md`/`.docx` import including bad files, plus the production path (real `pg` driver over the wire, row level security, idempotent seeding, the Vercel handler, and a check that the server loads the way Vercel's loader does).
- Accessible basics: labelled controls, `aria-pressed` toolbar state, `role="alert"` errors, focus styles, Escape closes dialogs.

## Roles and permissions

| | owner | manager | editor | viewer |
|---|---|---|---|---|
| read | ✓ | ✓ | ✓ | ✓ |
| edit / rename | ✓ | ✓ | ✓ | |
| see who has access and the activity log | ✓ | ✓ | | |
| share / change / remove people | ✓ | **only below manager** | | |
| make someone a manager | ✓ | | | |
| delete the document | ✓ | | | |

- **No escalation:** nobody can grant a role at or above their own, or change or remove someone at or above their own. A manager can run day-to-day sharing but cannot promote themselves, create other managers, or touch the owner.
- **Time-limited access:** a share can expire after 1, 7 or 30 days (the API takes 1 to 365). Expired access behaves exactly like no access (404) and the owner can renew it.
- **Audit trail:** every grant, change and removal is recorded (who, whom, which role, until when) and shown to owners and managers.
- The server computes `permissions` for each document and the client draws its controls from that, so the rules live in one file ([`server/permissions.js`](server/permissions.js)) and every route re-checks them.

## Authentication and security

Real accounts, deliberately small:

- **Passwords** are hashed with scrypt (salted, Node's built-in `crypto`, constant-time comparison). Length 8 to 128. Wrong-email and wrong-password answer identically and take the same time.
- **Sessions** are signed tokens (HMAC-SHA256, 7 days) kept in an **HttpOnly, SameSite=Strict, Secure (on HTTPS)** cookie, with the `__Host-` prefix on HTTPS. Page scripts cannot read it (XSS cannot steal the session), the browser does not send it on cross-site requests (CSRF), and the token is never in a response body or in `localStorage`. Forged, altered, expired or old-format tokens are rejected; a token for a deleted user stops working; `POST /api/auth/logout` clears the cookie.
- **CSRF, second layer:** every state-changing request must come from this site: its `Origin` has to equal the server's own origin (otherwise 403), or `Sec-Fetch-Site` has to say same-origin. No CORS headers are sent.
- **SQL injection:** every query is parameterised (`$1`, `$2`, ...), so values never become SQL text. `test/security.test.js` throws hostile payloads at every input and also fails if any SQL template literal interpolates a value.
- **Lockout:** 5 wrong passwords within 15 minutes lock that account for 5 minutes. This stops password guessing but means someone can lock a known email out; there is no per-IP limit because that needs shared state a free deployment lacks.
- **Not built:** email verification, password reset, MFA. The sign-up form says so and asks people not to reuse a real password.
- **Upgrade safe:** the schema is a list of idempotent statements run on every start, so a database from the earlier release is upgraded in place (new columns, `manager` role, audit table, row level security) with every row kept; the existing demo users are flagged as demo accounts.

## Configuration

All optional (see [`.env.example`](.env.example)):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | HTTP port |
| `DATABASE_URL` | unset | Postgres connection string. Unset = embedded PGlite in `DATA_DIR` |
| `DATA_DIR` | `./data/pglite` | Where PGlite keeps its files |
| `DATABASE_SSL` | on for remote hosts | Set to `off` to disable TLS to the database |
| `SESSION_SECRET` | random per start | Signs session tokens. Set it in production or everyone is signed out on each restart |
| `DEMO_LOGIN` | `true` | One-click demo accounts on/off (the seeded users only; real accounts are never affected) |
| `ALLOW_SIGNUP` | `true` | Set to `false` to stop new accounts being created |

## Deploying (Vercel + Supabase)

On Vercel the static client is served from `dist/` and the API runs as **one serverless function** (`api/index.js`, the same Express app). All state lives in **Supabase Postgres**; nothing is kept in the function.

1. **Supabase:** create a project, open **Connect**, and copy the **Transaction pooler** connection string (port `6543`, user `postgres.<project-ref>`). Do **not** use the "Direct connection" string: on the free plan it is IPv6-only, and serverless platforms need the pooler. Percent-encode any special characters in the database password.
2. **Vercel:** import the GitHub repo (framework preset *Other*; [`vercel.json`](vercel.json) already sets the build command, output folder and the `/api/*` rewrite). Add two environment variables:
   - `DATABASE_URL` = the pooler string from step 1
   - `SESSION_SECRET` = a long random string (e.g. `openssl rand -hex 32`)
3. **Region:** `vercel.json` pins the function to Tokyo (`hnd1`) to sit next to a Supabase project in `ap-northeast-1`. If your Supabase project is elsewhere, change `regions` to the nearest Vercel region (a function far from its database makes every request slow).
4. **Deploy.** The first request creates the tables and seeds the demo users and documents, so the sharing flow can be reviewed straight away.

Security notes for Supabase: the tables are created with **row level security enabled and no policies**, which blocks Supabase's public REST API from reading or writing them. Only this server (connecting as the table owner) can. The connection is encrypted (TLS); the server certificate is not verified, because Supabase's CA is not in Node's default trust store (`sslmode=require` semantics).

Any container host also works with the included [`Dockerfile`](Dockerfile), and without `DATABASE_URL` the long-running server (`npm start`) falls back to embedded PGlite.

> **Verification note.** Verified locally: the full SQL and API against PostgreSQL (embedded PGlite); the **real `pg` driver over the Postgres wire protocol** and the **Vercel handler** (`test/pg-driver.test.js`); an upgrade of a database made by the previous release (`test/migration.test.js`); and a production-only dependency install. The deployed Supabase + Vercel path was exercised end to end for the previous release (sign-in, edit, share, revoke, stale-save 409, permission errors); the accounts, manager role and expiry release was then checked live (15 of 15 API checks). The cookie-session, CSRF and layered-architecture release was verified locally (a real-browser sign-in, reload, edit and sign-out run) and then live after deployment (cookie flags, session, forged cross-origin request refused, sign-out). The latest change, **import into an open draft**, was verified locally (61 tests and a 7-check real-browser run) and should be re-checked live after it is deployed.

## Project layout

```
server/
  index.js        local entry: config, DB, seed, listen
  app.js          composition root: builds repositories -> services -> routes and wires middleware
  routes/         HTTP adapters only (parse, call a service, serialise): auth, documents, sharing, system
  services/       use cases and rules, no Express: auth, access, documents, sharing
  repositories/   all SQL, parameterised: users, documents, shares
  http/           session cookie, security headers + CSRF origin check, error handler, serializers
  tokens.js       sign / verify the session token
  permissions.js  the role x action matrix and escalation rules (pure, no I/O)
  passwords.js    scrypt hashing (salted, constant-time compare)
  db.js           PGlite or pg behind one query() interface, schema
  importer.js     .txt / .md / .docx -> HTML (one converter per type)
  sanitize.js     HTML allow-list (same elements the editor can produce)
  seed.js         demo users and documents (idempotent)
  errors.js       HttpError
api/index.js    Vercel serverless entry: the same Express app, lazily initialised
vercel.json     build output, /api rewrite, security headers
client/src/
  App.jsx                      tiny hash router + session
  components/Editor.jsx        editor, toolbar, autosave state machine, conflict + live-refresh handling
  components/DocList.jsx       owned/shared lists, new, import (new document), delete
  components/ShareDialog.jsx   sharing UI
  components/Icons.jsx         inline SVG icons (no icon library)
  components/Avatar.jsx        initials avatar with a stable colour per person
  fonts.css, styles.css        self-hosted fonts and the whole stylesheet (design tokens in :root)
docs/design/DESIGN_PROMPT.md   the design-system and per-screen prompts the mockups came from
docs/screenshots/              screenshots taken from the running app
test/                          61 tests in 8 files: api, roles, permissions, auth, security, migration,
                               pg-driver (real pg driver + Vercel handler), vercel-loader; helpers/ holds a cookie-aware client
samples/                       files to try the import with
```

## API summary

Sign-in sets the session cookie; every route except health, config and sign-in/sign-up needs it. State-changing requests must be same-origin.

| Method and path | Purpose |
|---|---|
| `POST /api/auth/register` · `/login` · `/logout` | create account, sign in (sets the cookie), sign out (clears it) |
| `GET /api/me` · `GET /api/auth/users` · `POST /api/auth/demo` | current user; demo accounts and one-click entry |
| `GET /api/documents` | `{ owned, shared }` for the current user |
| `POST /api/documents` | create |
| `POST /api/documents/import` | multipart `file` → new document |
| `POST /api/documents/import/preview` | multipart `file` → `{ title, content }` (sanitized HTML, nothing stored); the editor inserts it into the open draft |
| `GET /api/documents/:id` | document + role (+ share list for the owner) |
| `PATCH /api/documents/:id` | rename / edit; needs `version`; 409 when stale; 403 for viewers |
| `DELETE /api/documents/:id` | owner only |
| `GET /api/documents/:id/sharing` | owner/manager: people and activity log |
| `POST /api/documents/:id/shares` | owner/manager: grant or change `{ email, role, expiresInDays? }` |
| `DELETE /api/documents/:id/shares/:userId` | owner/manager: revoke |

## Known limits (deliberate; see ARCHITECTURE.md)

- No live co-editing (cursors / CRDT). Collaboration is "save safely, notice others' changes within seconds".
- Sharing needs the person to already have an account; there are no invite emails.
- No document history, comments, or export.
- Accounts have no email verification, password reset or MFA (they need an email service), and the sign-in lockout is per account, not per IP. Ownership cannot be transferred.
- The client bundle is a single ~640 kB file (203 kB gzipped); not code-split.
