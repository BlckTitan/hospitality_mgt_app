import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "./_generated/server";
import { ROLE_AUDIT_ENTITY, grantedPermissions } from "./lib/auditLog";
import { requirePermission } from "./lib/rbac";

const permissionMap = v.record(v.string(), v.boolean());

const roleAuditRow = v.object({
  id: v.id("auditLogs"),
  performedBy: v.string(),
  performedByEmail: v.union(v.string(), v.null()),
  action: v.union(v.literal("created"), v.literal("updated"), v.literal("deleted")),
  roleName: v.string(),
  roleId: v.string(),
  previousPermissions: v.union(permissionMap, v.null()),
  nextPermissions: v.union(permissionMap, v.null()),
  propertyName: v.string(),
  timestamp: v.number(),
});

function readAction(action: string): "created" | "updated" | "deleted" {
  if (action === "created" || action === "updated" || action === "deleted") return action;
  return "updated";
}

function readPermissionSide(value: unknown): Record<string, boolean> | null {
  if (value === null || value === undefined) return null;
  return grantedPermissions(value);
}

function readChanges(changes: unknown): {
  roleName: string;
  previousPermissions: Record<string, boolean> | null;
  nextPermissions: Record<string, boolean> | null;
} {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    return { roleName: "Unknown role", previousPermissions: null, nextPermissions: null };
  }
  const record = changes as Record<string, unknown>;
  const roleName =
    typeof record.roleName === "string" && record.roleName.trim()
      ? record.roleName
      : "Unknown role";
  return {
    roleName,
    previousPermissions: readPermissionSide(record.previousPermissions),
    nextPermissions: readPermissionSide(record.nextPermissions),
  };
}

export const listRoleChanges = query({
  args: {
    propertyId: v.id("properties"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(roleAuditRow),
  handler: async (ctx, args) => {
    await requirePermission(ctx, "roles.read", args.propertyId);
    const property = await ctx.db.get(args.propertyId);
    const propertyName = property?.name ?? "Unknown property";

    const result = await ctx.db
      .query("auditLogs")
      .withIndex("by_propertyId_and_entityType_and_timestamp", (q) =>
        q.eq("propertyId", args.propertyId).eq("entityType", ROLE_AUDIT_ENTITY),
      )
      .order("desc")
      .paginate(args.paginationOpts);

    const page = [];
    for (const row of result.page) {
      const actor = row.userId ? await ctx.db.get(row.userId) : null;
      const changes = readChanges(row.changes);
      page.push({
        id: row._id,
        performedBy: actor?.name || row.actorName || "Unknown",
        performedByEmail: actor?.email ?? null,
        action: readAction(row.action),
        roleName: changes.roleName,
        roleId: row.entityId,
        previousPermissions: changes.previousPermissions,
        nextPermissions: changes.nextPermissions,
        propertyName,
        timestamp: row.timestamp,
      });
    }

    return { ...result, page };
  },
});
