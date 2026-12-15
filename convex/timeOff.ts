
import { v } from "convex/values";
import { requirePermission } from "./lib/rbac";
import { assertCanApproveStaff, restrictToDirectReports } from "./lib/staffAccess";
import { startOfUtcDay, workingDaysInclusive } from "./lib/payrollHelpers";
import { recordAudit } from "./lib/audit";
import { mutation, query } from "./lib/functions";

export const listTimeOff = query({
  access: { permission: "payroll.leave.read", propertyArg: "propertyId" },
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const rows = await restrictToDirectReports(
      ctx,
      auth,
      await ctx.db
        .query("timeOff")
        .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
        .collect(),
    );
    const enriched = await Promise.all(
      rows.map(async (row) => {
        const staff = await ctx.db.get(row.employeeId);
        const timeOffType = await ctx.db.get(row.timeOffTypeId);
        return {
          ...row,
          staffName: staff ? `${staff.firstName} ${staff.lastName}` : "Unknown",
          timeOffTypeName: timeOffType?.name ?? "Unknown",
          paid: timeOffType?.paid ?? true,
        };
      })
    );
    enriched.sort((a, b) => b.startDate - a.startDate);
    return { success: true, data: enriched };
  },
});

export const createTimeOff = mutation({
  access: { permission: "payroll.leave.create", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    employeeId: v.id("staffs"),
    timeOffTypeId: v.id("timeOffTypes"),
    startDate: v.number(),
    endDate: v.number(),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const startDate = startOfUtcDay(args.startDate);
    const endDate = startOfUtcDay(args.endDate);
    if (endDate < startDate) {
      return { success: false, message: "End date must be on or after start date" };
    }
    const now = Date.now();
    const id = await ctx.db.insert("timeOff", {
      propertyId: args.propertyId,
      employeeId: args.employeeId,
      timeOffTypeId: args.timeOffTypeId,
      startDate,
      endDate,
      days: workingDaysInclusive(startDate, endDate),
      status: "pending",
      notes: args.notes,
      createdAt: now,
      updatedAt: now,
    });
    return { success: true, message: "Time off recorded", id };
  },
});

export const approveTimeOff = mutation({
  access: { permission: "payroll.leave.approve" },
  args: { timeOffId: v.id("timeOff") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.timeOffId);
    if (!row) return { success: false, message: "Time off not found" };
    const auth = await requirePermission(ctx, "payroll.leave.approve", row.propertyId);
    const teamError = await assertCanApproveStaff(ctx, auth, row.employeeId);
    if (teamError) return { success: false, message: teamError };
    await ctx.db.patch(args.timeOffId, {
      status: "approved",
      approvedBy: auth.user._id,
      approvedAt: Date.now(),
      updatedAt: Date.now(),
    });
    const staff = await ctx.db.get(row.employeeId);
    const name = staff ? `${staff.firstName} ${staff.lastName}`.trim() : "staff";
    await recordAudit(ctx, {
      propertyId: row.propertyId,
      category: "payroll",
      action: "payroll.time_off_approved",
      summary: `Approved ${row.days} days off for ${name}`,
      entityType: "timeOff",
      entityId: row._id,
      actorUserId: auth.user._id,
      changes: { before: { status: row.status }, after: { status: "approved", days: row.days } },
    });
    return { success: true, message: "Time off approved" };
  },
});

export const rejectTimeOff = mutation({
  access: { permission: "payroll.leave.approve" },
  args: { timeOffId: v.id("timeOff") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.timeOffId);
    if (!row) return { success: false, message: "Time off not found" };
    const auth = await requirePermission(ctx, "payroll.leave.approve", row.propertyId);
    const teamError = await assertCanApproveStaff(ctx, auth, row.employeeId);
    if (teamError) return { success: false, message: teamError };
    await ctx.db.patch(args.timeOffId, {
      status: "rejected",
      approvedBy: auth.user._id,
      approvedAt: Date.now(),
      updatedAt: Date.now(),
    });
    const staff = await ctx.db.get(row.employeeId);
    const name = staff ? `${staff.firstName} ${staff.lastName}`.trim() : "staff";
    await recordAudit(ctx, {
      propertyId: row.propertyId,
      category: "payroll",
      action: "payroll.time_off_rejected",
      summary: `Rejected time off for ${name}`,
      entityType: "timeOff",
      entityId: row._id,
      actorUserId: auth.user._id,
      changes: { before: { status: row.status }, after: { status: "rejected" } },
    });
    return { success: true, message: "Time off rejected" };
  },
});
