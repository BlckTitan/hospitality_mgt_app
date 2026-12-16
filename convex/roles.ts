import { internalMutation, MutationCtx } from './_generated/server';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { Id } from './_generated/dataModel';
import { requirePermission, tryRequirePermission } from './lib/rbac';
import { ensureAllSystemRoles, migrateLegacyRoleDescriptions } from './lib/systemRoles';
import {
  ROLE_SUMMARY_MAX,
  roleDescriptionError,
  roleDescriptionToStore,
  roleSummaryToStore,
} from './lib/roleText';
import {
  grantedPermissions,
  recordRoleChange,
  resolveRoleChangeProperty,
} from './lib/auditLog';
import { mutation, query } from './lib/functions';

const roleDescription = v.object({
  reportsTo: v.optional(v.string()),
  summary: v.optional(v.string()),
  responsibilities: v.optional(v.string()),
  qualifications: v.optional(v.string()),
});

export const getAllRoles = query({
  access: { permission: 'roles.read' },
  handler: async (ctx) => {
    try {
      const roles = await ctx.db.query('roles').collect();
      return { success: true, data: roles };
    } catch (error) {
      console.log(`Failed to fetch roles: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch roles' };
    }
  },
});

export const getRole = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { role_id: v.id('roles') },
  handler: async (ctx, args) => {
    const auth = await tryRequirePermission(ctx, 'roles.read');
    if (!auth) {
      const identity = await ctx.auth.getUserIdentity();
      return {
        success: false,
        data: null,
        message: identity ? 'Unauthorized' : 'Not authenticated',
      };
    }

    try {
      const role = await ctx.db.get(args.role_id);
      if (!role) {
        return { success: false, data: null, message: 'Role not found' };
      }
      return { success: true, data: role };
    } catch (error) {
      console.log(`Failed to fetch role: ${error}`);
      return { success: false, data: null, message: 'Failed to fetch role' };
    }
  },
});

function roleTextError(
  summary: string,
  description: ReturnType<typeof roleDescriptionToStore>,
): string | null {
  if (summary.length > ROLE_SUMMARY_MAX) {
    return `Summary must not exceed ${ROLE_SUMMARY_MAX} characters`;
  }
  return roleDescriptionError(description);
}

const roleWriteResult = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.optional(v.id('roles')),
});

export const createRole = mutation({
  access: { permission: 'roles.create' },
  args: {
    name: v.string(),
    summary: v.optional(v.string()),
    description: v.optional(roleDescription),
    permissions: v.any(), // JSON object
    isSystemRole: v.boolean(),
    propertyId: v.optional(v.id('properties')),
  },
  returns: roleWriteResult,
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    if (args.isSystemRole) {
      return { success: false, message: 'System roles cannot be created from this action' };
    }
    const property = resolveRoleChangeProperty(auth, 'roles.create', args.propertyId);
    if (property.ok === false) return { success: false, message: property.message };

    const existingRole = await ctx.db
      .query('roles')
      .withIndex('by_name', (q) => q.eq('name', args.name))
      .first();

    if (existingRole) {
      return { success: false, message: 'Role with this name already exists' };
    }

    const summary = roleSummaryToStore(args.summary);
    const description = roleDescriptionToStore(args.description);
    const textError = roleTextError(summary, description);
    if (textError) return { success: false, message: textError };

    const now = Date.now();
    const permissions = grantedPermissions(args.permissions);
    const role_id = await ctx.db.insert('roles', {
      name: args.name,
      summary,
      ...(description !== undefined ? { description } : {}),
      permissions,
      isSystemRole: false,
      propertyId: property.propertyId,
      createdAt: now,
      updatedAt: now,
    });

    await recordRoleChange(ctx, {
      actor: { userId: auth.user._id, propertyId: property.propertyId },
      action: 'created',
      roleId: role_id,
      roleName: args.name,
      previousPermissions: null,
      nextPermissions: permissions,
    });

    return { success: true, message: 'Role created successfully', id: role_id };
  },
});

export const updateRole = mutation({
  access: { permission: 'roles.update' },
  args: {
    role_id: v.id('roles'),
    name: v.string(),
    summary: v.optional(v.string()),
    description: v.optional(roleDescription),
    permissions: v.any(), // JSON object
    isSystemRole: v.boolean(),
    propertyId: v.optional(v.id('properties')),
  },
  returns: roleWriteResult,
  handler: async (ctx, args) => {
    const existingRole = await ctx.db.get(args.role_id);

    if (!existingRole) {
      return { success: false, message: 'Role does not exist' };
    }

    const auth = await requirePermission(ctx, 'roles.update');
    const property = resolveRoleChangeProperty(auth, 'roles.update', args.propertyId);
    if (property.ok === false) return { success: false, message: property.message };
    const actor = { userId: auth.user._id, propertyId: property.propertyId };
    const previousPermissions = grantedPermissions(existingRole.permissions);

    if (existingRole.isSystemRole || args.isSystemRole) {
      if (!existingRole.isSystemRole) {
        return { success: false, message: 'System roles cannot be created from this action' };
      }
      const summary = roleSummaryToStore(args.summary);
      const description = roleDescriptionToStore(args.description);
      const textError = roleTextError(summary, description);
      if (textError) return { success: false, message: textError };

      await ctx.db.patch(args.role_id, {
        summary,
        description,
        updatedAt: Date.now(),
      });
      await recordRoleChange(ctx, {
        actor,
        action: 'updated',
        roleId: args.role_id,
        roleName: existingRole.name,
        previousPermissions,
        nextPermissions: previousPermissions,
      });
      return { success: true, message: 'Role description updated' };
    }

    if (args.name !== existingRole.name) {
      const duplicateName = await ctx.db
        .query('roles')
        .withIndex('by_name', (q) => q.eq('name', args.name))
        .first();

      if (duplicateName) {
        return { success: false, message: 'Role with this name already exists' };
      }
    }

    const summary = roleSummaryToStore(args.summary);
    const description = roleDescriptionToStore(args.description);
    const textError = roleTextError(summary, description);
    if (textError) return { success: false, message: textError };

    const nextPermissions = grantedPermissions(args.permissions);
    await ctx.db.patch(args.role_id, {
      name: args.name,
      summary,
      description,
      permissions: nextPermissions,
      isSystemRole: false,
      updatedAt: Date.now(),
    });
    await recordRoleChange(ctx, {
      actor,
      action: 'updated',
      roleId: args.role_id,
      roleName: args.name,
      previousPermissions,
      nextPermissions,
    });

    return { success: true, message: 'Role updated successfully' };
  },
});

const ROLE_UNLINK_BATCH = 200;
const UNLINK_READ_HEADROOM = 1000;
const UNLINK_WRITE_HEADROOM = 400;

const deleteRoleResult = v.object({
  success: v.boolean(),
  message: v.string(),
});

/** Removes one page of assignment rows and open invitations. Returns true when a full page was taken. */
async function unlinkDeletedRoleBatch(
  ctx: MutationCtx,
  roleId: Id<'roles'>,
): Promise<boolean> {
  const assignments = await ctx.db
    .query('userRoles')
    .withIndex('by_roleId', (q) => q.eq('roleId', roleId))
    .take(ROLE_UNLINK_BATCH);

  for (const assignment of assignments) {
    await ctx.db.delete(assignment._id);
  }

  const invites = await ctx.db
    .query('pendingInvites')
    .withIndex('by_roleId_and_status', (q) =>
      q.eq('roleId', roleId).eq('status', 'pending'),
    )
    .take(ROLE_UNLINK_BATCH);

  for (const invite of invites) {
    await ctx.db.patch(invite._id, { status: 'revoked' });
  }

  return (
    assignments.length === ROLE_UNLINK_BATCH || invites.length === ROLE_UNLINK_BATCH
  );
}

/** Clears every link to a role, scheduling another pass only when this transaction is near its limit. */
async function unlinkDeletedRole(ctx: MutationCtx, roleId: Id<'roles'>): Promise<void> {
  for (;;) {
    const more = await unlinkDeletedRoleBatch(ctx, roleId);
    if (!more) return;

    const metrics = await ctx.meta.getTransactionMetrics();
    if (
      metrics.documentsRead.remaining < UNLINK_READ_HEADROOM ||
      metrics.documentsWritten.remaining < UNLINK_WRITE_HEADROOM
    ) {
      await ctx.scheduler.runAfter(0, internal.roles.continueRoleUnlink, { roleId });
      return;
    }
  }
}

export const continueRoleUnlink = internalMutation({
  args: { roleId: v.id('roles') },
  returns: v.null(),
  handler: async (ctx, args) => {
    await unlinkDeletedRole(ctx, args.roleId);
    return null;
  },
});

export const deleteRole = mutation({
  access: { permission: 'roles.delete' },
  args: {
    role_id: v.id('roles'),
    propertyId: v.optional(v.id('properties')),
  },
  returns: deleteRoleResult,
  handler: async (ctx, args) => {
    const role = await ctx.db.get(args.role_id);

    if (!role) {
      return { success: false, message: 'Role does not exist' };
    }

    const auth = await requirePermission(ctx, 'roles.delete');

    if (role.isSystemRole) {
      return { success: false, message: 'Cannot delete system roles' };
    }

    const property = resolveRoleChangeProperty(auth, 'roles.delete', args.propertyId);
    if (property.ok === false) return { success: false, message: property.message };

    await unlinkDeletedRole(ctx, args.role_id);

    await recordRoleChange(ctx, {
      actor: { userId: auth.user._id, propertyId: property.propertyId },
      action: 'deleted',
      roleId: args.role_id,
      roleName: role.name,
      previousPermissions: grantedPermissions(role.permissions),
      nextPermissions: null,
    });
    await ctx.db.delete(args.role_id);
    return { success: true, message: 'Role deleted successfully' };
  },
});

export const getRoleByName = query({
  access: { permission: 'roles.read' },
  args: { name: v.string() },
  handler: async (ctx, args) => {
    try {
      const role = await ctx.db
        .query('roles')
        .filter((q: any) => q.eq(q.field('name'), args.name))
        .first();

      if (!role) {
        return { success: false, data: null, message: 'Role not found' };
      }

      return { success: true, data: role };
    } catch (error) {
      console.log(`Failed to fetch role by name: ${error}`);
      return { success: false, data: null, message: 'Failed to fetch role' };
    }
  },
});

export const migrateRoleDescriptionsToSummaries = internalMutation({
  args: {},
  handler: async (ctx) => {
    const moved = await migrateLegacyRoleDescriptions(ctx);
    return { success: true, moved, message: `Moved ${moved} role descriptions to summary` };
  },
});

export const ensureSystemRoles = internalMutation({
  args: {},
  handler: async (ctx) => {
    const roles = await ensureAllSystemRoles(ctx);
    const administrator = roles.find((role) => role.name === 'Administrator');
    return {
      success: true,
      administratorRoleId: administrator?.roleId,
      roles,
      message: `Ensured ${roles.length} system roles`,
    };
  },
});

/** Public entry for admins to refresh RBAC system role permission maps. */
const syncSystemRolesResult = v.object({
  success: v.boolean(),
  message: v.string(),
  count: v.optional(v.number()),
  roles: v.optional(v.array(v.string())),
});

export const syncSystemRoles = mutation({
  access: { permission: 'roles.update' },
  args: { propertyId: v.optional(v.id('properties')) },
  returns: syncSystemRolesResult,
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const property = resolveRoleChangeProperty(auth, 'roles.update', args.propertyId);
    if (property.ok === false) return { success: false, message: property.message };

    const roles = await ensureAllSystemRoles(ctx, {
      userId: auth.user._id,
      propertyId: property.propertyId,
    });
    return {
      success: true,
      count: roles.length,
      roles: roles.map((role) => role.name),
      message: `Synced ${roles.length} system roles from RBAC config`,
    };
  },
});
