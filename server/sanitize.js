// Documents are stored as HTML (that is what the rich-text editor produces) and rendered back into
// other users' browsers when shared, so everything is sanitized on the server before it is stored.
// The allow-list is deliberately the same set of elements the editor can produce.
import sanitizeHtml from 'sanitize-html';

const OPTIONS = {
  allowedTags: [
    'p', 'br', 'h1', 'h2', 'h3', 'strong', 'b', 'em', 'i', 'u', 's',
    'ul', 'ol', 'li', 'blockquote', 'code', 'pre', 'hr', 'a',
  ],
  allowedAttributes: { a: ['href', 'target', 'rel'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer nofollow', target: '_blank' }),
  },
};

export function sanitizeContent(html) {
  return sanitizeHtml(String(html ?? ''), OPTIONS);
}

export const MAX_TITLE_LENGTH = 200;

export function cleanTitle(title, fallback = 'Untitled document') {
  const t = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH);
  return t || fallback;
}
