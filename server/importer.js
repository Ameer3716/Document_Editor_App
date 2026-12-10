// File upload -> new editable document.
// Supported: .txt, .md/.markdown, .docx.   Legacy .doc is NOT supported (stated in the UI and README).
//
// Strategy pattern: each file type is one entry in IMPORTERS (extension -> converter to HTML).
// Supporting a new format means adding one entry; importFile() and its callers do not change.
import path from 'node:path';
import mammoth from 'mammoth';
import { marked } from 'marked';
import { sanitizeContent, cleanTitle } from './sanitize.js';

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

export class ImportError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function textToHtml(text) {
  // Blank line = new paragraph; single newlines inside a paragraph become <br>.
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

const markdownToHtml = (buffer) => marked.parse(buffer.toString('utf8'), { gfm: true });

const IMPORTERS = new Map([
  ['.txt', (buffer) => textToHtml(buffer.toString('utf8'))],
  ['.md', markdownToHtml],
  ['.markdown', markdownToHtml],
  ['.docx', async (buffer) => (await mammoth.convertToHtml({ buffer })).value],
]);

export const SUPPORTED_EXTENSIONS = [...IMPORTERS.keys()];

/**
 * @param {{ originalname: string, buffer: Buffer }} file
 * @returns {Promise<{ title: string, content: string }>}
 */
export async function importFile(file) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const convert = IMPORTERS.get(ext);
  if (!convert) {
    throw new ImportError(
      `Unsupported file type "${ext || 'unknown'}". Supported: ${SUPPORTED_EXTENSIONS.join(', ')}.`,
      415,
    );
  }
  if (!file.buffer?.length) throw new ImportError('The uploaded file is empty.');

  let html;
  try {
    html = await convert(file.buffer);
  } catch {
    throw new ImportError('That file could not be read. Is it a valid, un-encrypted file?', 422);
  }

  const content = sanitizeContent(html);
  if (!content.trim()) throw new ImportError('No readable text was found in that file.', 422);

  const base = path.basename(file.originalname, path.extname(file.originalname));
  return { title: cleanTitle(base), content };
}
