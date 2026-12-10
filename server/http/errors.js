// One place that turns every kind of failure into a clean JSON answer. Anything unexpected becomes a
// generic 500 (details go to the server log only), so internals never leak to the client.
import multer from 'multer';
import { HttpError } from '../errors.js';
import { ImportError, MAX_UPLOAD_BYTES } from '../importer.js';

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  if (err instanceof HttpError || err instanceof ImportError) {
    if (err.headers) res.set(err.headers);
    return res.status(err.status).json({ error: err.message });
  }
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    return res
      .status(tooBig ? 413 : 400)
      .json({ error: tooBig ? `File is too large (max ${MAX_UPLOAD_BYTES / 1024 / 1024} MB).` : err.message });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Document is too large (max 2 MB).' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
}
