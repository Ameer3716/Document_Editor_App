// Composition root: the only file that knows how the pieces are wired together.
//
//   routes (HTTP)  ->  services (use cases)  ->  repositories (SQL)  ->  db
//
// Each layer receives what it needs as arguments (dependency injection) instead of importing it, so a
// service can be tested with a fake repository, the database driver can change without touching a
// route, and no module reaches around the layer below it.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { HttpError } from './errors.js';
import { createTokens } from './tokens.js';
import { createUserRepository } from './repositories/users.js';
import { createDocumentRepository } from './repositories/documents.js';
import { createShareRepository } from './repositories/shares.js';
import { createAuthService } from './services/auth.js';
import { createAccessService } from './services/access.js';
import { createDocumentService } from './services/documents.js';
import { createSharingService } from './services/sharing.js';
import { createRequireUser } from './http/session.js';
import { noStore, originGuard, securityHeaders } from './http/security.js';
import { errorHandler } from './http/errors.js';
import { createSystemRoutes } from './routes/system.js';
import { createAuthRoutes } from './routes/auth.js';
import { createDocumentRoutes } from './routes/documents.js';
import { createSharingRoutes } from './routes/sharing.js';

export function createApp({ db, sessionSecret, demoLogin = true, signUp = true, staticDir, trustedOrigins = [], now }) {
  // data access
  const users = createUserRepository(db);
  const documents = createDocumentRepository(db);
  const shares = createShareRepository(db);

  // use cases
  const tokens = createTokens({ secret: sessionSecret, now });
  const auth = createAuthService({ users, tokens });
  const access = createAccessService({ documents });
  const documentService = createDocumentService({ documents, shares, access });
  const sharingService = createSharingService({ shares, users, access });

  // HTTP
  const requireUser = createRequireUser(auth);
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use('/api', originGuard({ trustedOrigins }));
  app.use(express.json({ limit: '2mb' }));

  const api = express.Router();
  app.use('/api', api);
  api.use(noStore);
  api.use(createSystemRoutes({ demoLogin, signUp }));
  api.use(createAuthRoutes({ auth, requireUser, demoLogin, signUp }));
  // Everything under /documents needs a signed-in user.
  api.use('/documents', requireUser, createDocumentRoutes({ documents: documentService }), createSharingRoutes({ sharing: sharingService }));
  api.use((_req, _res, next) => next(new HttpError(404, 'Not found.')));

  // static client (production build)
  if (staticDir && fs.existsSync(path.join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
