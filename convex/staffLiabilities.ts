import { type MutationCtx, type QueryCtx } from './_generated/server';
import { v } from 'convex/values';
import { Id } from './_generated/dataModel';
import {
  AuthContext,
  hasGranularPermission,
  requireAuthContext,
  requirePermission,
  scopeAuthContextToProperty,
} from './lib/rbac';
import { isActiveStatus, staffForUserAtProperty } from './lib/staffAccess';
import { departmentFromRole, SHIFT_DEPARTMENTS, type ShiftDepartment } from './lib/shiftHelpers';
import { canViewTeamRecords, rolesForProperty } from './lib/staffScope';
import { recordAudit } from './lib/audit';
import { mutation, query } from './lib/functions';

const kindValidator = v.union(v.literal('cash_shortage'), v.literal('stock_shortage'));
const statusValidator = v.union(
  v.literal('pending'),
  v.literal('approved'),
  v.literal('waived'),
  v.literal('collected'),
  v.literal('deducted'),
);

/** A real calendar day stored as YYYY-MM-DD. */
export function liabilityDateKey(value: string): string | null {
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

const departmentValidator = v.union(
  v.literal('front-office'),
  v.literal('housekeeping'),
  v.literal('fnb'),
  v.literal('restaurant'),
  v.literal('maintenance'),
  v.literal('finance'),
  v.literal('admin'),
  v.literal('other'),
);

/** Waiters and bartenders see only their own rows. Any other role sees the team. */
function seesAllLiabilities(auth: AuthContext, propertyId: Id<'properties'>): boolean {
  return canViewTeamRecords(rolesForProperty(auth, propertyId));
}

function departmentOf(staff: { department?: string; role?: string } | null): ShiftDepartment {
  if (staff?.department && (SHIFT_DEPARTMENTS as readonly string[]).includes(staff.department)) {
    return staff.department as ShiftDepartment;
  }
  return departmentFromRole(staff?.role);
}

type DbCtx = QueryCtx | MutationCtx;

/** Staff managers see every department. Everyone else sees only their own record. */
async function readLiabilityAccess(ctx: DbCtx, propertyId: Id<'properties'>) {
  const auth = await requireAuthContext(ctx);
  if (!auth.propertyIds.includes(propertyId)) {
    throw new Error('Unauthorized: no access to this property');
  }
  const scoped = scopeAuthContextToProperty(auth, propertyId);
  const team =
    hasGranularPermission(scoped, 'staff.read') && seesAllLiabilities(auth, propertyId);
  const self = hasGranularPermission(scoped, 'staff.self.read');
  if (!team && !self) {
    throw new Error('Unauthorized');
  }
  return { auth, ownOnly: !team };
}

export const listStaffLiabilities = query({
  access: { authenticated: true },
  args: {
    propertyId: v.id('properties'),
    status: v.optional(statusValidator),
    employeeId: v.optional(v.id('staffs')),
    liabilityDateKey: v.optional(v.string()),
    department: v.optional(departmentValidator),
  },
  handler: async (ctx, args) => {
    const { auth, ownOnly } = await readLiabilityAccess(ctx, args.propertyId);
    const dateKey = args.liabilityDateKey ? liabilityDateKey(args.liabilityDateKey) : undefined;
    if (args.liabilityDateKey && !dateKey) {
      return { success: false, message: 'Choose a valid date', data: [], ownOnly };
    }
    const me = ownOnly
      ? await staffForUserAtProperty(ctx, auth.user._id, args.propertyId)
      : null;
    if (ownOnly && !me) {
      return { success: true, data: [], ownOnly: true };
    }
    let rows = ownOnly
      ? await ctx.db
          .query('staffLiabilities')
          .withIndex('by_propertyId_employeeId', (q) =>
            q.eq('propertyId', args.propertyId).eq('employeeId', me!._id),
          )
          .collect()
      : dateKey
        ? await ctx.db
            .query('staffLiabilities')
            .withIndex('by_propertyId_liabilityDateKey', (q) =>
              q.eq('propertyId', args.propertyId).eq('liabilityDateKey', dateKey),
            )
            .collect()
        : args.status
          ? await ctx.db
              .query('staffLiabilities')
              .withIndex('by_propertyId_status', (q) =>
                q.eq('propertyId', args.propertyId).eq('status', args.status!),
              )
              .collect()
          : await ctx.db
              .query('staffLiabilities')
              .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
              .collect();
    if (ownOnly) {
      if (dateKey) rows = rows.filter((r) => r.liabilityDateKey === dateKey);
      if (args.status) rows = rows.filter((r) => r.status === args.status);
    } else {
      if (args.status && dateKey) {
        rows = rows.filter((r) => r.status === args.status);
      }
      if (args.employeeId) {
        rows = rows.filter((r) => r.employeeId === args.employeeId);
      }
    }
    const enriched = await Promise.all(
      rows.map(async (row) => {
        const staff = await ctx.db.get(row.employeeId);
        return {
          ...row,
          staffName: staff ? `${staff.firstName} ${staff.lastName}` : 'Staff',
          department: departmentOf(staff),
        };
      }),
    );
    const departmentOrder = SHIFT_DEPARTMENTS as readonly string[];
    enriched.sort((a, b) => {
      const byDept = departmentOrder.indexOf(a.department) - departmentOrder.indexOf(b.department);
      if (byDept !== 0) return byDept;
      const byDate = (b.liabilityDateKey ?? '').localeCompare(a.liabilityDateKey ?? '');
      if (byDate !== 0) return byDate;
      return b.createdAt - a.createdAt;
    });
    const data = (args.department
      ? enriched.filter((row) => row.department === args.department)
      : enriched
    ).slice(0, 200);
    return { success: true, data, ownOnly };
  },
});

export const listLiabilityStaff = query({
  access: { authenticated: true },
  args: {
    propertyId: v.id('properties'),
    department: v.optional(departmentValidator),
  },
  handler: async (ctx, args) => {
    const { ownOnly } = await readLiabilityAccess(ctx, args.propertyId);
    if (ownOnly) {
      return { success: true as const, data: [] };
    }
    const staffs = await ctx.db
      .query('staffs')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    const data = staffs
      .filter((staff) => isActiveStatus(staff.employmentStatus))
      .map((staff) => ({
        employeeId: staff._id,
        name: `${staff.firstName} ${staff.lastName}`.trim(),
        department: departmentOf(staff),
      }))
      .filter((staff) => !args.department || staff.department === args.department)
      .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
    return { success: true as const, data };
  },
});

export const createStaffLiability = mutation({
  access: { permission: 'staff.update', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    employeeId: v.id('staffs'),
    kind: kindValidator,
    amount: v.number(),
    reason: v.string(),
    liabilityDateKey: v.string(),
  },
  returns: v.object({
    success: v.boolean(),
    message: v.string(),
    data: v.optional(v.object({ id: v.id('staffLiabilities') })),
  }),
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    if (!seesAllLiabilities(auth, args.propertyId)) {
      return { success: false, message: 'You can only view your own liabilities' };
    }
    if (!Number.isFinite(args.amount) || args.amount <= 0) {
      return { success: false, message: 'Amount must be greater than 0' };
    }
    const reason = args.reason.trim();
    if (reason.length < 3) {
      return { success: false, message: 'Enter a short reason' };
    }
    const dateKey = liabilityDateKey(args.liabilityDateKey);
    if (!dateKey) {
      return { success: false, message: 'Choose a valid date' };
    }
    const staff = await ctx.db.get(args.employeeId);
    if (!staff || (staff.propertyId && staff.propertyId !== args.propertyId)) {
      return { success: false, message: 'Staff not found for this property' };
    }
    const now = Date.now();
    const amount = Math.round((args.amount + Number.EPSILON) * 100) / 100;
    const id = await ctx.db.insert('staffLiabilities', {
      propertyId: args.propertyId,
      employeeId: args.employeeId,
      kind: args.kind,
      amount,
      remainingAmount: amount,
      reason,
      liabilityDateKey: dateKey,
      sourceType: 'manual',
      status: 'pending',
      createdBy: auth.user._id,
      createdAt: now,
      updatedAt: now,
    });
    const staffName = `${staff.firstName} ${staff.lastName}`.trim();
    await recordAudit(ctx, {
      propertyId: args.propertyId,
      category: 'finance',
      action: 'finance.liability_created',
      summary: `Recorded ${args.kind.replace(/_/g, ' ')} of ${amount} for ${staffName}`,
      entityType: 'staffLiabilities',
      entityId: id,
      actorUserId: auth.user._id,
      changes: { after: { amount, kind: args.kind, status: 'pending', reason } },
    });
    return { success: true, message: 'Liability created (pending approval)', data: { id } };
  },
});

export const setStaffLiabilityDate = mutation({
  access: { permission: 'staff.update' },
  args: {
    liabilityId: v.id('staffLiabilities'),
    liabilityDateKey: v.string(),
  },
  returns: v.object({
    success: v.boolean(),
    message: v.string(),
  }),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.liabilityId);
    if (!row) return { success: false, message: 'Liability not found' };
    const auth = await requirePermission(ctx, 'staff.update', row.propertyId);
    if (!seesAllLiabilities(auth, row.propertyId)) {
      return { success: false, message: 'You can only view your own liabilities' };
    }
    const dateKey = liabilityDateKey(args.liabilityDateKey);
    if (!dateKey) {
      return { success: false, message: 'Choose a valid date' };
    }
    if (row.liabilityDateKey === dateKey) {
      return { success: true, message: 'Date unchanged' };
    }
    await ctx.db.patch(args.liabilityId, {
      liabilityDateKey: dateKey,
      updatedAt: Date.now(),
    });
    return { success: true, message: 'Liability date saved' };
  },
});

export const approveStaffLiability = mutation({
  access: { permission: 'staff.update' },
  args: { liabilityId: v.id('staffLiabilities') },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.liabilityId);
    if (!row) return { success: false, message: 'Liability not found' };
    const auth = await requirePermission(ctx, 'staff.update', row.propertyId);
    if (!seesAllLiabilities(auth, row.propertyId)) {
      return { success: false, message: 'You can only view your own liabilities' };
    }
    if (row.status !== 'pending') {
      return { success: false, message: 'Only pending liabilities can be approved' };
    }
    const now = Date.now();
    await ctx.db.patch(args.liabilityId, {
      status: 'approved',
      approvedBy: auth.user._id,
      approvedAt: now,
      updatedAt: now,
    });
    const staff = await ctx.db.get(row.employeeId);
    const staffName = staff ? `${staff.firstName} ${staff.lastName}`.trim() : 'staff';
    await recordAudit(ctx, {
      propertyId: row.propertyId,
      category: 'payroll',
      action: 'payroll.liability_approved',
      summary: `Approved ${row.kind.replace(/_/g, ' ')} of ${row.remainingAmount} for ${staffName}`,
      entityType: 'staffLiabilities',
      entityId: row._id,
      actorUserId: auth.user._id,
      changes: { before: { status: 'pending' }, after: { status: 'approved', amount: row.remainingAmount } },
    });
    return {
      success: true,
      message: 'Approved — will deduct on next Prepare pay (or mark collected)',
    };
  },
});

export const waiveStaffLiability = mutation({
  access: { permission: 'staff.update' },
  args: { liabilityId: v.id('staffLiabilities'), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.liabilityId);
    if (!row) return { success: false, message: 'Liability not found' };
    const auth = await requirePermission(ctx, 'staff.update', row.propertyId);
    if (!seesAllLiabilities(auth, row.propertyId)) {
      return { success: false, message: 'You can only view your own liabilities' };
    }
    if (row.status !== 'pending' && row.status !== 'approved') {
      return { success: false, message: 'Only pending or approved liabilities can be waived' };
    }
    if (row.includedInPayrollId) {
      return { success: false, message: 'Already included in a payroll run' };
    }
    const now = Date.now();
    await ctx.db.patch(args.liabilityId, {
      status: 'waived',
      remainingAmount: 0,
      reason: args.note?.trim()
        ? `${row.reason} — Waived: ${args.note.trim()}`
        : row.reason,
      resolvedAt: now,
      resolvedBy: auth.user._id,
      updatedAt: now,
    });
    const staff = await ctx.db.get(row.employeeId);
    const staffName = staff ? `${staff.firstName} ${staff.lastName}`.trim() : 'staff';
    await recordAudit(ctx, {
      propertyId: row.propertyId,
      category: 'finance',
      action: 'finance.liability_waived',
      summary: `Waived ${row.kind.replace(/_/g, ' ')} of ${row.remainingAmount} for ${staffName}`,
      entityType: 'staffLiabilities',
      entityId: row._id,
      actorUserId: auth.user._id,
      changes: { before: { status: row.status, remainingAmount: row.remainingAmount }, after: { status: 'waived', remainingAmount: 0 } },
    });
    return { success: true, message: 'Liability waived' };
  },
});

export const collectStaffLiability = mutation({
  access: { permission: 'staff.update' },
  args: {
    liabilityId: v.id('staffLiabilities'),
    amount: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.liabilityId);
    if (!row) return { success: false, message: 'Liability not found' };
    const auth = await requirePermission(ctx, 'staff.update', row.propertyId);
    if (!seesAllLiabilities(auth, row.propertyId)) {
      return { success: false, message: 'You can only view your own liabilities' };
    }
    if (row.status !== 'pending' && row.status !== 'approved') {
      return { success: false, message: 'Only pending or approved liabilities can be collected' };
    }
    if (row.includedInPayrollId) {
      return { success: false, message: 'Already included in a payroll run — finish that run first' };
    }
    const take =
      args.amount === undefined
        ? row.remainingAmount
        : Math.round((args.amount + Number.EPSILON) * 100) / 100;
    if (!Number.isFinite(take) || take <= 0) {
      return { success: false, message: 'Collection amount must be greater than 0' };
    }
    if (take > row.remainingAmount + 0.0001) {
      return { success: false, message: 'Cannot collect more than remaining' };
    }
    const remaining = Math.round((row.remainingAmount - take + Number.EPSILON) * 100) / 100;
    const now = Date.now();
    const nextStatus = remaining <= 0.0001 ? 'collected' : row.status === 'pending' ? 'approved' : row.status;
    await ctx.db.patch(args.liabilityId, {
      remainingAmount: remaining,
      status: nextStatus,
      resolvedAt: remaining <= 0.0001 ? now : row.resolvedAt,
      resolvedBy: remaining <= 0.0001 ? auth.user._id : row.resolvedBy,
      updatedAt: now,
    });
    const staff = await ctx.db.get(row.employeeId);
    const staffName = staff ? `${staff.firstName} ${staff.lastName}`.trim() : 'staff';
    await recordAudit(ctx, {
      propertyId: row.propertyId,
      category: 'finance',
      action: 'finance.liability_collected',
      summary: `Collected ${take} of ${row.kind.replace(/_/g, ' ')} from ${staffName}`,
      entityType: 'staffLiabilities',
      entityId: row._id,
      actorUserId: auth.user._id,
      changes: {
        before: { remainingAmount: row.remainingAmount, status: row.status },
        after: { remainingAmount: remaining, collected: take, status: nextStatus },
      },
    });
    return {
      success: true,
      message: remaining <= 0.0001 ? 'Fully collected' : 'Partial collection recorded',
    };
  },
});
