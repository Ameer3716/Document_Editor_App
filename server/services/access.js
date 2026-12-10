// Access policy service: "may this user do X to this document?" answered in one place.
// It combines the repository's role lookup with the pure rules in permissions.js, and decides which
// HTTP status to use: 404 when the user has no access at all (so a document's existence is not
// revealed), 403 when they can see it but the role is not enough.
import { HttpError } from '../errors.js';
import { can } from '../permissions.js';

const DENIED = {
  edit: 'You have view-only access to this document.',
  share: 'You do not have permission to manage sharing on this document.',
  delete: 'Only the owner can delete a document.',
};

export function createAccessService({ documents }) {
  /** The document row with the caller's `role`, or null when they have no (unexpired) access. */
  async function find(docId, userId) {
    const row = await documents.findWithAccess(docId, userId);
    return row?.role ? row : null;
  }

  /** Like find, but throws 404 for no access and 403 when `action` is not allowed for the role. */
  async function require(docId, userId, action = 'read') {
    const doc = await find(docId, userId);
    if (!doc) throw new HttpError(404, 'Document not found.');
    if (!can(doc.role, action)) throw new HttpError(403, DENIED[action] ?? 'You do not have permission to do that.');
    return doc;
  }

  return { find, require };
}
