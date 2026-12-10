// HTTP adapter for documents. Thin on purpose: parse, call the service, serialise.
import express from 'express';
import multer from 'multer';
import { MAX_UPLOAD_BYTES } from '../importer.js';
import { serializeDoc, serializeListItem, serializeShare } from '../http/serializers.js';

export function createDocumentRoutes({ documents }) {
  const router = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

  router.get('/', async (req, res) => {
    const items = (await documents.list(req.user)).map(serializeListItem);
    res.json({
      owned: items.filter((d) => d.role === 'owner'),
      shared: items.filter((d) => d.role !== 'owner'),
    });
  });

  router.post('/', async (req, res) => {
    const doc = await documents.create(req.user, req.body ?? {});
    res.status(201).json({ document: serializeDoc(doc), shares: [] });
  });

  // Declared before "/:id" so "import" is never treated as an id.
  router.post('/import', upload.single('file'), async (req, res) => {
    const doc = await documents.importFile(req.user, req.file);
    res.status(201).json({ document: serializeDoc(doc), shares: [] });
  });

  // Convert a file for insertion into a draft that is already open. Nothing is stored here.
  router.post('/import/preview', upload.single('file'), async (req, res) => {
    const { title, content } = await documents.previewImport(req.file);
    res.json({ title, content });
  });

  router.get('/:id', async (req, res) => {
    const { doc, shares } = await documents.get(req.user, req.params.id);
    res.json({ document: serializeDoc(doc), shares: shares.map(serializeShare) });
  });

  router.patch('/:id', async (req, res) => {
    res.json({ document: serializeDoc(await documents.update(req.user, req.params.id, req.body)) });
  });

  router.delete('/:id', async (req, res) => {
    await documents.remove(req.user, req.params.id);
    res.status(204).end();
  });

  return router;
}
