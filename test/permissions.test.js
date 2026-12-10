// The permission rules themselves, with no server or database: cheap to check exhaustively.
import test from 'node:test';
import assert from 'node:assert/strict';
import { can, canManageRole, grantableRoles, permissionsFor, ACTIONS, ALL_ROLES, SHARE_ROLES } from '../server/permissions.js';

const RANK = { viewer: 1, editor: 2, manager: 3, owner: 4 };

test('permission matrix: what each role may do', () => {
  const expected = {
    owner: { read: true, edit: true, share: true, delete: true },
    manager: { read: true, edit: true, share: true, delete: false },
    editor: { read: true, edit: true, share: false, delete: false },
    viewer: { read: true, edit: false, share: false, delete: false },
  };
  assert.deepEqual([...ALL_ROLES].sort(), Object.keys(expected).sort());
  for (const role of ALL_ROLES) {
    for (const action of ACTIONS) {
      assert.equal(can(role, action), expected[role][action], `${role} / ${action}`);
    }
  }
});

test('no role, and no action, means no access (including look-alikes of object keys)', () => {
  for (const role of [null, undefined, '', 'admin', 'OWNER', 'constructor', '__proto__', 'toString', 42, {}]) {
    for (const action of ACTIONS) assert.equal(can(role, action), false, `${String(role)} / ${action}`);
    assert.deepEqual(grantableRoles(role), [], String(role));
    assert.equal(canManageRole(role, 'viewer'), false, String(role));
  }
  assert.equal(can('owner', 'launch-missiles'), false);
  assert.equal(can('owner', 'constructor'), false);
});

test('escalation rule: nobody can hand out a role at or above their own', () => {
  for (const actor of ALL_ROLES) {
    for (const role of grantableRoles(actor)) {
      assert.ok(SHARE_ROLES.includes(role), `${actor} grants a role that cannot be stored: ${role}`);
      assert.ok(RANK[role] < RANK[actor], `${actor} must not be able to grant ${role}`);
    }
  }
  assert.deepEqual(grantableRoles('owner'), ['manager', 'editor', 'viewer']);
  assert.deepEqual(grantableRoles('manager'), ['editor', 'viewer']);
  assert.deepEqual(grantableRoles('editor'), []);
  assert.deepEqual(grantableRoles('viewer'), []);
});

test('only people who may share can grant anything, and may only manage people strictly below them', () => {
  for (const actor of ALL_ROLES) {
    assert.equal(grantableRoles(actor).length > 0, can(actor, 'share'), actor);
    for (const target of ALL_ROLES) {
      assert.equal(canManageRole(actor, target), can(actor, 'share') && RANK[target] < RANK[actor], `${actor} -> ${target}`);
    }
  }
  assert.equal(canManageRole('manager', 'manager'), false, 'a manager cannot touch another manager');
  assert.equal(canManageRole('manager', 'owner'), false, 'a manager cannot touch the owner');
  assert.equal(canManageRole('owner', 'manager'), true);
});

test('permissionsFor is what the client receives', () => {
  assert.deepEqual(permissionsFor('manager'), { edit: true, share: true, delete: false, grantableRoles: ['editor', 'viewer'] });
  assert.deepEqual(permissionsFor('viewer'), { edit: false, share: false, delete: false, grantableRoles: [] });
  assert.deepEqual(permissionsFor(null), { edit: false, share: false, delete: false, grantableRoles: [] });
});
