import express from 'express';
import { MAX_UPLOAD_BYTES, SUPPORTED_EXTENSIONS } from '../importer.js';

export function createSystemRoutes({ demoLogin, signUp }) {
  const router = express.Router();
  router.get('/health', (_req, res) => res.json({ ok: true }));
  router.get('/config', (_req, res) =>
    res.json({ supportedUploads: SUPPORTED_EXTENSIONS, maxUploadBytes: MAX_UPLOAD_BYTES, demoLogin, signUp }),
  );
  return router;
}
