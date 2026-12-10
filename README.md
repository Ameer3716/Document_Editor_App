# Collab Docs

A lightweight collaborative document editor inspired by Google Docs: create and edit rich-text documents, import files, and share documents with other people. Built as a time-boxed full-stack take-home.

| | |
|---|---|
| **Frontend** | React + [TipTap](https://tiptap.dev) (ProseMirror) rich-text editor, built with Vite |
| **Backend** | Node.js + Express 5 |
| **Storage** | PostgreSQL. Embedded [PGlite](https://pglite.dev) locally (zero install), real Postgres (Supabase) via `DATABASE_URL` in production |
| **Tests** | Node's built-in test runner, 17 tests (`npm test`) |

| | |
|---|---|
| ![Sign in](docs/screenshots/1-login.jpg) | ![Documents](docs/screenshots/2-documents.jpg) |
| **Sign in** (demo user picker) | **Documents**: owned and shared, with role badges |
| ![Editor](docs/screenshots/3-editor.jpg) | ![Share dialog](docs/screenshots/4-share-dialog.jpg) |
| **Editor** (owner view) | **Share dialog**: people, roles, remove |
| ![View only](docs/screenshots/5-view-only.jpg) | ![Conflict](docs/screenshots/6-conflict.jpg) |
| **View only**: no toolbar, read-only text | **Edit conflict**: two people saved at once |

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

## Demo accounts

Sign-in is a user picker (no passwords; see "Why mocked auth" below).

| User | Email | In the seed data |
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

## What is implemented

**1. Creating and editing**
- New document, rename (title field in the top bar), edit in the browser, reopen from the list.
- Rich text: **bold**, *italic*, underline, headings (H1 to H3), bulleted and numbered lists, undo/redo, keyboard shortcuts (Ctrl+B/I/U, Ctrl+S saves immediately).
- **Autosave** about 0.7 s after you stop typing, with a visible status (`Unsaved changes…` → `Saving…` → `Saved`, or a clear error with Retry). Closing the tab with unsaved work asks first; the “All documents” link saves before it leaves.

**2. File upload**
- **Import file** on the documents screen turns an uploaded file into a **new editable document**.
- Supported: **`.txt`, `.md` / `.markdown`, `.docx`**, up to 2 MB. This is stated next to the button and enforced on the server (unsupported type → 415, too large → 413, empty/corrupt → clear message).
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
- Server-side HTML sanitization (documents are rendered in other users' browsers), security headers including a CSP.
- 17 automated tests: save/reopen with formatting, the whole sharing matrix (owner / editor / viewer / stranger, revoke), validation, stale-save conflict, sanitization, `.txt`/`.md`/`.docx` import including bad files, plus the production path (real `pg` driver over the wire, row level security, idempotent seeding, the Vercel handler, and a check that the server loads the way Vercel's loader does).
- Accessible basics: labelled controls, `aria-pressed` toolbar state, `role="alert"` errors, focus styles, Escape closes dialogs.

## Why mocked auth

The brief allows seeded accounts. A real signup/password/reset flow would consume the time box without showing anything the evaluation is about. So `POST /api/auth/login` takes an email of a seeded user and returns an HMAC-signed token. **Authorization is real**: every API route resolves the user from the token and checks that user's role on the document server-side. Replacing `login` with an identity provider would not change anything else. Set `DEMO_LOGIN=false` to switch the demo picker off.

## Configuration

All optional (see [`.env.example`](.env.example)):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | HTTP port |
| `DATABASE_URL` | unset | Postgres connection string. Unset = embedded PGlite in `DATA_DIR` |
| `DATA_DIR` | `./data/pglite` | Where PGlite keeps its files |
| `DATABASE_SSL` | on for remote hosts | Set to `off` to disable TLS to the database |
| `SESSION_SECRET` | random per start | Signs login tokens. Set it in production or everyone is signed out on each restart |
| `DEMO_LOGIN` | `true` | Demo user picker on/off |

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

> **Verification note.** Locally verified: the full SQL and API against PostgreSQL (embedded PGlite); the **real `pg` driver over the Postgres wire protocol** and the **Vercel handler** (`test/pg-driver.test.js`: schema, row level security, idempotent seeding, sign-in, edit, sharing, permissions, 409 conflicts); and a production-only dependency install. **Not verified until first deploy:** a live Supabase connection (TLS, pooler) and Vercel's `/api/*` rewrite and bundling. After deploying, sign in as Alice, edit a document, and check it as Bob and Carol.

## Project layout

```
server/
  index.js      entry: config, DB, seed, listen
  app.js        routes + access control (getAccess is the single source of truth for permissions)
  db.js         PGlite or pg behind one query() interface, schema
  auth.js       mocked login + signed tokens
  importer.js   .txt / .md / .docx -> HTML
  sanitize.js   HTML allow-list (same elements the editor can produce)
  seed.js       demo users and documents (idempotent)
api/index.js    Vercel serverless entry: the same Express app, lazily initialised
vercel.json     build output, /api rewrite, security headers
client/src/
  App.jsx                      tiny hash router + session
  components/Editor.jsx        editor, toolbar, autosave state machine, conflict + live-refresh handling
  components/DocList.jsx       owned/shared lists, new, import, delete
  components/ShareDialog.jsx   sharing UI
  components/Icons.jsx         inline SVG icons (no icon library)
  components/Avatar.jsx        initials avatar with a stable colour per person
  fonts.css, styles.css        self-hosted fonts and the whole stylesheet (design tokens in :root)
docs/design/DESIGN_PROMPT.md   the design-system and per-screen prompts the mockups came from
docs/screenshots/              screenshots taken from the running app
test/api.test.js               10 API tests (in-memory Postgres)
test/pg-driver.test.js         4 tests: real pg driver + Vercel handler over the Postgres wire protocol
samples/                       files to try the import with
```

## API summary

All routes except login need `Authorization: Bearer <token>`.

| Method and path | Purpose |
|---|---|
| `POST /api/auth/login` · `GET /api/auth/users` | demo sign-in |
| `GET /api/documents` | `{ owned, shared }` for the current user |
| `POST /api/documents` | create |
| `POST /api/documents/import` | multipart `file` → new document |
| `GET /api/documents/:id` | document + role (+ share list for the owner) |
| `PATCH /api/documents/:id` | rename / edit; needs `version`; 409 when stale; 403 for viewers |
| `DELETE /api/documents/:id` | owner only |
| `POST /api/documents/:id/shares` | owner: grant or change `{ email, role }` |
| `DELETE /api/documents/:id/shares/:userId` | owner: revoke |

## Known limits (deliberate; see ARCHITECTURE.md)

- No live co-editing (cursors / CRDT). Collaboration is "save safely, notice others' changes within seconds".
- Sharing needs the person to already have an account; there are no invite emails.
- No document history, comments, or export.
- Mocked sign-in; no rate limiting.
- The client bundle is a single ~640 kB file (203 kB gzipped); not code-split.
