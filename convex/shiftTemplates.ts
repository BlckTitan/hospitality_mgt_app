
import { v } from "convex/values";
import { requirePermission, tryRequirePermission } from "./lib/rbac";
import { SHIFT_DEPARTMENTS } from "./lib/shiftHelpers";
import { clockPlusDuration } from "./lib/rotation";
import { mutation, query } from "./lib/functions";

const departmentValidator = v.union(
  v.literal("front-office"),
  v.literal("housekeeping"),
  v.literal("fnb"),
  v.literal("restaurant"),
  v.literal("maintenance"),
  v.literal("finance"),
  v.literal("admin"),
  v.literal("other")
);

export const listShiftTemplates = query({
  access: { permission: "staff.read", propertyArg: "propertyId" },
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("shiftTemplates")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
      .collect();
    rows.sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
    const withCounts = await Promise.all(
      rows.map(async (row) => {
        const assigned = await ctx.db
          .query("staffs")
          .withIndex("by_shiftTemplateId", (q) => q.eq("shiftTemplateId", row._id))
          .collect();
        return {
          ...row,
          assignedCount: assigned.length,
        };
      })
    );
    return { success: true, data: withCounts, departments: SHIFT_DEPARTMENTS };
  },
});

export const getShiftTemplate = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { templateId: v.id("shiftTemplates") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.templateId);
    if (!row) return { success: false, data: null, message: "Department shift not found" };
    const canRead = await tryRequirePermission(ctx, "staff.read", row.propertyId);
    const canOpen = canRead ?? (await tryRequirePermission(ctx, "staff.update", row.propertyId));
    if (!canOpen) {
      return {
        success: false,
        data: null,
        message: "You do not have access to this department shift",
      };
    }
    return { success: true, data: row };
  },
});

export const createShiftTemplate = mutation({
  access: { permission: "staff.update", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    department: departmentValidator,
    name: v.string(),
    startTime: v.string(),
    endTime: v.string(),
    durationMinutes: v.optional(v.number()),
    isDefault: v.boolean(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    if (args.isDefault) {
      const existing = await ctx.db
        .query("shiftTemplates")
        .withIndex("by_propertyId_department", (q) =>
          q.eq("propertyId", args.propertyId).eq("department", args.department)
        )
        .collect();
      for (const row of existing) {
        if (row.isDefault) {
          await ctx.db.patch(row._id, { isDefault: false, updatedAt: now });
        }
      }
    }
    const durationMinutes = args.durationMinutes && args.durationMinutes > 0
      ? Math.round(args.durationMinutes)
      : undefined;
    if (durationMinutes != null && (durationMinutes < 15 || durationMinutes > 72 * 60)) {
      return { success: false, message: "Duty length must be between 15 minutes and 72 hours" };
    }
    const id = await ctx.db.insert("shiftTemplates", {
      propertyId: args.propertyId,
      department: args.department,
      name: args.name.trim(),
      startTime: args.startTime,
      endTime: durationMinutes ? clockPlusDuration(args.startTime, durationMinutes) : args.endTime,
      ...(durationMinutes ? { durationMinutes } : {}),
      isDefault: args.isDefault,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    return { success: true, id, message: "Department shift created" };
  },
});

export const updateShiftTemplate = mutation({
  access: { permission: "staff.update" },
  args: {
    templateId: v.id("shiftTemplates"),
    name: v.optional(v.string()),
    startTime: v.optional(v.string()),
    endTime: v.optional(v.string()),
    durationMinutes: v.optional(v.number()),
    isDefault: v.optional(v.boolean()),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.get(args.templateId);
    if (!existing) return { success: false, message: "Shift not found" };
    await requirePermission(ctx, "staff.update", existing.propertyId);
    const now = Date.now();
    if (args.isDefault) {
      const siblings = await ctx.db
        .query("shiftTemplates")
        .withIndex("by_propertyId_department", (q) =>
          q.eq("propertyId", existing.propertyId).eq("department", existing.department)
        )
        .collect();
      for (const row of siblings) {
        if (row._id !== args.templateId && row.isDefault) {
          await ctx.db.patch(row._id, { isDefault: false, updatedAt: now });
        }
      }
    }
    const startTime = args.startTime ?? existing.startTime;
    const durationMinutes = args.durationMinutes && args.durationMinutes > 0
      ? Math.round(args.durationMinutes)
      : existing.durationMinutes;
    if (durationMinutes != null && (durationMinutes < 15 || durationMinutes > 72 * 60)) {
      return { success: false, message: "Duty length must be between 15 minutes and 72 hours" };
    }
    await ctx.db.patch(args.templateId, {
      name: args.name?.trim() ?? existing.name,
      startTime,
      endTime: durationMinutes ? clockPlusDuration(startTime, durationMinutes) : (args.endTime ?? existing.endTime),
      ...(durationMinutes ? { durationMinutes } : {}),
      isDefault: args.isDefault ?? existing.isDefault,
      isActive: args.isActive ?? existing.isActive,
      updatedAt: now,
    });
    return { success: true, message: "Department shift updated" };
  },
});
