# Collab Docs

A lightweight collaborative document editor inspired by Google Docs: create and edit rich-text documents, import files, and share documents with other people. Built as a time-boxed full-stack take-home.

| | |
|---|---|
| **Frontend** | React + [TipTap](https://tiptap.dev) (ProseMirror) rich-text editor, built with Vite |
| **Backend** | Node.js + Express 5 |
| **Storage** | PostgreSQL. Embedded [PGlite](https://pglite.dev) locally (zero install), real Postgres via `DATABASE_URL` in production |
| **Tests** | Node's built-in test runner, 10 API tests (`npm test`) |

![Documents](docs/screenshots/2-documents.jpg)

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

**Tests:** `npm test` (about 4 seconds, in-memory database, nothing to set up).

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
- **Autosave** about 0.7 s after you stop typing, with a visible status (`Unsaved changes…` → `Saving…` → `✓ Saved`, or a clear error with Retry). Closing the tab with unsaved work asks first; the “All documents” link saves before it leaves.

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
- 10 automated API tests: save/reopen with formatting, the whole sharing matrix (owner / editor / viewer / stranger, revoke), validation, stale-save conflict, sanitization, and `.txt`/`.md`/`.docx` import including bad files.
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
| `SESSION_SECRET` | random per start | Signs login tokens. Set it in production or everyone is signed out on each restart |
| `DEMO_LOGIN` | `true` | Demo user picker on/off |

## Deploying

A [`Dockerfile`](Dockerfile) (multi-stage, production dependencies only) and a Render blueprint ([`render.yaml`](render.yaml)) are included. Any host that runs a container works:

1. Create a free Postgres (for example [Neon](https://neon.tech)) and copy its connection string.
2. Deploy this repo as a Docker web service (Render: *New → Blueprint*), set `DATABASE_URL`, and let `SESSION_SECRET` be generated.
3. On first boot the app creates its tables and seeds the demo users, so the sharing flow can be reviewed immediately.

Without `DATABASE_URL` the app runs on embedded PGlite, which is fine for review but lives on the host's disk (ephemeral on free tiers).

> **Verification note.** Everything above was run locally against PGlite, which is real PostgreSQL compiled to WebAssembly, so the SQL is Postgres. The `pg` driver path (`DATABASE_URL`) uses the same SQL and the same `query()` interface but was not run locally because no Postgres or Docker engine was available on the build machine; it is exercised for the first time on deploy.

## Project layout

```
server/
  index.js      entry: config, DB, seed, listen
  app.js        routes + access control (getAccess is the single source of truth for permissions)
  db.js         PGlite or pg behind one query() interface, schema
  auth.js       mocked login + signed tokens
  importer.js   .txt / .md / .docx -> HTML
  sanitize.js   HTML allow-list (same elements the editor can produce)
  seed.js       demo users and documents
client/src/
  App.jsx                      tiny hash router + session
  components/Editor.jsx        editor, toolbar, autosave state machine, conflict + live-refresh handling
  components/DocList.jsx       owned/shared lists, new, import, delete
  components/ShareDialog.jsx   sharing UI
test/api.test.js               10 API tests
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
