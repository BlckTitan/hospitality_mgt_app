import { Id } from "../_generated/dataModel";
import { MutationCtx } from "../_generated/server";
import {
  AuthContext,
  hasGranularPermission,
  scopeAuthContextToProperty,
} from "./rbac";

export const ROLE_AUDIT_ENTITY = "roles";

export type RoleAuditAction = "created" | "updated" | "deleted";

export type RoleChangeActor = {
  userId: Id<"users">;
  propertyId: Id<"properties">;
};

/** Keys set to true. False and non-booleans are omitted so the trail stores grants only. */
export function grantedPermissions(permissions: unknown): Record<string, boolean> {
  if (!permissions || typeof permissions !== "object" || Array.isArray(permissions)) {
    return {};
  }
  const granted: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(permissions as Record<string, unknown>)) {
    if (value === true) granted[key] = true;
  }
  return granted;
}

export function samePermissionGrants(
  previous: Record<string, boolean>,
  next: Record<string, boolean>,
): boolean {
  const previousKeys = Object.keys(previous).sort();
  const nextKeys = Object.keys(next).sort();
  if (previousKeys.length !== nextKeys.length) return false;
  return previousKeys.every((key, index) => key === nextKeys[index]);
}

/**
 * The property recorded for a custom role is also the property that role may be assigned at.
 * System roles stay shared. One eligible property is used when the client does not send one.
 */
export function resolveRoleChangeProperty(
  auth: AuthContext,
  permission: string,
  propertyId?: Id<"properties">,
): { ok: true; propertyId: Id<"properties"> } | { ok: false; message: string } {
  const eligible = auth.propertyIds.filter((id) =>
    hasGranularPermission(scopeAuthContextToProperty(auth, id), permission),
  );

  if (propertyId) {
    if (!eligible.includes(propertyId)) {
      return { ok: false, message: "You cannot change roles at this property" };
    }
    return { ok: true, propertyId };
  }

  if (eligible.length === 1) {
    return { ok: true, propertyId: eligible[0] };
  }
  if (eligible.length === 0) {
    return { ok: false, message: "Unauthorized" };
  }
  return { ok: false, message: "Select the property where this change is recorded" };
}

export async function recordRoleChange(
  ctx: MutationCtx,
  args: {
    actor: RoleChangeActor;
    action: RoleAuditAction;
    roleId: Id<"roles">;
    roleName: string;
    previousPermissions: Record<string, boolean> | null;
    nextPermissions: Record<string, boolean> | null;
  },
): Promise<void> {
  const actor = await ctx.db.get(args.actor.userId);
  const verb =
    args.action === "created" ? "Created" : args.action === "deleted" ? "Deleted" : "Updated";
  await ctx.db.insert("auditLogs", {
    scope: "property",
    propertyId: args.actor.propertyId,
    category: "user_admin",
    userId: args.actor.userId,
    actorName: actor?.name || actor?.email || "Unknown user",
    action: args.action,
    summary: `${verb} role ${args.roleName}`,
    entityType: ROLE_AUDIT_ENTITY,
    entityId: args.roleId,
    changes: {
      roleName: args.roleName,
      previousPermissions: args.previousPermissions,
      nextPermissions: args.nextPermissions,
    },
    timestamp: Date.now(),
  });
}
