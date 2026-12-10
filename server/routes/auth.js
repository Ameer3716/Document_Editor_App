// HTTP adapter for authentication: parse the request, call the service, set or clear the session cookie.
// The token is never put in a response body, so page scripts cannot read it.
import express from 'express';
import { HttpError } from '../errors.js';
import { clearSessionCookie, setSessionCookie } from '../http/session.js';

export function createAuthRoutes({ auth, requireUser, demoLogin, signUp }) {
  const router = express.Router();

  const startSession = (status) => async (req, res, work) => {
    const { token, user } = await work();
    setSessionCookie(req, res, token);
    res.status(status).json({ user });
  };
  const signedIn = startSession(200);
  const created = startSession(201);

  router.post('/auth/register', async (req, res) => {
    if (!signUp) throw new HttpError(403, 'Creating accounts is turned off on this server.');
    await created(req, res, () => auth.register(req.body ?? {}));
  });

  router.post('/auth/login', (req, res) => signedIn(req, res, () => auth.login(req.body ?? {})));

  router.post('/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.status(204).end();
  });

  // One-click demo accounts: only the seeded users, only when the deployment allows it.
  router.get('/auth/users', async (_req, res) => {
    if (!demoLogin) throw new HttpError(404, 'Not found.');
    res.json({ users: await auth.listDemoUsers() });
  });

  router.post('/auth/demo', async (req, res) => {
    if (!demoLogin) throw new HttpError(404, 'Not found.');
    await signedIn(req, res, () => auth.demoLogin(req.body?.email));
  });

  router.get('/me', requireUser, (req, res) => res.json({ user: req.user }));

  return router;
}
