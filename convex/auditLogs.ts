
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import {
  hasGranularPermission,
  requireAuthContext,
  requirePermission,
  scopeAuthContextToProperty,
} from "./lib/rbac";
import { query } from "./lib/functions";

const auditCategory = v.union(
  v.literal("user_admin"),
  v.literal("finance"),
  v.literal("inventory"),
  v.literal("reservation"),
  v.literal("payroll"),
  v.literal("settings"),
);

const auditScope = v.union(v.literal("property"), v.literal("organization"));

const auditLogValidator = v.object({
  _id: v.id("auditLogs"),
  _creationTime: v.number(),
  scope: auditScope,
  propertyId: v.optional(v.id("properties")),
  category: auditCategory,
  action: v.string(),
  summary: v.string(),
  entityType: v.string(),
  entityId: v.string(),
  userId: v.optional(v.id("users")),
  actorName: v.string(),
  changes: v.optional(v.any()),
  ipAddress: v.optional(v.string()),
  userAgent: v.optional(v.string()),
  timestamp: v.number(),
});

export const list = query({
  access: { authenticated: true },
  args: {
    scope: auditScope,
    propertyId: v.optional(v.id("properties")),
    category: v.optional(auditCategory),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(auditLogValidator),
  handler: async (ctx, args) => {
    if (args.scope === "property") {
      if (!args.propertyId) {
        throw new Error("Choose a property");
      }
      await requirePermission(ctx, "system.audit", args.propertyId);
      if (args.category) {
        const category = args.category;
        const propertyId = args.propertyId;
        return await ctx.db
          .query("auditLogs")
          .withIndex("by_propertyId_and_category_and_timestamp", (q) =>
            q.eq("propertyId", propertyId).eq("category", category),
          )
          .order("desc")
          .paginate(args.paginationOpts);
      }
      const propertyId = args.propertyId;
      return await ctx.db
        .query("auditLogs")
        .withIndex("by_propertyId_timestamp", (q) => q.eq("propertyId", propertyId))
        .order("desc")
        .paginate(args.paginationOpts);
    }

    const auth = await requireAuthContext(ctx);
    const allowed = auth.propertyIds.some((propertyId) =>
      hasGranularPermission(scopeAuthContextToProperty(auth, propertyId), "system.audit"),
    );
    if (!allowed) {
      throw new Error("Unauthorized");
    }

    if (args.category) {
      const category = args.category;
      return await ctx.db
        .query("auditLogs")
        .withIndex("by_scope_and_category_and_timestamp", (q) =>
          q.eq("scope", "organization").eq("category", category),
        )
        .order("desc")
        .paginate(args.paginationOpts);
    }

    return await ctx.db
      .query("auditLogs")
      .withIndex("by_scope_and_timestamp", (q) => q.eq("scope", "organization"))
      .order("desc")
      .paginate(args.paginationOpts);
  },
});
