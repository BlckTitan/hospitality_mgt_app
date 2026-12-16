
import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { requirePermission, tryRequirePermission } from './lib/rbac';
import { ensureSlaDefaults, MODULE_PERMS, SLA_SEEDS, type TaskModule } from './lib/taskAssignment';
import { recordAudit } from './lib/audit';
import { mutation, query } from './lib/functions';

const moduleValidator = v.union(
  v.literal('housekeeping'),
  v.literal('maintenance'),
  v.literal('inventory'),
);

async function requireAnyAssign(ctx: Parameters<typeof requirePermission>[0], propertyId: Parameters<typeof requirePermission>[2]) {
  const auth =
    (await tryRequirePermission(ctx, MODULE_PERMS.housekeeping.assign, propertyId))
    || (await tryRequirePermission(ctx, MODULE_PERMS.maintenance.assign, propertyId))
    || (await tryRequirePermission(ctx, MODULE_PERMS.inventory.assign, propertyId));
  if (!auth) throw new Error('Unauthorized');
  return auth;
}

export const listTemplates = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    await requireAnyAssign(ctx, args.propertyId);
    const rows = await ctx.db
      .query('taskTemplates')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    return { success: true, data: rows };
  },
});

export const upsertTemplate = mutation({
  access: {
    check: async (ctx: MutationCtx, args: { module: TaskModule; propertyId: Id<"properties"> }) =>
      requirePermission(ctx, MODULE_PERMS[args.module].assign, args.propertyId),
  },
  args: {
    templateId: v.optional(v.id('taskTemplates')),
    propertyId: v.id('properties'),
    module: moduleValidator,
    typeKey: v.string(),
    roomTypeId: v.optional(v.id('roomTypes')),
    steps: v.array(v.object({ id: v.string(), label: v.string() })),
    isActive: v.boolean(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    if (args.templateId) {
      await ctx.db.patch(args.templateId, {
        typeKey: args.typeKey,
        roomTypeId: args.roomTypeId,
        steps: args.steps,
        isActive: args.isActive,
        updatedAt: now,
      });
      await recordAudit(ctx, {
        propertyId: args.propertyId,
        category: 'settings',
        action: 'settings.task_template_updated',
        summary: `Updated ${args.module} task template ${args.typeKey}`,
        entityType: 'taskTemplates',
        entityId: args.templateId,
        changes: { after: { module: args.module, typeKey: args.typeKey, isActive: args.isActive, steps: args.steps.length } },
      });
      return { success: true, id: args.templateId, message: 'Template updated' };
    }
    const id = await ctx.db.insert('taskTemplates', {
      propertyId: args.propertyId,
      module: args.module,
      typeKey: args.typeKey,
      roomTypeId: args.roomTypeId,
      steps: args.steps,
      isActive: args.isActive,
      createdAt: now,
      updatedAt: now,
    });
    await recordAudit(ctx, {
      propertyId: args.propertyId,
      category: 'settings',
      action: 'settings.task_template_created',
      summary: `Created ${args.module} task template ${args.typeKey}`,
      entityType: 'taskTemplates',
      entityId: id,
      changes: { after: { module: args.module, typeKey: args.typeKey, isActive: args.isActive, steps: args.steps.length } },
    });
    return { success: true, id, message: 'Template created' };
  },
});

export const listSlaDefaults = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    await requireAnyAssign(ctx, args.propertyId);
    const rows = await ctx.db
      .query('taskSlaDefaults')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    return { success: true, data: rows.length ? rows : SLA_SEEDS };
  },
});

export const seedSlaDefaults = mutation({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    await requireAnyAssign(ctx, args.propertyId);
    await ensureSlaDefaults(ctx, args.propertyId);
    return { success: true, message: 'SLA defaults ready' };
  },
});

export const updateSlaDefault = mutation({
  access: {
    check: async (ctx: MutationCtx, args: { module: TaskModule; propertyId: Id<"properties"> }) =>
      requirePermission(ctx, MODULE_PERMS[args.module].assign, args.propertyId),
  },
  args: {
    propertyId: v.id('properties'),
    module: moduleValidator,
    typeKey: v.string(),
    dueMinutes: v.number(),
  },
  handler: async (ctx, args) => {
    await ensureSlaDefaults(ctx, args.propertyId);
    const existing = await ctx.db
      .query('taskSlaDefaults')
      .withIndex('by_propertyId_module_typeKey', (q) =>
        q.eq('propertyId', args.propertyId).eq('module', args.module).eq('typeKey', args.typeKey),
      )
      .collect();
    const now = Date.now();
    if (existing[0]) {
      await ctx.db.patch(existing[0]._id, { dueMinutes: args.dueMinutes, updatedAt: now });
      await recordAudit(ctx, {
        propertyId: args.propertyId,
        category: 'settings',
        action: 'settings.sla_updated',
        summary: `Set ${args.module} ${args.typeKey} SLA to ${args.dueMinutes} minutes`,
        entityType: 'taskSlaDefaults',
        entityId: existing[0]._id,
        changes: { before: { dueMinutes: existing[0].dueMinutes }, after: { dueMinutes: args.dueMinutes } },
      });
      return { success: true, message: 'SLA updated' };
    }
    const slaId = await ctx.db.insert('taskSlaDefaults', {
      propertyId: args.propertyId,
      module: args.module,
      typeKey: args.typeKey,
      dueMinutes: args.dueMinutes,
      createdAt: now,
      updatedAt: now,
    });
    await recordAudit(ctx, {
      propertyId: args.propertyId,
      category: 'settings',
      action: 'settings.sla_created',
      summary: `Set ${args.module} ${args.typeKey} SLA to ${args.dueMinutes} minutes`,
      entityType: 'taskSlaDefaults',
      entityId: slaId,
      changes: { after: { dueMinutes: args.dueMinutes } },
    });
    return { success: true, message: 'SLA created' };
  },
});
