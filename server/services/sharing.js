// Sharing use cases: who else may open a document, with which role, until when, and the audit trail.
// The privilege-escalation rules live in permissions.js (grantableRoles / canManageRole); this service
// applies them. Only the owner and managers get this far (access.require(..., 'share')).
import { HttpError } from '../errors.js';
import { canManageRole, grantableRoles, ROLE_LABELS, SHARE_ROLES } from '../permissions.js';
import { normalizeEmail } from './auth.js';

export const MAX_EXPIRY_DAYS = 365;

const sameInstant = (a, b) => (a == null && b == null) || (a != null && b != null && new Date(a).getTime() === new Date(b).getTime());

export function createSharingService({ shares, users, access }) {
  const state = async (docId) => ({ shares: await shares.list(docId), events: await shares.listEvents(docId) });
  const record = (event) => shares.recordEvent(event);

  return {
    async state(user, docId) {
      const doc = await access.require(docId, user.id, 'share');
      return state(doc.id);
    },

    /**
     * Grant, change or renew someone's access.
     *   role           manager | editor | viewer, limited to what the caller may hand out
     *   expiresInDays  undefined: keep the current expiry (none for a new share); null: never expires;
     *                  1..365: access ends that many days from now
     */
    async grant(user, docId, body = {}) {
      const doc = await access.require(docId, user.id, 'share');
      const email = normalizeEmail(body?.email);
      const role = body?.role === undefined ? 'viewer' : body.role; // default only when omitted; an explicit bad value is an error
      if (!email) throw new HttpError(400, 'Enter the email of the person to share with.');
      if (!SHARE_ROLES.includes(role)) throw new HttpError(400, `Role must be one of: ${SHARE_ROLES.join(', ')}.`);
      if (!grantableRoles(doc.role).includes(role)) {
        throw new HttpError(403, `You cannot give someone the "${ROLE_LABELS[role]}" role. Ask the owner.`);
      }

      const setsExpiry = body !== null && typeof body === 'object' && Object.hasOwn(body, 'expiresInDays');
      const days = setsExpiry ? body.expiresInDays : null;
      if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= MAX_EXPIRY_DAYS)) {
        throw new HttpError(400, `"expiresInDays" must be a whole number from 1 to ${MAX_EXPIRY_DAYS}, or null.`);
      }

      const target = await users.findByEmail(email);
      if (!target) throw new HttpError(404, 'No user with that email. They need to create an account first.');
      if (target.id === doc.owner_id) throw new HttpError(400, 'You already own this document.');

      const before = await shares.find(doc.id, target.id);
      if (before && !canManageRole(doc.role, before.role)) {
        throw new HttpError(403, `You cannot change ${target.name}'s access (they are a ${ROLE_LABELS[before.role]}).`);
      }

      const after = await shares.upsert({ docId: doc.id, userId: target.id, role, expiresInDays: days, setsExpiry });
      const event = { docId: doc.id, actorId: user.id, targetId: target.id, role: after.role, expiresAt: after.expires_at };
      if (!before) await record({ ...event, action: 'granted' });
      else if (before.role !== after.role || !sameInstant(before.expires_at, after.expires_at)) await record({ ...event, action: 'changed' });
      return state(doc.id);
    },

    async revoke(user, docId, targetUserId) {
      const doc = await access.require(docId, user.id, 'share');
      const current = await shares.find(doc.id, targetUserId);
      if (current) {
        if (!canManageRole(doc.role, current.role)) {
          throw new HttpError(403, `You cannot remove someone with the ${ROLE_LABELS[current.role]} role.`);
        }
        await shares.remove(doc.id, targetUserId);
        await record({ docId: doc.id, actorId: user.id, targetId: targetUserId, action: 'revoked', role: current.role, expiresAt: null });
      }
      return state(doc.id);
    },
  };
}
