// Mappers from database rows to the JSON the API returns (the DTO layer). Keeping them here means
// column names never leak into the API shape and the shape is changed in one place.
import { permissionsFor } from '../permissions.js';

export const serializeDoc = (r) => ({
  id: r.id,
  title: r.title,
  content: r.content,
  version: r.version,
  role: r.role,
  permissions: permissionsFor(r.role),
  accessExpiresAt: r.role === 'owner' ? null : r.access_expires_at,
  owner: { id: r.owner_id, name: r.owner_name, email: r.owner_email },
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const serializeListItem = (r) => ({
  id: r.id,
  title: r.title,
  role: r.role,
  permissions: permissionsFor(r.role),
  shareCount: r.share_count,
  updatedAt: r.updated_at,
  owner: { id: r.owner_id, name: r.owner_name, email: r.owner_email },
});

export const serializeShare = (r) => ({
  id: r.id,
  name: r.name,
  email: r.email,
  role: r.role,
  expiresAt: r.expires_at,
  expired: r.expired,
});

export const serializeEvent = (r) => ({
  id: Number(r.id), // bigint comes back as a string from pg
  action: r.action,
  role: r.role,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
  actor: { id: r.actor_id, name: r.actor_name },
  target: { id: r.target_id, name: r.target_name },
});

export const serializeSharing = ({ shares, events }) => ({ shares: shares.map(serializeShare), events: events.map(serializeEvent) });
