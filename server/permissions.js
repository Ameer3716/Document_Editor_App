// Role-based permissions: the single place that says what each role may do.
//
// Everything that decides access (routes, the client's buttons) is derived from this file, so a rule
// is written once. It is pure (no database, no HTTP) and therefore cheap to test exhaustively.
//
//   role     read  edit  share  delete   can hand out
//   owner     yes   yes   yes    yes     manager, editor, viewer
//   manager   yes   yes   yes    no      editor, viewer
//   editor    yes   yes   no     no      -
//   viewer    yes   no    no     no      -
//
// The "can hand out" column is the privilege-escalation rule: nobody can grant a role at or above
// their own, and nobody can change or remove a person whose role is at or above their own. A manager
// can therefore run day-to-day sharing but cannot promote themselves, create other managers, or
// touch the owner. Only the owner decides who is a manager.

export const SHARE_ROLES = ['manager', 'editor', 'viewer']; // roles stored in `shares` (the owner is implicit)
export const ALL_ROLES = ['owner', ...SHARE_ROLES];
export const ACTIONS = ['read', 'edit', 'share', 'delete'];

const MATRIX = {
  owner: { read: true, edit: true, share: true, delete: true },
  manager: { read: true, edit: true, share: true, delete: false },
  editor: { read: true, edit: true, share: false, delete: false },
  viewer: { read: true, edit: false, share: false, delete: false },
};

const GRANTABLE = {
  owner: ['manager', 'editor', 'viewer'],
  manager: ['editor', 'viewer'],
};

export const ROLE_LABELS = { owner: 'Owner', manager: 'Manager', editor: 'Can edit', viewer: 'View only' };

// Own-property lookups only: a role such as "constructor" must never resolve to something inherited.
const own = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);

/** May someone holding `role` perform `action`? Unknown roles (including null) can do nothing. */
export const can = (role, action) => own(own(MATRIX, role) ?? {}, action) === true;

/** Roles that `actorRole` is allowed to give to other people. */
export const grantableRoles = (actorRole) => own(GRANTABLE, actorRole) ?? [];

/**
 * May `actorRole` change or remove someone who currently holds `targetRole`?
 * (Same list as above: you may only manage people strictly below you.)
 */
export const canManageRole = (actorRole, targetRole) => grantableRoles(actorRole).includes(targetRole);

/** What the client needs to draw the right controls. The server still re-checks every request. */
export const permissionsFor = (role) => ({
  edit: can(role, 'edit'),
  share: can(role, 'share'),
  delete: can(role, 'delete'),
  grantableRoles: grantableRoles(role),
});
