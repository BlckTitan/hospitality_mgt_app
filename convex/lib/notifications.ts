import { MutationCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";
import { v } from "convex/values";
import { AuthContext } from "./rbac";

export const notificationKind = v.union(
  v.literal("staff_onboarded"),
  v.literal("purchase_order_raised"),
  v.literal("maintenance_order_raised"),
  v.literal("stock_request"),
  v.literal("low_stock"),
  v.literal("store_count_posted"),
  v.literal("housekeeping_task"),
  v.literal("payment_due"),
);

export type NotificationKind =
  | "staff_onboarded"
  | "purchase_order_raised"
  | "maintenance_order_raised"
  | "stock_request"
  | "low_stock"
  | "store_count_posted"
  | "housekeeping_task"
  | "payment_due";

const MANAGEMENT_ROLE_NAMES = new Set([
  "Administrator",
  "Director",
  "General Manager",
  "Operations Manager",
  "Finance Manager",
  "HR Manager",
  "Manager",
  "Assistant Manager",
]);

const LEGACY_ADMIN_ROLE_NAMES = new Set([
  "admin",
  "administrator",
  "admin role",
  "system admin",
]);

export function isManagementRole(name: string): boolean {
  return MANAGEMENT_ROLE_NAMES.has(name) || LEGACY_ADMIN_ROLE_NAMES.has(name.trim().toLowerCase());
}

export function managedPropertyIds(auth: AuthContext): Id<"properties">[] {
  return auth.propertyIds.filter((propertyId) =>
    (auth.rolesByProperty[propertyId] ?? []).some(isManagementRole),
  );
}

export async function recordNotification(
  ctx: MutationCtx,
  args: {
    propertyId: Id<"properties">;
    kind: NotificationKind;
    title: string;
    body: string;
    href: string;
  },
) {
  await ctx.db.insert("notifications", {
    propertyId: args.propertyId,
    kind: args.kind,
    title: args.title,
    body: args.body,
    href: args.href,
    createdAt: Date.now(),
  });
}

export function formatVariance(quantity: number): string {
  const rounded = Math.round(quantity * 100) / 100;
  if (rounded > 0) return `+${rounded}`;
  return String(rounded);
}

export async function notifyPaymentOverdue(ctx: MutationCtx, period: Doc<"billPeriods">) {
  const account = await ctx.db.get(period.accountId);
  const name = account?.name ?? "A bill";
  await recordNotification(ctx, {
    propertyId: period.propertyId,
    kind: "payment_due",
    title: "Payment overdue",
    body: `${name} is past its due date.`,
    href: "/admin/billing/bills",
  });
}
