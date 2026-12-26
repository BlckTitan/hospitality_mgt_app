import { describe, expect, it } from "vitest";
import { hasGranularPermission, type AuthContext } from "./rbac";
import { buildRolePermissions } from "./rolePermissionCatalog";

function authFor(role: string, permissions: Record<string, boolean>): AuthContext {
  return {
    user: {
      _id: "users:1" as AuthContext["user"]["_id"],
      _creationTime: 0,
      externalId: "user_1",
      email: "user@example.com",
      name: "Test User",
      isActive: true,
      createdAt: 0,
      updatedAt: 0,
    },
    roles: [role],
    propertyIds: [],
    permissions,
    rolesByProperty: {},
    permissionsByProperty: {},
  };
}

describe("hasGranularPermission", () => {
  it("lets a receptionist create reservations from the stored role map", () => {
    const auth = authFor("Receptionist", buildRolePermissions("Receptionist"));
    expect(hasGranularPermission(auth, "reservations.create")).toBe(true);
    expect(hasGranularPermission(auth, "reservations.read")).toBe(true);
  });

  it("does not let a waiter create reservations", () => {
    const auth = authFor("Waiter", buildRolePermissions("Waiter"));
    expect(hasGranularPermission(auth, "reservations.create")).toBe(false);
    expect(hasGranularPermission(auth, "fnb.read")).toBe(true);
  });

  it("lets a receptionist open their own timesheet without staff directory access", () => {
    const auth = authFor("Receptionist", buildRolePermissions("Receptionist"));
    expect(hasGranularPermission(auth, "payroll.timesheet.create")).toBe(true);
    expect(hasGranularPermission(auth, "staff.read")).toBe(false);
  });

  it("lets an administrator read the property financial report", () => {
    const auth = authFor("Administrator", buildRolePermissions("Administrator"));
    expect(hasGranularPermission(auth, "reports.financial.read")).toBe(true);
  });
});
