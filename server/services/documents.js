// Document use cases: list, create, import, open, save (with optimistic concurrency), delete.
// No Express in here: the HTTP layer parses the request and calls these functions, which makes the
// rules testable and keeps them independent of how they are delivered.
import crypto from 'node:crypto';
import { HttpError } from '../errors.js';
import { can } from '../permissions.js';
import { sanitizeContent, cleanTitle } from '../sanitize.js';
import { importFile } from '../importer.js';

/** `importer` is injectable (Strategy): tests or a future format can swap it without touching this file. */
export function createDocumentService({ documents, shares, access, importer = importFile, newId = () => crypto.randomUUID() }) {
  async function insert(user, title, content) {
    const id = newId();
    await documents.insert({ id, ownerId: user.id, title, content });
    return access.find(id, user.id);
  }

  return {
    list: (user) => documents.listVisibleTo(user.id),

    create: (user, { title, content } = {}) => insert(user, cleanTitle(title), sanitizeContent(content)),

    async importFile(user, file) {
      if (!file) throw new HttpError(400, 'Choose a file to upload.');
      const { title, content } = await importer(file);
      return insert(user, title, content);
    },

    /** The document and, for people who may manage sharing, the list of who else has access. */
    async get(user, id) {
      const doc = await access.require(id, user.id, 'read');
      return { doc, shares: can(doc.role, 'share') ? await shares.list(doc.id) : [] };
    },

    /**
     * Rename and/or edit. `version` is required: two people editing the same document cannot silently
     * overwrite each other; the loser gets 409 and chooses what to do.
     */
    async update(user, id, body) {
      const doc = await access.require(id, user.id, 'edit');
      const { title, content, version } = body ?? {};
      if (!Number.isInteger(version)) throw new HttpError(400, '"version" (integer) is required.');
      if (title === undefined && content === undefined) throw new HttpError(400, 'Nothing to update.');
      if (content !== undefined && typeof content !== 'string') throw new HttpError(400, '"content" must be a string.');
      if (title !== undefined && typeof title !== 'string') throw new HttpError(400, '"title" must be a string.');

      const saved = await documents.updateIfVersion({
        id: doc.id,
        version,
        title: title === undefined ? null : cleanTitle(title, doc.title),
        content: content === undefined ? null : sanitizeContent(content),
      });
      if (!saved) throw new HttpError(409, 'This document was changed by someone else. Reload to get the latest version.');
      return access.find(doc.id, user.id);
    },

    async remove(user, id) {
      const doc = await access.require(id, user.id, 'delete');
      await documents.remove(doc.id);
    },
  };
}
