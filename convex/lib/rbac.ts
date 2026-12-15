import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";
import { ensureUserFromIdentity } from "./userIdentity";
import { ADMINISTRATOR_ROLE_NAME } from "./systemRoles";
import {
  Action,
  GRANULAR_PERMISSIONS,
  Module,
  ROLE_PERMISSION_MATRIX,
  levelToActions,
} from "./permissionsData";

export type AuthContext = {
  user: Doc<"users">;
  roles: string[];
  propertyIds: Id<"properties">[];
  permissions: Record<string, boolean>;
  rolesByProperty: Record<string, string[]>;
  permissionsByProperty: Record<string, Record<string, boolean>>;
};

type Ctx = QueryCtx | MutationCtx;

function isModule(value: string): value is Module {
  return [
    "users", "roles", "properties", "staff", "reservations", "rooms", "fnb",
    "restaurant", "inventory", "financial", "finance", "reports", "system", "maintenance",
    "security", "expenses", "payroll",
  ].includes(value);
}

function isAction(value: string): value is Action {
  return [
    "create", "read", "update", "delete", "approve", "export", "admin", "settings", "audit",
  ].includes(value);
}

function parseGranularPermission(granularPerm: string): { module: Module; action: Action } | null {
  const [modulePart, actionPart] = granularPerm.split(".");
  if (!modulePart || !actionPart) return null;
  if (isModule(modulePart) && isAction(actionPart)) {
    return { module: modulePart, action: actionPart };
  }
  return null;
}

function hasRoleMatrixPermission(roles: string[], module: Module, action: Action): boolean {
  for (const role of roles) {
    const rolePermissions = ROLE_PERMISSION_MATRIX[role];
    if (!rolePermissions) continue;

    const permissionLevel = rolePermissions[module];
    if (permissionLevel && levelToActions[permissionLevel].includes(action)) {
      return true;
    }

    if ((rolePermissions as Record<string, boolean>)[`${module}.${action}`]) {
      return true;
    }
  }

  return false;
}

const LEGACY_ADMIN_ROLE_NAMES = new Set([
  "admin",
  "administrator",
  "admin role",
  "system admin",
]);

/** Property P&L. Supervisor stays on the operational tabs. Administrator always qualifies. */
function seesPropertyFinancialReport(roleName: string): boolean {
  const normalized = roleName.trim().toLowerCase();
  if (normalized === "supervisor") return false;
  if (LEGACY_ADMIN_ROLE_NAMES.has(normalized)) return true;
  const level = ROLE_PERMISSION_MATRIX[roleName]?.reports;
  return level === "FULL" || level === "LIMITED" || level === "VIEW";
}

function hasCustomModulePermission(
  permissions: Record<string, boolean>,
  module: Module,
  action: Action,
): boolean {
  return Boolean(permissions[`${module}.${action}`]);
}

export function hasGranularPermission(authContext: AuthContext, granularPerm: string): boolean {
  if (authContext.permissions[granularPerm]) {
    return true;
  }

  if (
    granularPerm === "reports.financial.read" &&
    authContext.roles.some((role) => seesPropertyFinancialReport(role))
  ) {
    return true;
  }

  const parsed = parseGranularPermission(granularPerm);
  if (parsed && hasCustomModulePermission(authContext.permissions, parsed.module, parsed.action)) {
    return true;
  }
  if (parsed && hasRoleMatrixPermission(authContext.roles, parsed.module, parsed.action)) {
    return true;
  }

  for (const permissions of Object.values(GRANULAR_PERMISSIONS)) {
    const mapped = permissions[granularPerm];
    if (mapped) {
      const nested = parseGranularPermission(mapped);
      if (nested && hasCustomModulePermission(authContext.permissions, nested.module, nested.action)) {
        return true;
      }
      if (nested && hasRoleMatrixPermission(authContext.roles, nested.module, nested.action)) {
        return true;
      }
    }
  }

  const compensationRoles = [
    "Administrator",
    "Director",
    "General Manager",
    "HR Manager",
    "Finance Manager",
  ];
  if (
    (granularPerm === "staff.compensation.read" || granularPerm === "staff.compensation.update") &&
    authContext.roles.some((role) => compensationRoles.includes(role))
  ) {
    return true;
  }

  const billingFullRoles = [
    "Administrator",
    "Director",
    "General Manager",
    "Finance Manager",
  ];
  if (
    granularPerm.startsWith("billing.") &&
    authContext.roles.some((role) => billingFullRoles.includes(role))
  ) {
    return true;
  }
  if (
    granularPerm === "billing.period.read" &&
    authContext.roles.some((role) => role === "Operations Manager" || role === "Manager")
  ) {
    return true;
  }

  // Same shift pages a waiter opens with fnb.read: Attendance and own Shift rows.
  if (
    granularPerm === "payroll.timesheet.create" &&
    authContext.roles.includes("Receptionist")
  ) {
    return true;
  }

  // File an unassigned housekeeping request. Does not grant assign, templates, or SLA.
  if (
    granularPerm === "housekeeping.task.request" &&
    authContext.roles.includes("Receptionist")
  ) {
    return true;
  }

  return false;
}

export async function getAuthContext(ctx: Ctx): Promise<AuthContext | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    return null;
  }

  const user = await ctx.db
    .query("users")
    .withIndex("byExternalId", (q) => q.eq("externalId", identity.subject))
    .unique();

  if (!user) {
    return null;
  }

  const userRoles = await ctx.db
    .query("userRoles")
    .withIndex("by_userId", (q) => q.eq("userId", user._id))
    .collect();

  const roles: string[] = [];
  const propertyIds: Id<"properties">[] = [];
  const permissions: Record<string, boolean> = {};
  const rolesByProperty: Record<string, string[]> = {};
  const permissionsByProperty: Record<string, Record<string, boolean>> = {};

  for (const userRole of userRoles) {
    const role = await ctx.db.get(userRole.roleId);
    if (!role) continue;

    const propertyId = userRole.propertyId;
    propertyIds.push(propertyId);

    roles.push(role.name);
    if (!rolesByProperty[propertyId]) {
      rolesByProperty[propertyId] = [];
    }
    if (!rolesByProperty[propertyId].includes(role.name)) {
      rolesByProperty[propertyId].push(role.name);
    }

    if (!permissionsByProperty[propertyId]) {
      permissionsByProperty[propertyId] = {};
    }

    const rolePermissions = role.permissions as Record<string, unknown> | undefined;
    if (!rolePermissions) continue;

    for (const [key, value] of Object.entries(rolePermissions)) {
      if (value) {
        permissions[key] = true;
        permissionsByProperty[propertyId][key] = true;
      }
    }
  }

  return {
    user,
    roles,
    propertyIds: [...new Set(propertyIds)],
    permissions,
    rolesByProperty,
    permissionsByProperty,
  };
}

export function scopeAuthContextToProperty(
  authContext: AuthContext,
  propertyId: Id<"properties">,
): AuthContext {
  return {
    ...authContext,
    roles: authContext.rolesByProperty[propertyId] ?? [],
    permissions: authContext.permissionsByProperty[propertyId] ?? {},
    propertyIds: authContext.propertyIds.filter((id) => id === propertyId),
  };
}

export function isAdministratorAtProperty(
  authContext: AuthContext,
  propertyId: Id<"properties">,
): boolean {
  return (authContext.rolesByProperty[propertyId] ?? []).includes(ADMINISTRATOR_ROLE_NAME);
}

export async function requireAuthContext(ctx: Ctx): Promise<AuthContext> {
  const authContext = await getAuthContext(ctx);
  if (!authContext) {
    throw new Error("Not authenticated");
  }
  return authContext;
}

export async function requirePermission(
  ctx: Ctx,
  granularPermission: string,
  propertyId?: Id<"properties">,
): Promise<AuthContext> {
  const authContext = await requireAuthContext(ctx);

  if (propertyId && !authContext.propertyIds.includes(propertyId)) {
    throw new Error("Unauthorized: no access to this property");
  }

  const scoped = propertyId
    ? scopeAuthContextToProperty(authContext, propertyId)
    : authContext;

  if (!hasGranularPermission(scoped, granularPermission)) {
    throw new Error("Unauthorized");
  }

  return authContext;
}

export async function tryRequirePermission(
  ctx: Ctx,
  granularPermission: string,
  propertyId?: Id<"properties">,
): Promise<AuthContext | null> {
  const authContext = await getAuthContext(ctx);
  if (!authContext) return null;
  if (propertyId && !authContext.propertyIds.includes(propertyId)) return null;
  const scoped = propertyId
    ? scopeAuthContextToProperty(authContext, propertyId)
    : authContext;
  if (!hasGranularPermission(scoped, granularPermission)) return null;
  return authContext;
}

export async function requireAuthenticated(ctx: Ctx): Promise<AuthContext> {
  return await requireAuthContext(ctx);
}

export async function userHasAnyRoles(ctx: Ctx, userId: Id<"users">): Promise<boolean> {
  const userRole = await ctx.db
    .query("userRoles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .first();
  return userRole !== null;
}

/**
 * A user with no role assignment anywhere may create their first property and become
 * its administrator. Once they hold any role, the permission is required.
 */
export async function requirePermissionOrFirstProperty(
  ctx: MutationCtx,
  granularPermission: string,
): Promise<AuthContext> {
  await ensureUserFromIdentity(ctx);
  const authContext = await requireAuthContext(ctx);

  if (!(await userHasAnyRoles(ctx, authContext.user._id))) {
    return authContext;
  }

  if (!hasGranularPermission(authContext, granularPermission)) {
    throw new Error("Unauthorized");
  }

  return authContext;
}

