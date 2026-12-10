# AI workflow note

## Which AI tools were used

- **Claude Code** (CLI agent, model *Claude Sonnet 5.5*): wrote the application, the tests and the documentation in one session, ran them, and fixed what broke.
- **Claude in Chrome** (browser automation, driven by the same session): used the running app like a user: signing in as different people, typing, clicking the toolbar, uploading a file, and watching what the screen did.

- **Google Gemini image generation ("Nano Banana")**, driven through the browser by the same session: used for **design mockups only**. It was given a written design system plus one prompt per screen (sign-in, document list, editor, share dialog, view-only page, edit conflict) and returned six consistent 16:9 mockups, which the interface was then rebuilt to match. The prompts are in `docs/design/DESIGN_PROMPT.md`; the generated images themselves are not committed and no generated image is shipped in the app. The screenshots in `docs/screenshots/` are taken from the running app, not generated.

No other AI tool was used.

## Where AI materially sped things up

- **Scaffolding and wiring**: Express routes, the SQL schema, the React components, TipTap setup and the CSS came out in one pass instead of an afternoon of boilerplate.
- **The test matrix**: the sharing permission table (owner / editor / viewer / stranger × read / edit / share / delete) is tedious to write by hand and easy to get half-right. Generating it and then running it caught nothing wrong, but it now pins the behaviour down.
- **Cross-checking library behaviour**: TipTap v3 differs from v2 in several details. The agent read the installed type definitions (e.g. `setContent` options, `setEditable`, StarterKit's bundled extensions) instead of guessing from memory.
- **Checking the hosting platform's current docs**: before adding the Vercel + Supabase setup, the agent read Supabase's current connection guide. That corrected the first instinct (use the direct connection string): it is IPv6-only on the free plan, so serverless needs the transaction pooler; and it confirmed `sslmode=require` semantics and that named prepared statements are unsupported there.
- **Design before styling**: asking for mockups first made visual decisions (palette, type pairing, badge colours, spacing, what a conflict should look like) cheap to review and change, instead of tuning CSS blind. The mockups were treated as a reference, not a spec: where the app needed something they did not show (phone layout, focus states, the save-status wording), that was decided and checked in the running app.
- **Realistic end-to-end checking**: building a minimal `.docx` in memory for the import test, and replaying a "two people saved at once" situation to watch the conflict banner.

## What AI-generated output was changed or rejected

**Design options considered and rejected**

- *`contenteditable` + `document.execCommand`* for the editor: deprecated API and poor list/heading handling → TipTap/ProseMirror.
- *Real-time CRDT co-editing (Yjs)*: impressive, but it would have consumed the whole time box and the brief explicitly says not to chase Google Docs parity → autosave + version check + polling.
- *SQLite*: simplest locally, but free hosting tiers have ephemeral disks, so a deployed copy would lose its data → PostgreSQL everywhere (embedded PGlite locally, `pg` in production).
- *Authorization in the client only*: rejected outright; all permission checks live in one server function.
- *Real password auth*: first judged out of scope and mocked behind a real authorization layer; later added (scrypt, expiring signed tokens, lockout) together with the manager role, expiring shares and an audit log, once the core was done and verified. Email verification, password reset and MFA were left out because they need an email service.

**Defects in the first AI-written draft, found by running it, and fixed**

1. **Opening a document triggered a save.** TipTap's `setEditable()` emits an `update` event by default, so merely opening a document marked it "Unsaved changes…", bumped its version, and would have made *view-only* users fire a 403 request. The API tests could not see this; It was spotted from the status indicator while driving the app in the browser. Fix: `setEditable(canEdit, false)`.
2. **`npm test` crashed on Node 24**: `node --test test/` no longer accepts a bare directory. Fix: a glob pattern.
3. **First server start crashed**: PGlite does not create missing parent folders for its data directory. Fix: create the directory first.
4. **Toolbar buttons were redefined on every render**, which remounts them on each keystroke. Fix: hoisted the button component to module level.
5. **Cosmetic**: list items inherited full paragraph spacing; fixed in CSS.
6. **Wording**: a "you no longer have access" banner said "anything you type here will not be saved", which is wrong for a read-only user. Reworded.
7. **Serverless hardening**: a `pg` pool without an `error` listener crashes the whole process when the pooler drops an idle connection. A listener was added, and the new driver test shows it catching terminated connections. Seeding was also made idempotent (fixed ids, `ON CONFLICT DO NOTHING`) so two cold starts cannot duplicate demo data, and row level security was enabled on all tables because Supabase exposes `public` tables via its REST API.
8. **Passed locally, crashed on Vercel**: the first deployment returned `FUNCTION_INVOCATION_FAILED`. Cause: `sanitize-html` 2.18 depends on `htmlparser2` 12, which is ES-module-only; Node 24 lets CommonJS `require()` it (so every local test passed) but Vercel's function loader does not. Downgrading would have fixed the crash but reintroduced five published sanitizer advisories, so the fix was the patched `sanitize-html` 2.18.2 with its parser pinned to `htmlparser2` 10.1.0 (which ships a CommonJS build) through an npm override. Because that puts an unusual parser under a security component, the output was compared byte-for-byte against the intended pairing on 30 adversarial inputs (identical, none unsafe), and a regression test now loads the server with `--no-experimental-require-module`, which fails on the old setup.
9. **Redesign checked at phone width, which exposed three problems**: driving the app at a true 375 px (device emulation over the Chrome DevTools protocol; a plain headless window cannot go below about 500 px and silently crops, which first looked like a layout bug) showed the document title squeezed to "Welco…" by the "Saved" text, an orphaned divider starting the second toolbar row, and a visible seam between the tinted hero and the white sign-in panel. All fixed; a stray page scrollbar at 1280 x 800 (excess bottom padding) was caught from the screenshots and fixed too.

## How correctness, UX and reliability were verified

- **Automated**: `npm test` runs 61 tests. Eleven run the API against an in-memory Postgres: save/reopen with formatting preserved, the complete sharing and revocation matrix, input validation, stale-save rejection (409), HTML sanitization, `.txt`/`.md`/`.docx` import, and unsupported/empty/oversized/corrupt uploads. Four more run the production path: the real `pg` driver talking the Postgres wire protocol (embedded Postgres served over a socket), schema with row level security, idempotent and concurrent seeding, and the Vercel handler end to end (sign in, edit, share, permissions, 409). The newer suites cover accounts and sessions (hashing, token expiry/tampering with an injected clock, lockout window), the role matrix over HTTP and in isolation, manager escalation limits, expiring shares, the audit trail, and an upgrade test that applies the previous release's schema with data and checks nothing is lost and the result equals a fresh install (I also checked that test fails if the migration step is removed). `test/security.test.js` covers the cookie flags (HttpOnly, SameSite, `Secure` and `__Host-` over HTTPS), cross-origin requests refused with a valid cookie, a battery of SQL-injection payloads against every input, and a static scan that fails if any SQL text is built from a value. The last guards the deployment itself: the server's entry points must load without `require()` of ES modules (Vercel's loader does not allow it), and the sanitizer must neutralise inputs shaped like its published advisories.
- **Manual, in a real browser** (as three different users): create, rename, type, apply bold/italic/underline/heading, reload and confirm persistence; owner vs shared lists; Share dialog; view-only user cannot type and has no toolbar; an owner's rename appears in the viewer's open page without reload; revoking access updates the viewer's page; importing a `.docx` shows heading/bold/italic preserved; forcing a conflict shows the banner and *Load latest* recovers (the conflict in `docs/screenshots/6-conflict.jpg` is real: one user types while another saves through the API inside the autosave window); the redesigned screens were compared against the mockups at 1280 px and checked at 375 px for horizontal overflow; no console errors on any redesigned screen (the browser's own log line for the deliberate 409 is the only entry).
- **Production build**: built the client, then installed *production-only* dependencies in a clean folder and booted the server from it to confirm the Docker image's dependency split is sufficient.

## What was not verified

- The **accounts / manager / expiry release** was verified locally and then live (15 of 15 API checks against the deployment). The later **cookie-session, CSRF and layered-architecture release** was verified locally (one real-browser run: sign in, reload, edit, sign out) and then live after deployment (cookie flags, session, forged cross-origin request refused, sign-out). The last change, **import into an open draft**, was verified locally (61 tests and a 7-check real-browser run: docx inserted with formatting, autosaved, unsupported file refused, no button for a view-only user) and still needs a live check after it is deployed. I deliberately did not re-run the full 35-check browser suite after that refactor. The **Docker image** was not built (no Docker engine available).
- Accessibility was checked structurally (labels, roles, keyboard-reachable controls), not with a screen reader. The contrast of the new colour palette was judged by eye, not measured with a tool.
- No load or security testing beyond the sanitization and permission tests.

## Judgement

AI was fastest at producing a *plausible* first version and slowest to notice its own subtle runtime behaviour (item 1 above was invisible to unit tests). The reliable loop was: let it generate, then run it, drive it like a user, and fix what the running app shows.
