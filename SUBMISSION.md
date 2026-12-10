# Submission: Collab Docs (Ajaia Full Stack Product Engineer assignment)

**Candidate:** Ameer Sultan

## Links

- **Live product:** `LIVE_URL_TO_BE_ADDED`
- **Walkthrough video (3-5 min):** `VIDEO_URL_TO_BE_ADDED` (also in `VIDEO_URL.txt`)
- **Source / Drive folder:** this folder

## Test accounts (no passwords; pick a user on the sign-in screen)

| User | Email | Role in the seed data |
|---|---|---|
| Alice Anderson | alice@example.com | Owns *Welcome to Collab Docs* and *Q1 planning notes* |
| Bob Brown | bob@example.com | **Editor** on *Welcome…*; owns a private document |
| Carol Chen | carol@example.com | **View-only** on both of Alice's documents |

Fastest sharing check: sign in as Alice → open *Welcome to Collab Docs* → **Share**; then sign in as Bob (can edit) and Carol (read-only).

## What is included

| File / folder | What it is |
|---|---|
| `README.md` | Setup and run instructions, feature list, API summary, known limits |
| `ARCHITECTURE.md` | Architecture note: what was prioritised and why, trade-offs, what is next |
| `AI_WORKFLOW.md` | AI-native workflow note: tools, where AI helped, what was changed/rejected, how it was verified |
| `SUBMISSION.md` | This file |
| `VIDEO_URL.txt` | Walkthrough video URL |
| `server/` | Node + Express API, access control, import, sanitization, database layer, seed |
| `client/` | React + TipTap editor UI (Vite) |
| `test/api.test.js` | 10 automated API tests |
| `samples/` | `.md`, `.txt` and `.docx` files to try the import |
| `docs/screenshots/` | Screenshots of sign-in, documents list, editor and share dialog |
| `Dockerfile`, `render.yaml`, `.env.example` | Deployment and configuration |
| `package.json`, `package-lock.json`, `vite.config.js` | Project definition |

## Run locally

```bash
npm install
npm run build
npm start          # http://localhost:3001  (embedded Postgres, auto-seeded)
npm test           # 10 API tests, ~4 s
```

Needs Node.js 20+. No database or account required.

## What works end to end

- **Create / rename / edit / save / reopen** documents; rich text: bold, italic, underline, H1-H3, bulleted and numbered lists, undo/redo. Autosave with a visible save state; formatting survives refresh.
- **File upload**: `.txt`, `.md`, `.docx` (max 2 MB) become a new editable document. Supported types are shown in the UI and enforced on the server with clear errors.
- **Sharing**: owner grants *Can edit* or *View only* by email, changes or revokes it; owned and shared documents are shown separately with role badges. Permissions are enforced on the server (viewer edit → 403; no access → 404).
- **Persistence**: PostgreSQL (embedded PGlite locally, `DATABASE_URL` in production). Stale saves are rejected with a "Load latest / Keep mine" choice rather than silently overwriting. Open pages pick up collaborators' changes (and revoked access) within about 6 seconds.
- **Quality**: validation and JSON errors on every route, HTML sanitization, security headers, 10 automated tests, README, architecture note, AI note.

## What is partial or not done

- No live co-editing (cursors / CRDT); collaboration is save-safely + refresh-within-seconds.
- Sharing requires the person to already have an account (no email invites). Sign-in is a demo user picker.
- Word import keeps text, headings, emphasis and lists; images and tables are not imported. Legacy `.doc` is unsupported. Import creates a new document; importing into an existing draft is not built.
- No version history, comments or export; no rate limiting.
- The `pg` driver path and the Docker image were not run on the build machine; the same SQL was fully tested on embedded Postgres (PGlite). See README "Verification note".

## With another 2-4 hours

1. Document version history with restore (builds on the existing version counter).
2. Presence ("Bob is editing") over SSE/WebSocket, replacing polling.
3. Export to Markdown/PDF and import into an existing document.
4. Real authentication and email invites; login rate limiting.
5. A Playwright end-to-end test for the sharing flow; code-split the editor bundle.
