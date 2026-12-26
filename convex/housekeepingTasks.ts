import { MutationCtx } from './_generated/server';
import { v } from 'convex/values';
import { requirePermission, tryRequirePermission } from './lib/rbac';
import {
  actorIsLead,
  addHelper,
  assignLeadAndHelpers,
  assertCanStart,
  canAssign,
  canCompleteAsSupervisor,
  createHousekeepingWork,
  enrichAssignments,
  inspectionReleaseRefusal,
  isOpenStatus,
  linkedStaffForUser,
  listAssignments,
  MODULE_PERMS,
  openHousekeepingTasksForRoom,
  queueInspectionAfterHousekeeping,
  recleanAfterFailedInspection,
  releaseRoomAfterInspection,
  setLead,
} from './lib/taskAssignment';
import { Id } from './_generated/dataModel';
import { isActiveStatus } from './lib/staffAccess';
import { postInventoryTransaction } from './lib/inventoryStock';
import { isHousekeeperRole } from './lib/shiftHelpers';
import { roomOccupiedByStay } from './lib/roomOccupancy';
import { mutation, query } from './lib/functions';

const taskTypeValidator = v.union(
  v.literal('checkout'),
  v.literal('stayover'),
  v.literal('deep-clean'),
  v.literal('inspection'),
);
const statusValidator = v.union(
  v.literal('pending'),
  v.literal('in-progress'),
  v.literal('completed'),
  v.literal('skipped'),
  v.literal('failed'),
);
const priorityValidator = v.union(
  v.literal('low'),
  v.literal('medium'),
  v.literal('high'),
  v.literal('urgent'),
);
const supplyValidator = v.object({
  inventoryItemId: v.id('inventoryItems'),
  quantity: v.number(),
});

async function replaceHousekeepingSupplies(
  ctx: MutationCtx,
  task: { _id: Id<'housekeepingTasks'>; propertyId: Id<'properties'> },
  supplies: Array<{ inventoryItemId: Id<'inventoryItems'>; quantity: number }>,
) {
  const existing = await ctx.db
    .query('housekeepingTaskSupplies')
    .withIndex('by_housekeepingTaskId', (q) => q.eq('housekeepingTaskId', task._id))
    .collect();
  for (const row of existing) await ctx.db.delete(row._id);
  const now = Date.now();
  for (const supply of supplies) {
    if (supply.quantity <= 0) continue;
    const item = await ctx.db.get(supply.inventoryItemId);
    if (!item || item.propertyId !== task.propertyId) {
      throw new Error('A supply item is not in this property inventory');
    }
    await ctx.db.insert('housekeepingTaskSupplies', {
      propertyId: task.propertyId,
      housekeepingTaskId: task._id,
      inventoryItemId: supply.inventoryItemId,
      quantity: supply.quantity,
      createdAt: now,
      updatedAt: now,
    });
  }
}

async function deductHousekeepingSupplies(ctx: MutationCtx, taskId: Id<'housekeepingTasks'>, taskType: string) {
  const supplies = await ctx.db
    .query('housekeepingTaskSupplies')
    .withIndex('by_housekeepingTaskId', (q) => q.eq('housekeepingTaskId', taskId))
    .collect();
  let shortageQty = 0;
  for (const supply of supplies) {
    const posted = await postInventoryTransaction(ctx, {
      inventoryItemId: supply.inventoryItemId,
      transactionType: 'usage',
      quantity: supply.quantity,
      referenceType: 'HousekeepingTask',
      referenceId: taskId,
      reason: `Used on housekeeping ${taskType}`,
      recordShortage: true,
    });
    if (posted.success === false) return posted;
    shortageQty += posted.shortageQty ?? 0;
  }
  return { success: true as const, shortageQty };
}

async function enrichTask(ctx: Parameters<typeof enrichAssignments>[0], task: {
  _id: Id<'housekeepingTasks'>;
  roomId: Id<'rooms'>;
  assignedTo?: Id<'staffs'>;
  reservationId?: Id<'reservations'>;
  dueAt?: number;
  status: string;
}) {
  const room = await ctx.db.get(task.roomId);
  const roomType = room ? await ctx.db.get(room.roomTypeId) : null;
  const reservation = task.reservationId ? await ctx.db.get(task.reservationId) : null;
  const assignmentInfo = await enrichAssignments(ctx, { housekeepingTaskId: task._id });
  const legacyLead = !assignmentInfo.lead && task.assignedTo
    ? await ctx.db.get(task.assignedTo)
    : null;
  const leadStaff = assignmentInfo.lead?.staff
    ?? (legacyLead
      ? { _id: legacyLead._id, firstName: legacyLead.firstName, lastName: legacyLead.lastName }
      : null);
  return {
    ...task,
    room: room ? { ...room, roomType } : null,
    reservation: reservation
      ? {
          _id: reservation._id,
          confirmationNumber: reservation.confirmationNumber,
          status: reservation.status,
        }
      : null,
    lead: assignmentInfo.lead,
    helpers: assignmentInfo.helpers,
    assignments: assignmentInfo.assignments,
    assignedToStaff: leadStaff,
    overdue: Boolean(task.dueAt && isOpenStatus(task.status) && task.dueAt < Date.now()),
  };
}

export const getAllHousekeepingTasks = query({
  access: { permission: MODULE_PERMS.housekeeping.read, propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    board: v.optional(v.union(
      v.literal('open'),
      v.literal('unassigned'),
      v.literal('mine'),
      v.literal('overdue'),
      v.literal('done'),
      v.literal('all'),
    )),
  },
  handler: async (ctx, args) => {
    try {
      const auth = await requirePermission(ctx, MODULE_PERMS.housekeeping.read, args.propertyId);
      const linked = await linkedStaffForUser(ctx, auth.user._id);
      const tasks = await ctx.db
        .query('housekeepingTasks')
        .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
        .collect();

      const tasksWithDetails = await Promise.all(tasks.map((task) => enrichTask(ctx, task)));
      const now = Date.now();
      const filtered = tasksWithDetails.filter((task) => {
        const open = isOpenStatus(task.status);
        if (!args.board || args.board === 'open') return open;
        if (args.board === 'done') return !open;
        if (args.board === 'all') return true;
        if (!open) return false;
        if (args.board === 'unassigned') return !task.lead && !task.assignedToStaff;
        if (args.board === 'overdue') {
          return Boolean(task.dueAt && task.dueAt < now);
        }
        if (args.board === 'mine') {
          if (!linked) return false;
          return task.assignments.some((row) => row.staffId === linked._id)
            || task.assignedTo === linked._id;
        }
        return open;
      });

      return { success: true, data: filtered };
    } catch (error) {
      console.log(`Failed to fetch housekeeping tasks: ${error}`);
      return { success: false, data: [], message: 'Failed to fetch housekeeping tasks' };
    }
  },
});

export const getHousekeepingTask = query({
  access: { permission: MODULE_PERMS.housekeeping.read },
  args: { taskId: v.id('housekeepingTasks') },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) {
      return { success: false, data: null, message: 'Housekeeping task not found' };
    }
    await requirePermission(ctx, MODULE_PERMS.housekeeping.read, task.propertyId);
    try {
      return { success: true, data: await enrichTask(ctx, task) };
    } catch (error) {
      console.log(`Failed to fetch housekeeping task: ${error}`);
      return { success: false, data: null, message: 'Failed to fetch housekeeping task' };
    }
  },
});

const HOUSEKEEPER_ONLY_MESSAGE = 'Only housekeepers can be assigned to a housekeeping task';

async function assertHousekeeperChoice(
  ctx: MutationCtx,
  propertyId: Id<'properties'>,
  staffId: Id<'staffs'>,
  alreadyAssigned: boolean,
): Promise<string | null> {
  const staff = await ctx.db.get(staffId);
  if (!staff || staff.propertyId !== propertyId) {
    return 'Assigned staff must belong to this property';
  }
  if (isHousekeeperRole(staff.role) || alreadyAssigned) return null;
  return HOUSEKEEPER_ONLY_MESSAGE;
}

export const listAssignableStaff = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {
    propertyId: v.id('properties'),
    onlyHousekeepers: v.optional(v.boolean()),
    includeIds: v.optional(v.array(v.id('staffs'))),
  },
  handler: async (ctx, args) => {
    const allowed =
      (await tryRequirePermission(ctx, MODULE_PERMS.housekeeping.read, args.propertyId))
      || (await tryRequirePermission(ctx, MODULE_PERMS.maintenance.read, args.propertyId))
      || (await tryRequirePermission(ctx, MODULE_PERMS.inventory.read, args.propertyId));
    if (!allowed) {
      throw new Error('Unauthorized');
    }
    const include = new Set(args.includeIds ?? []);
    const staff = await ctx.db
      .query('staffs')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    return staff
      .filter((row) => isActiveStatus(row.employmentStatus))
      .filter((row) => {
        if (!args.onlyHousekeepers) return true;
        if (include.has(row._id)) return true;
        return isHousekeeperRole(row.role);
      })
      .map((row) => ({
        _id: row._id,
        firstName: row.firstName,
        lastName: row.lastName,
        department: row.department,
        isHousekeeper: isHousekeeperRole(row.role),
      }));
  },
});

export const createHousekeepingTask = mutation({
  access: { permission: MODULE_PERMS.housekeeping.assign, propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    roomId: v.id('rooms'),
    assignedTo: v.optional(v.id('staffs')),
    helperIds: v.optional(v.array(v.id('staffs'))),
    taskType: taskTypeValidator,
    status: v.optional(statusValidator),
    priority: v.optional(priorityValidator),
    scheduledAt: v.optional(v.number()),
    estimatedDuration: v.optional(v.number()),
    notes: v.optional(v.string()),
    checklist: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    try {
      const chosenIds = [args.assignedTo, ...(args.helperIds ?? [])].filter(
        (id): id is Id<'staffs'> => Boolean(id),
      );
      for (const staffId of chosenIds) {
        const refusal = await assertHousekeeperChoice(ctx, args.propertyId, staffId, false);
        if (refusal) return { success: false, message: refusal };
      }
      const result = await createHousekeepingWork(ctx, {
        propertyId: args.propertyId,
        roomId: args.roomId,
        taskType: args.taskType,
        source: 'manual',
        priority: args.priority,
        scheduledAt: args.scheduledAt,
        estimatedDuration: args.estimatedDuration,
        notes: args.notes,
        createdBy: auth.user._id,
        leadId: args.assignedTo,
        helperIds: args.helperIds,
      });
      if (result.success && args.checklist) {
        await ctx.db.patch(result.id, { checklist: args.checklist });
      }
      return result;
    } catch (error) {
      console.log(`Failed to create housekeeping task: ${error}`);
      return { success: false, message: error instanceof Error ? error.message : 'Failed to create housekeeping task' };
    }
  },
});

/** Front desk files work for a room. No lead, helpers, status, or checklist edits. */
export const requestHousekeepingTask = mutation({
  access: { permission: 'housekeeping.task.request', propertyArg: "propertyId" },
  args: {
    propertyId: v.id('properties'),
    roomId: v.id('rooms'),
    taskType: taskTypeValidator,
    priority: v.optional(priorityValidator),
    scheduledAt: v.optional(v.number()),
    notes: v.string(),
  },
  returns: v.union(
    v.object({
      success: v.literal(true),
      id: v.id('housekeepingTasks'),
      message: v.string(),
    }),
    v.object({
      success: v.literal(false),
      message: v.string(),
      id: v.optional(v.id('housekeepingTasks')),
    }),
  ),
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const notes = args.notes.trim();
    if (!notes) {
      return { success: false as const, message: 'Say what the room needs' };
    }
    if (notes.length > 1000) {
      return { success: false as const, message: 'Notes are too long' };
    }
    try {
      const result = await createHousekeepingWork(ctx, {
        propertyId: args.propertyId,
        roomId: args.roomId,
        taskType: args.taskType,
        source: 'front_desk',
        priority: args.priority,
        scheduledAt: args.scheduledAt,
        notes,
        createdBy: auth.user._id,
        leadId: null,
      });
      if (result.success) {
        return {
          success: true as const,
          id: result.id,
          message: 'Housekeeping request sent. A supervisor will assign it.',
        };
      }
      return result;
    } catch (error) {
      console.log(`Failed to request housekeeping task: ${error}`);
      return { success: false as const, message: error instanceof Error ? error.message : 'Failed to request housekeeping' };
    }
  },
});

export const listHousekeepingSupplies = query({
  access: { permission: MODULE_PERMS.housekeeping.read },
  args: { taskId: v.id('housekeepingTasks') },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) return { success: false, data: [], message: 'Housekeeping task not found' };
    await requirePermission(ctx, MODULE_PERMS.housekeeping.read, task.propertyId);
    const rows = await ctx.db
      .query('housekeepingTaskSupplies')
      .withIndex('by_housekeepingTaskId', (q) => q.eq('housekeepingTaskId', args.taskId))
      .collect();
    const data = await Promise.all(rows.map(async (row) => {
      const item = await ctx.db.get(row.inventoryItemId);
      return { ...row, item };
    }));
    return { success: true, data };
  },
});

export const updateHousekeepingTask = mutation({
  access: { permission: MODULE_PERMS.housekeeping.update },
  args: {
    taskId: v.id('housekeepingTasks'),
    roomId: v.optional(v.id('rooms')),
    assignedTo: v.optional(v.id('staffs')),
    helperIds: v.optional(v.array(v.id('staffs'))),
    taskType: v.optional(taskTypeValidator),
    status: v.optional(statusValidator),
    priority: v.optional(priorityValidator),
    scheduledAt: v.optional(v.number()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    estimatedDuration: v.optional(v.number()),
    actualDuration: v.optional(v.number()),
    notes: v.optional(v.string()),
    checklist: v.optional(v.any()),
    supplies: v.optional(v.array(supplyValidator)),
  },
  handler: async (ctx, args) => {
    const existingTask = await ctx.db.get(args.taskId);
    if (!existingTask) {
      return { success: false, message: 'Housekeeping task not found' };
    }
    const auth = await requirePermission(ctx, MODULE_PERMS.housekeeping.update, existingTask.propertyId);
    const linked = await linkedStaffForUser(ctx, auth.user._id);
    const assignments = await listAssignments(ctx, { housekeepingTaskId: args.taskId });

    try {
      if (args.status === 'in-progress' && existingTask.status !== 'in-progress') {
        assertCanStart({ auth, module: 'housekeeping', assignments, staffId: linked?._id ?? null });
      }
      const nextType = args.taskType ?? existingTask.taskType;
      if (args.status === 'completed' && existingTask.status !== 'completed') {
        if (nextType === 'inspection') {
          const refusal = await inspectionReleaseRefusal(ctx, {
            auth,
            assignments,
            staffId: linked?._id ?? null,
            followsTaskId: existingTask.followsTaskId,
            failing: false,
          });
          if (refusal) return { success: false, message: refusal };
        } else {
          const supervisor = canCompleteAsSupervisor(auth, 'housekeeping');
          if (!supervisor && !actorIsLead(assignments, linked?._id ?? null)) {
            return { success: false, message: 'Only the lead or a supervisor can mark this room cleaned' };
          }
          if (!assignments.some((row) => row.role === 'lead') && !supervisor) {
            return { success: false, message: 'A lead must be assigned before the room can be marked cleaned' };
          }
        }
      }
      if (args.status === 'failed') {
        if (nextType !== 'inspection') {
          return { success: false, message: 'Only an inspection can be failed' };
        }
        const refusal = await inspectionReleaseRefusal(ctx, {
          auth,
          assignments,
          staffId: linked?._id ?? null,
          followsTaskId: existingTask.followsTaskId,
          failing: true,
        });
        if (refusal) return { success: false, message: refusal };
        if (!(args.notes ?? existingTask.notes)?.trim()) {
          return { success: false, message: 'Notes are required when an inspection fails' };
        }
      }
      if (args.status === 'skipped') {
        if (nextType === 'inspection') {
          return {
            success: false,
            message: 'Pass the inspection to release the room, or fail it with a note to send it back for cleaning',
          };
        }
        if (!canAssign(auth, 'housekeeping')) {
          return { success: false, message: 'Only a supervisor can skip a task' };
        }
        if (!args.notes && !existingTask.notes) {
          return { success: false, message: 'Notes are required when skipping a task' };
        }
      }

      if (args.roomId) {
        const room = await ctx.db.get(args.roomId);
        if (!room) return { success: false, message: 'Room does not exist' };
        if (room.propertyId !== existingTask.propertyId) {
          return { success: false, message: 'Room does not belong to this property' };
        }
      }

      const alreadyAssigned = new Set<Id<'staffs'>>(assignments.map((row) => row.staffId));
      if (existingTask.assignedTo) alreadyAssigned.add(existingTask.assignedTo);
      const chosenIds = [args.assignedTo, ...(args.helperIds ?? [])].filter(
        (id): id is Id<'staffs'> => Boolean(id),
      );
      for (const staffId of chosenIds) {
        const refusal = await assertHousekeeperChoice(
          ctx,
          existingTask.propertyId,
          staffId,
          alreadyAssigned.has(staffId),
        );
        if (refusal) return { success: false, message: refusal };
      }

      if (args.assignedTo && canAssign(auth, 'housekeeping')) {
        await setLead(ctx, {
          propertyId: existingTask.propertyId,
          parent: { housekeepingTaskId: args.taskId },
          staffId: args.assignedTo,
          assignedBy: auth.user._id,
        });
      }
      if (args.helperIds && canAssign(auth, 'housekeeping')) {
        for (const helperId of args.helperIds) {
          await addHelper(ctx, {
            propertyId: existingTask.propertyId,
            parent: { housekeepingTaskId: args.taskId },
            staffId: helperId,
            assignedBy: auth.user._id,
          });
        }
      }

      const now = Date.now();
      const updateData: Record<string, unknown> = { updatedAt: now };
      if (args.roomId !== undefined) updateData.roomId = args.roomId;
      if (args.taskType !== undefined) updateData.taskType = args.taskType;
      if (args.status !== undefined) updateData.status = args.status;
      if (args.priority !== undefined) updateData.priority = args.priority;
      if (args.scheduledAt !== undefined) updateData.scheduledAt = args.scheduledAt;
      if (args.estimatedDuration !== undefined) updateData.estimatedDuration = args.estimatedDuration;
      if (args.notes !== undefined) updateData.notes = args.notes;
      if (args.checklist !== undefined) updateData.checklist = args.checklist;

      if (args.status === 'in-progress' && existingTask.status !== 'in-progress' && !args.startedAt) {
        updateData.startedAt = now;
      } else if (args.startedAt !== undefined) {
        updateData.startedAt = args.startedAt;
      }

      if (args.status === 'completed' && existingTask.status !== 'completed') {
        updateData.completedAt = now;
        const startTime = args.startedAt || existingTask.startedAt || now;
        updateData.actualDuration = Math.round((now - startTime) / (1000 * 60));
      } else if (args.completedAt !== undefined) {
        updateData.completedAt = args.completedAt;
      }
      if (args.actualDuration !== undefined) {
        updateData.actualDuration = args.actualDuration;
      }
      if (args.supplies && existingTask.status !== 'completed') {
        await replaceHousekeepingSupplies(ctx, existingTask, args.supplies);
      }
      if (args.status === 'completed' && existingTask.status !== 'completed') {
        const deducted = await deductHousekeepingSupplies(ctx, args.taskId, args.taskType ?? existingTask.taskType);
        if (deducted.success === false) return { success: false, message: deducted.message };
      }

      await ctx.db.patch(args.taskId, updateData);
      const wasOpen = existingTask.status === 'pending' || existingTask.status === 'in-progress';
      let message = 'Housekeeping task updated successfully';
      const roomId = args.roomId ?? existingTask.roomId;
      const finished = { ...existingTask, roomId, taskType: nextType };
      if (wasOpen && (args.status === 'completed' || args.status === 'skipped') && nextType !== 'inspection') {
        message = await queueInspectionAfterHousekeeping(ctx, finished, auth.user._id, args.status === 'completed');
      }
      if (wasOpen && args.status === 'completed' && nextType === 'inspection') {
        message = await releaseRoomAfterInspection(ctx, finished);
      }
      if (wasOpen && args.status === 'failed' && nextType === 'inspection') {
        await recleanAfterFailedInspection(ctx, finished, auth.user._id);
        message = 'Inspection failed. The room went back for cleaning.';
      }
      return { success: true, message };
    } catch (error) {
      console.log(`Failed to update housekeeping task: ${error}`);
      return { success: false, message: error instanceof Error ? error.message : 'Failed to update housekeeping task' };
    }
  },
});

export const deleteHousekeepingTask = mutation({
  access: { permission: MODULE_PERMS.housekeeping.assign },
  args: { taskId: v.id('housekeepingTasks') },
  handler: async (ctx, args) => {
    const existingTask = await ctx.db.get(args.taskId);
    if (!existingTask) {
      return { success: false, message: 'Housekeeping task not found' };
    }
    await requirePermission(ctx, MODULE_PERMS.housekeeping.assign, existingTask.propertyId);

    try {
      if (existingTask.status === 'in-progress' || existingTask.status === 'completed') {
        return { success: false, message: 'Cannot delete in-progress or completed tasks' };
      }
      if (existingTask.status === 'pending') {
        const room = await ctx.db.get(existingTask.roomId);
        if (room && !(await roomOccupiedByStay(ctx, existingTask.roomId))) {
          const open = await openHousekeepingTasksForRoom(ctx, existingTask.roomId);
          const others = open.filter((task) => task._id !== existingTask._id);
          if (others.length === 0) {
            return {
              success: false,
              message: 'This task is keeping the room off sale. Mark it cleaned so a supervisor can inspect it, or pass the inspection to release the room.',
            };
          }
        }
      }
      const assignments = await listAssignments(ctx, { housekeepingTaskId: args.taskId });
      for (const row of assignments) {
        await ctx.db.delete(row._id);
      }
      const supplies = await ctx.db
        .query('housekeepingTaskSupplies')
        .withIndex('by_housekeepingTaskId', (q) => q.eq('housekeepingTaskId', args.taskId))
        .collect();
      for (const row of supplies) await ctx.db.delete(row._id);
      await ctx.db.delete(args.taskId);
      return { success: true, message: 'Housekeeping task deleted successfully' };
    } catch (error) {
      console.log(`Failed to delete housekeeping task: ${error}`);
      return { success: false, message: 'Failed to delete housekeeping task' };
    }
  },
});

export const migrateAssignedTo = mutation({
  access: { permission: MODULE_PERMS.housekeeping.assign, propertyArg: "propertyId" },
  args: { propertyId: v.id('properties') },
  handler: async (ctx, args) => {
    const tasks = await ctx.db
      .query('housekeepingTasks')
      .withIndex('by_propertyId', (q) => q.eq('propertyId', args.propertyId))
      .collect();
    let migrated = 0;
    for (const task of tasks) {
      if (!task.assignedTo) continue;
      const existing = await listAssignments(ctx, { housekeepingTaskId: task._id });
      if (existing.some((row) => row.role === 'lead')) continue;
      await assignLeadAndHelpers(ctx, {
        propertyId: args.propertyId,
        parent: { housekeepingTaskId: task._id },
        leadId: task.assignedTo,
      });
      migrated += 1;
    }
    return { success: true, message: `Migrated ${migrated} housekeeping assignments` };
  },
});
