// HTTP adapter for sharing (owner and managers only; the service enforces it).
import express from 'express';
import { serializeSharing } from '../http/serializers.js';

export function createSharingRoutes({ sharing }) {
  const router = express.Router();

  router.get('/:id/sharing', async (req, res) => {
    res.json(serializeSharing(await sharing.state(req.user, req.params.id)));
  });

  router.post('/:id/shares', async (req, res) => {
    res.status(201).json(serializeSharing(await sharing.grant(req.user, req.params.id, req.body)));
  });

  router.delete('/:id/shares/:userId', async (req, res) => {
    res.json(serializeSharing(await sharing.revoke(req.user, req.params.id, req.params.userId)));
  });

  return router;
}
