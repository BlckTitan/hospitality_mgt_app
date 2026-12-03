import {
  Action,
  BILLING_FULL_KEYS,
  BILLING_VIEW_KEYS,
  COMPENSATION_KEYS,
  GRANULAR_PERMISSIONS,
  HOUSEKEEPING_TASK_KEYS,
  INVENTORY_TASK_KEYS,
  MAINTENANCE_ORDER_KEYS,
  MODULE_ACTION_KEYS,
  Module,
  PermissionLevel,
  ROLE_PERMISSION_MATRIX,
  TASK_FULL_KEYS,
  levelToActions,
} from "./permissionsData";

export type SystemRoleDefinition = {
  name: string;
  summary: string;
};

/** Roles from ai/RBAC.md — names must match ROLE_PERMISSION_MATRIX keys. */
export const SYSTEM_ROLE_DEFINITIONS: SystemRoleDefinition[] = [
  { name: "Administrator", summary: "Full system access for property owners and IT administrators" },
  { name: "Director", summary: "Executive oversight across property operations and finance" },
  { name: "General Manager", summary: "Overall property management with full operational access" },
  { name: "Operations Manager", summary: "Day-to-day operations across rooms, F&B, inventory, and maintenance" },
  { name: "Finance Manager", summary: "Financial management, billing, expenses, and payroll" },
  { name: "HR Manager", summary: "Staff, payroll, and limited user administration" },
  { name: "IT Manager", summary: "Users, roles, system settings, and cross-module support access" },
  { name: "Manager", summary: "Department manager with broad operational access" },
  { name: "Assistant Manager", summary: "Supports managers on reservations, F&B, and team oversight" },
  { name: "Supervisor", summary: "Floor supervisor for F&B, tasks, hours, and direct reports" },
  { name: "Receptionist", summary: "Front desk reservations, guests, and rooms" },
  { name: "Concierge", summary: "Guest services with limited reservation access" },
  { name: "Housekeeping", summary: "Housekeeping tasks and limited room / reservation visibility" },
  { name: "Waiter", summary: "F&B service orders" },
  { name: "Bartender", summary: "Bar operations, POS, and limited store inventory" },
  { name: "Cook / Chef", summary: "Kitchen operations and limited inventory" },
  { name: "Kitchen Assistant", summary: "Kitchen support with limited F&B and inventory access" },
  { name: "Maintenance Staff", summary: "Maintenance work orders and facilities" },
  { name: "Security Officer", summary: "Security and access logs" },
  { name: "Laundry Attendant", summary: "Laundry processing for hotel linens, towels, and guest items" },
];

const COMPENSATION_ROLES = new Set([
  "Administrator",
  "Director",
  "General Manager",
  "HR Manager",
  "Finance Manager",
]);

const BILLING_FULL_ROLES = new Set([
  "Administrator",
  "Director",
  "General Manager",
  "Finance Manager",
]);

const BILLING_VIEW_ROLES = new Set([
  "Operations Manager",
  "Manager",
]);

const TASK_FULL_ROLES = new Set([
  "Administrator",
  "Director",
  "General Manager",
  "Operations Manager",
]);

/** Hours and time off for direct reports. Payroll Limited must not open runs or pay. */
const SHIFT_LEAD_ROLES = new Set(["Assistant Manager", "Supervisor"]);

const SHIFT_LEAD_PAYROLL_REVOKE = [
  "payroll.employee.read",
  "payroll.employee.create",
  "payroll.employee.update",
  "payroll.run.read",
  "payroll.run.create",
  "payroll.run.calculate",
  "payroll.payslip.read",
] as const;

function grant(keys: readonly string[], permissions: Record<string, boolean>) {
  for (const key of keys) {
    permissions[key] = true;
  }
}

function revoke(keys: readonly string[], permissions: Record<string, boolean>) {
  for (const key of keys) {
    delete permissions[key];
  }
}

function expandModuleLevel(
  module: Module,
  level: PermissionLevel,
  permissions: Record<string, boolean>,
) {
  const allowed = new Set(levelToActions[level]);
  for (const action of MODULE_ACTION_KEYS[module]) {
    if (allowed.has(action)) {
      permissions[`${module}.${action}`] = true;
    }
  }
}

function expandPayrollGranular(
  level: PermissionLevel,
  permissions: Record<string, boolean>,
) {
  const allowed = new Set(levelToActions[level]);
  for (const [granular, mapped] of Object.entries(GRANULAR_PERMISSIONS.payroll)) {
    const action = mapped.split(".")[1] as Action;
    if (allowed.has(action)) {
      permissions[granular] = true;
    }
  }
}

function expandTaskKeysFromModules(
  roleName: string,
  matrix: Record<string, PermissionLevel | undefined>,
  permissions: Record<string, boolean>,
) {
  if (TASK_FULL_ROLES.has(roleName)) {
    grant(TASK_FULL_KEYS, permissions);
    return;
  }

  const reservations = matrix.reservations ?? "NONE";
  const maintenance = matrix.maintenance ?? "NONE";
  const inventory = matrix.inventory ?? "NONE";
  const fnb = matrix.fnb ?? "NONE";

  // Housekeeping Staff: read + update (complete only as lead — enforced in mutations)
  if (roleName === "Housekeeping") {
    grant(["housekeeping.task.read", "housekeeping.task.update"], permissions);
  } else if (roleName === "Receptionist") {
    // Request files an unassigned task. Assign, templates, and SLA stay off.
    grant(["housekeeping.task.read", "housekeeping.task.request"], permissions);
  } else if (roleName === "Supervisor") {
    // Assign + complete across F&B / housekeeping / inventory task modules
    grant(
      [
        "housekeeping.task.read",
        "housekeeping.task.assign",
        "housekeeping.task.update",
        "housekeeping.task.complete",
        "inventory.task.read",
        "inventory.task.assign",
        "inventory.task.update",
        "inventory.task.complete",
        "maintenance.order.read",
        "maintenance.order.assign",
        "maintenance.order.update",
        "maintenance.order.complete",
      ],
      permissions,
    );
  } else if (roleName === "Maintenance Staff") {
    grant(["maintenance.order.read", "maintenance.order.update"], permissions);
  } else if (
    roleName === "Bartender" ||
    roleName === "Cook / Chef" ||
    roleName === "Kitchen Assistant"
  ) {
    grant(["inventory.task.read", "inventory.task.update"], permissions);
  } else {
    // Derive from module levels for remaining management roles
    if (reservations !== "NONE") {
      const actions = new Set(levelToActions[reservations]);
      if (actions.has("read")) permissions["housekeeping.task.read"] = true;
      if (actions.has("update")) {
        permissions["housekeeping.task.assign"] = true;
        permissions["housekeeping.task.update"] = true;
        permissions["housekeeping.task.complete"] = true;
      }
    }
    if (maintenance !== "NONE") {
      const actions = new Set(levelToActions[maintenance]);
      if (actions.has("read")) permissions["maintenance.order.read"] = true;
      if (actions.has("update") || actions.has("create")) {
        permissions["maintenance.order.assign"] = true;
        permissions["maintenance.order.update"] = true;
        permissions["maintenance.order.complete"] = true;
      }
    }
    if (inventory !== "NONE" || fnb === "FULL" || fnb === "LIMITED") {
      const invLevel = inventory !== "NONE" ? inventory : "VIEW";
      const actions = new Set(levelToActions[invLevel]);
      if (actions.has("read") || fnb !== "NONE") {
        permissions["inventory.task.read"] = true;
      }
      if (actions.has("update")) {
        permissions["inventory.task.assign"] = true;
        permissions["inventory.task.update"] = true;
        permissions["inventory.task.complete"] = true;
      }
    }
  }

  // Strip assign/complete from pure operational staff who only get read+update
  if (roleName === "Housekeeping") {
    revoke(["housekeeping.task.assign", "housekeeping.task.complete"], permissions);
  }
  if (roleName === "Maintenance Staff") {
    revoke(
      ["maintenance.order.assign", "maintenance.order.complete", ...HOUSEKEEPING_TASK_KEYS, ...INVENTORY_TASK_KEYS],
      permissions,
    );
    grant(["maintenance.order.read", "maintenance.order.update"], permissions);
  }
  if (
    roleName === "Bartender" ||
    roleName === "Cook / Chef" ||
    roleName === "Kitchen Assistant"
  ) {
    revoke(
      [
        "inventory.task.assign",
        "inventory.task.complete",
        ...HOUSEKEEPING_TASK_KEYS,
        ...MAINTENANCE_ORDER_KEYS,
      ],
      permissions,
    );
    grant(["inventory.task.read", "inventory.task.update"], permissions);
  }
}

/**
 * Build the boolean permission map stored on a Role document.
 * Coarse matrix first, then RBAC.md granular overrides (billing, compensation, tasks).
 */
export function buildRolePermissions(roleName: string): Record<string, boolean> {
  const matrix = ROLE_PERMISSION_MATRIX[roleName];
  const permissions: Record<string, boolean> = {
    "staff.self.read": true,
  };

  if (!matrix) {
    return permissions;
  }

  for (const [module, level] of Object.entries(matrix) as [Module, PermissionLevel][]) {
    if (!level || level === "NONE") continue;
    expandModuleLevel(module, level, permissions);

    // Mirror finance ↔ financial for legacy key usage
    if (module === "finance" && !matrix.financial) {
      expandModuleLevel("financial", level, permissions);
    }
    if (module === "financial" && !matrix.finance) {
      expandModuleLevel("finance", level, permissions);
    }

    if (module === "payroll") {
      expandPayrollGranular(level, permissions);
    }

    if (module === "inventory" && (level === "FULL" || level === "LIMITED")) {
      if (level === "FULL" || levelToActions[level].includes("update")) {
        permissions["inventory.po.pay"] = level === "FULL";
      }
    }

    if (module === "fnb" && level === "FULL") {
      grant(["fnb.stock.reopen", "fnb.stock.received"], permissions);
    }
    if (module === "inventory" && level === "FULL") {
      grant(["inventory.quantity.correct"], permissions);
    }
  }

  // Explicit billing (not derived from finance LIMITED)
  if (BILLING_FULL_ROLES.has(roleName)) {
    grant(BILLING_FULL_KEYS, permissions);
  } else if (BILLING_VIEW_ROLES.has(roleName)) {
    grant(BILLING_VIEW_KEYS, permissions);
  }

  if (COMPENSATION_ROLES.has(roleName)) {
    grant(COMPENSATION_KEYS, permissions);
  }

  expandTaskKeysFromModules(roleName, matrix as Record<string, PermissionLevel | undefined>, permissions);

  // IT Manager: users/roles full already from matrix; ensure system keys
  if (roleName === "IT Manager") {
    grant(["system.admin", "system.settings", "system.audit"], permissions);
  }

  // Director system LIMITED → settings but not full admin/audit wipe
  if (roleName === "Director") {
    permissions["system.settings"] = true;
    delete permissions["system.admin"];
    delete permissions["system.audit"];
  }

  // Receptionist stays on the matrix: fnb, restaurant, and reports are NONE.
  // Menu-read keys would open Bar Management and Restaurant in the nav.
  // A waiter opens Attendance and their own Shift rows with fnb.read.
  // The same pages open with the employee hours key. staff.read would also
  // open the staff directory and department shifts.
  if (roleName === "Receptionist") {
    permissions["payroll.timesheet.create"] = true;
  }

  if (SHIFT_LEAD_ROLES.has(roleName)) {
    revoke(SHIFT_LEAD_PAYROLL_REVOKE, permissions);
  }

  // Hotel profit is not implied by reports.read. Supervisor keeps the operational dashboard.
  // Administrator has reports FULL, so this grants reports.financial.read along with every other module.
  if (permissions["reports.read"] && roleName !== "Supervisor") {
    permissions["reports.financial.read"] = true;
  }

  return permissions;
}

export const ADMINISTRATOR_PERMISSIONS = buildRolePermissions("Administrator");
