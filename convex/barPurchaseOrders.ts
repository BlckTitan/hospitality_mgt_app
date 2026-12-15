import { MutationCtx, QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import {
  hasGranularPermission,
  requirePermission,
  scopeAuthContextToProperty,
  tryRequirePermission,
} from "./lib/rbac";
import { currentUsersStaff } from "./lib/staffAccess";
import { recordAudit } from "./lib/audit";
import {
  applyStorePurchaseCost,
  applyStoreQtyChange,
  ensureStoreInventoryForReceive,
  findStoreInventory,
  lineTotalCost,
  maybeOpenReorderAlert,
  maybeResolveReorderAlert,
  propertyDateKey,
  purchaseUnitCost,
  resolveBeverageUnitCost,
} from "./lib/barStock";
import { recordNotification } from "./lib/notifications";
import { mutation, query } from "./lib/functions";

type DbCtx = QueryCtx | MutationCtx;

const MAX_LINES = 100;
const MAX_ALERTS = 200;
const MAX_ORDERS = 100;
const MAX_BEVERAGES = 400;

const statusValidator = v.union(
  v.literal("draft"),
  v.literal("sent"),
  v.literal("received"),
  v.literal("cancelled"),
);

const lineInput = v.object({
  beverageId: v.id("beverages"),
  quantity: v.number(),
  unitPrice: v.number(),
  reorderAlertId: v.optional(v.id("reorderAlerts")),
});

const mutationResult = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.optional(v.id("barPurchaseOrders")),
});

const suggestionValidator = v.object({
  beverageId: v.id("beverages"),
  reorderAlertId: v.id("reorderAlerts"),
  name: v.string(),
  unitOfMeasure: v.string(),
  qtyInStore: v.number(),
  reorderLevel: v.number(),
  suggestedQty: v.number(),
  unitPrice: v.number(),
});

const orderableValidator = v.object({
  beverageId: v.id("beverages"),
  name: v.string(),
  unitOfMeasure: v.string(),
  qtyInStore: v.number(),
  reorderLevel: v.number(),
  unitPrice: v.number(),
});

const summaryValidator = v.object({
  _id: v.id("barPurchaseOrders"),
  orderNumber: v.string(),
  orderDate: v.number(),
  expectedDeliveryDate: v.optional(v.number()),
  status: statusValidator,
  totalAmount: v.number(),
  lineCount: v.number(),
  supplierName: v.string(),
  notes: v.optional(v.string()),
});

const detailLineValidator = v.object({
  _id: v.id("barPurchaseOrderLines"),
  beverageId: v.id("beverages"),
  beverageName: v.string(),
  unitOfMeasure: v.string(),
  reorderAlertId: v.optional(v.id("reorderAlerts")),
  suggestedQty: v.number(),
  quantity: v.number(),
  unitPrice: v.number(),
  totalPrice: v.number(),
  qtyInStore: v.number(),
  reorderLevel: v.number(),
});

const detailValidator = v.object({
  _id: v.id("barPurchaseOrders"),
  orderNumber: v.string(),
  supplierId: v.id("suppliers"),
  supplierName: v.string(),
  orderDate: v.number(),
  expectedDeliveryDate: v.optional(v.number()),
  status: statusValidator,
  notes: v.optional(v.string()),
  subtotal: v.number(),
  totalAmount: v.number(),
  lines: v.array(detailLineValidator),
});

type LineArg = {
  beverageId: Id<"beverages">;
  quantity: number;
  unitPrice: number;
  reorderAlertId?: Id<"reorderAlerts">;
};

type PreparedLine = {
  beverage: Doc<"beverages">;
  alert: Doc<"reorderAlerts"> | null;
  suggestedQty: number;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
};

/** Bottles needed to reach the reorder level. At the level already, suggest one full level. */
export function suggestedReorderQty(qtyInStore: number, reorderLevel: number): number {
  const gap = reorderLevel - qtyInStore;
  if (gap > 0) return Math.round(gap * 1000) / 1000;
  return reorderLevel > 0 ? reorderLevel : 1;
}

function sameQty(left: number, right: number) {
  return Math.abs(left - right) < 0.0005;
}

function cleanNotes(notes: string | null): { notes?: string; error?: string } {
  const trimmed = (notes ?? "").trim();
  if (trimmed.length > 500) return { error: "Notes must be 500 characters or less" };
  return trimmed ? { notes: trimmed } : {};
}

async function alertHeldByActiveOrder(
  ctx: DbCtx,
  alert: Doc<"reorderAlerts">,
  exceptOrderId?: Id<"barPurchaseOrders">,
) {
  if (!alert.barPurchaseOrderId) return null;
  if (exceptOrderId && alert.barPurchaseOrderId === exceptOrderId) return null;
  const order = await ctx.db.get(alert.barPurchaseOrderId);
  if (!order || (order.status !== "draft" && order.status !== "sent")) return null;
  return order;
}

async function findActionableAlert(
  ctx: DbCtx,
  propertyId: Id<"properties">,
  beverageId: Id<"beverages">,
) {
  for (const status of ["open", "acknowledged"] as const) {
    const alert = await ctx.db
      .query("reorderAlerts")
      .withIndex("by_beverageId_status", (q) =>
        q.eq("beverageId", beverageId).eq("status", status),
      )
      .first();
    if (alert && alert.propertyId === propertyId) return alert;
  }
  return null;
}

async function waitingAlerts(
  ctx: DbCtx,
  propertyId: Id<"properties">,
  exceptOrderId?: Id<"barPurchaseOrders">,
) {
  const byBeverage = new Map<Id<"beverages">, Doc<"reorderAlerts">>();
  for (const status of ["open", "acknowledged"] as const) {
    const alerts = await ctx.db
      .query("reorderAlerts")
      .withIndex("by_propertyId_status", (q) =>
        q.eq("propertyId", propertyId).eq("status", status),
      )
      .take(MAX_ALERTS);
    for (const alert of alerts) {
      if (byBeverage.has(alert.beverageId)) continue;
      if (await alertHeldByActiveOrder(ctx, alert, exceptOrderId)) continue;
      const beverage = await ctx.db.get(alert.beverageId);
      if (!beverage || beverage.propertyId !== propertyId || !beverage.isActive) continue;
      byBeverage.set(alert.beverageId, alert);
    }
  }
  return [...byBeverage.values()];
}

async function releaseAlert(ctx: MutationCtx, alert: Doc<"reorderAlerts">) {
  if (alert.status === "resolved") return;
  await ctx.db.replace(alert._id, {
    propertyId: alert.propertyId,
    beverageId: alert.beverageId,
    qtyAtAlert: alert.qtyAtAlert,
    reorderLevel: alert.reorderLevel,
    alertedAt: alert.alertedAt,
    status: "open",
  });
}

async function releaseOrderAlerts(ctx: MutationCtx, orderId: Id<"barPurchaseOrders">) {
  const lines = await ctx.db
    .query("barPurchaseOrderLines")
    .withIndex("by_purchaseOrderId", (q) => q.eq("purchaseOrderId", orderId))
    .take(MAX_LINES);
  for (const line of lines) {
    if (!line.reorderAlertId) continue;
    const alert = await ctx.db.get(line.reorderAlertId);
    if (!alert || alert.barPurchaseOrderId !== orderId) continue;
    await releaseAlert(ctx, alert);
  }
}

async function prepareLines(
  ctx: MutationCtx,
  propertyId: Id<"properties">,
  lines: LineArg[],
  canAdjust: boolean,
  exceptOrderId?: Id<"barPurchaseOrders">,
): Promise<{ ok: true; lines: PreparedLine[] } | { ok: false; message: string }> {
  if (lines.length === 0) return { ok: false, message: "Add at least one supply" };
  if (lines.length > MAX_LINES) return { ok: false, message: `A purchase order can have at most ${MAX_LINES} lines` };

  const seen = new Set<string>();
  const prepared: PreparedLine[] = [];
  for (const line of lines) {
    if (seen.has(line.beverageId)) {
      return { ok: false, message: "Each beverage can appear only once" };
    }
    seen.add(line.beverageId);
    if (!Number.isFinite(line.quantity) || line.quantity <= 0 || line.quantity > 100000) {
      return { ok: false, message: "Each order count must be greater than 0" };
    }
    if (!purchaseUnitCost(line.unitPrice)) {
      return { ok: false, message: "Each unit price must be 0 or more" };
    }
    const beverage = await ctx.db.get(line.beverageId);
    if (!beverage || beverage.propertyId !== propertyId || !beverage.isActive) {
      return { ok: false, message: "Beverage does not exist or is inactive" };
    }

    let alert: Doc<"reorderAlerts"> | null = null;
    if (line.reorderAlertId) {
      const requested = await ctx.db.get(line.reorderAlertId);
      if (!requested || requested.propertyId !== propertyId) {
        return { ok: false, message: "Reorder alert not found" };
      }
      if (requested.beverageId !== line.beverageId) {
        return { ok: false, message: `${beverage.name} does not match that reorder alert` };
      }
      if (requested.status !== "resolved") alert = requested;
    }
    if (!alert) alert = await findActionableAlert(ctx, propertyId, line.beverageId);

    if (alert) {
      const held = await alertHeldByActiveOrder(ctx, alert, exceptOrderId);
      if (held) {
        return {
          ok: false,
          message: `${beverage.name} is already on purchase order ${held.orderNumber}`,
        };
      }
    }

    const inventory = await findStoreInventory(ctx, propertyId, beverage._id);
    const qtyInStore = inventory?.qtyInStore ?? 0;
    const suggestedQty = alert ? suggestedReorderQty(qtyInStore, alert.reorderLevel) : 0;
    if (alert && !canAdjust && !sameQty(line.quantity, suggestedQty)) {
      return {
        ok: false,
        message: `${beverage.name}: the reorder alert suggests ${suggestedQty}. A manager can change that count.`,
      };
    }

    prepared.push({
      beverage,
      alert,
      suggestedQty,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      totalPrice: lineTotalCost(line.quantity, line.unitPrice),
    });
  }

  if (!canAdjust) {
    const waiting = await waitingAlerts(ctx, propertyId, exceptOrderId);
    for (const alert of waiting) {
      if (prepared.some((line) => line.beverage._id === alert.beverageId)) continue;
      const beverage = await ctx.db.get(alert.beverageId);
      const name = beverage?.name ?? "A beverage";
      return {
        ok: false,
        message: `${name} is on a reorder alert and stays on the order. A manager can remove it.`,
      };
    }
  }

  return { ok: true, lines: prepared };
}

async function writeLines(
  ctx: MutationCtx,
  orderId: Id<"barPurchaseOrders">,
  propertyId: Id<"properties">,
  lines: PreparedLine[],
  now: number,
) {
  for (const line of lines) {
    await ctx.db.insert("barPurchaseOrderLines", {
      propertyId,
      purchaseOrderId: orderId,
      beverageId: line.beverage._id,
      ...(line.alert ? { reorderAlertId: line.alert._id } : {}),
      suggestedQty: line.suggestedQty,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      totalPrice: line.totalPrice,
      createdAt: now,
      updatedAt: now,
    });
    if (line.alert) {
      await ctx.db.patch(line.alert._id, {
        barPurchaseOrderId: orderId,
        status: "acknowledged",
      });
    }
  }
}

function orderTotal(lines: PreparedLine[]) {
  return Math.round(lines.reduce((sum, line) => sum + line.totalPrice, 0) * 100) / 100;
}

async function requireCreateOrUpdate(ctx: MutationCtx, propertyId: Id<"properties">) {
  const updater = await tryRequirePermission(ctx, "inventory.update", propertyId);
  if (updater) return updater;
  return await requirePermission(ctx, "inventory.create", propertyId);
}

export const listBarPurchaseOrders = query({
  access: { permission: "inventory.read", propertyArg: "propertyId" },
  args: { propertyId: v.id("properties") },
  returns: v.object({
    success: v.boolean(),
    data: v.array(summaryValidator),
    message: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const orders = await ctx.db
      .query("barPurchaseOrders")
      .withIndex("by_propertyId_and_orderDate", (q) => q.eq("propertyId", args.propertyId))
      .order("desc")
      .take(MAX_ORDERS);
    const data = [];
    for (const order of orders) {
      const supplier = await ctx.db.get(order.supplierId);
      const lines = await ctx.db
        .query("barPurchaseOrderLines")
        .withIndex("by_purchaseOrderId", (q) => q.eq("purchaseOrderId", order._id))
        .take(MAX_LINES);
      data.push({
        _id: order._id,
        orderNumber: order.orderNumber,
        orderDate: order.orderDate,
        ...(order.expectedDeliveryDate !== undefined
          ? { expectedDeliveryDate: order.expectedDeliveryDate }
          : {}),
        status: order.status,
        totalAmount: order.totalAmount,
        lineCount: lines.length,
        supplierName: supplier?.name ?? "Unknown supplier",
        ...(order.notes ? { notes: order.notes } : {}),
      });
    }
    return { success: true, data };
  },
});

export const getBarPurchaseOrder = query({
  access: { permission: "inventory.read" },
  args: { purchaseOrderId: v.id("barPurchaseOrders") },
  returns: v.object({
    success: v.boolean(),
    data: v.union(detailValidator, v.null()),
    message: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.purchaseOrderId);
    if (!order) return { success: false, data: null, message: "Purchase order not found" };
    await requirePermission(ctx, "inventory.read", order.propertyId);
    const supplier = await ctx.db.get(order.supplierId);
    const lines = await ctx.db
      .query("barPurchaseOrderLines")
      .withIndex("by_purchaseOrderId", (q) => q.eq("purchaseOrderId", order._id))
      .take(MAX_LINES);
    const detailed = [];
    for (const line of lines) {
      const beverage = await ctx.db.get(line.beverageId);
      const inventory = await findStoreInventory(ctx, order.propertyId, line.beverageId);
      detailed.push({
        _id: line._id,
        beverageId: line.beverageId,
        beverageName: beverage?.name ?? "Unknown beverage",
        unitOfMeasure: beverage?.unitOfMeasure ?? "units",
        ...(line.reorderAlertId ? { reorderAlertId: line.reorderAlertId } : {}),
        suggestedQty: line.suggestedQty,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        totalPrice: line.totalPrice,
        qtyInStore: inventory?.qtyInStore ?? 0,
        reorderLevel: beverage?.reorderLevel ?? 0,
      });
    }
    return {
      success: true,
      data: {
        _id: order._id,
        orderNumber: order.orderNumber,
        supplierId: order.supplierId,
        supplierName: supplier?.name ?? "Unknown supplier",
        orderDate: order.orderDate,
        ...(order.expectedDeliveryDate !== undefined
          ? { expectedDeliveryDate: order.expectedDeliveryDate }
          : {}),
        status: order.status,
        ...(order.notes ? { notes: order.notes } : {}),
        subtotal: order.subtotal,
        totalAmount: order.totalAmount,
        lines: detailed,
      },
    };
  },
});

export const suggestSupplyLines = query({
  access: { permission: "inventory.read", propertyArg: "propertyId" },
  args: { propertyId: v.id("properties") },
  returns: v.object({
    success: v.boolean(),
    data: v.array(suggestionValidator),
  }),
  handler: async (ctx, args) => {
    const alerts = await waitingAlerts(ctx, args.propertyId);
    const data = [];
    for (const alert of alerts) {
      const beverage = await ctx.db.get(alert.beverageId);
      if (!beverage) continue;
      const inventory = await findStoreInventory(ctx, args.propertyId, beverage._id);
      const qtyInStore = inventory?.qtyInStore ?? alert.qtyAtAlert;
      data.push({
        beverageId: beverage._id,
        reorderAlertId: alert._id,
        name: beverage.name,
        unitOfMeasure: beverage.unitOfMeasure,
        qtyInStore,
        reorderLevel: alert.reorderLevel,
        suggestedQty: suggestedReorderQty(qtyInStore, alert.reorderLevel),
        unitPrice: await resolveBeverageUnitCost(ctx, beverage),
      });
    }
    data.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
    return { success: true, data };
  },
});

export const listOrderableBeverages = query({
  access: { permission: "inventory.read", propertyArg: "propertyId" },
  args: { propertyId: v.id("properties") },
  returns: v.object({
    success: v.boolean(),
    data: v.array(orderableValidator),
  }),
  handler: async (ctx, args) => {
    const beverages = await ctx.db
      .query("beverages")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
      .take(MAX_BEVERAGES);
    const data = [];
    for (const beverage of beverages) {
      if (!beverage.isActive) continue;
      const inventory = await findStoreInventory(ctx, args.propertyId, beverage._id);
      data.push({
        beverageId: beverage._id,
        name: beverage.name,
        unitOfMeasure: beverage.unitOfMeasure,
        qtyInStore: inventory?.qtyInStore ?? 0,
        reorderLevel: beverage.reorderLevel,
        unitPrice: await resolveBeverageUnitCost(ctx, beverage),
      });
    }
    data.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
    return { success: true, data };
  },
});

export const createBarPurchaseOrder = mutation({
  access: { permission: "inventory.create", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    supplierId: v.id("suppliers"),
    expectedDeliveryDate: v.union(v.number(), v.null()),
    notes: v.union(v.string(), v.null()),
    lines: v.array(lineInput),
  },
  returns: mutationResult,
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const canAdjust = hasGranularPermission(
      scopeAuthContextToProperty(auth, args.propertyId),
      "inventory.update",
    );
    const supplier = await ctx.db.get(args.supplierId);
    if (!supplier || supplier.propertyId !== args.propertyId || !supplier.isActive) {
      return { success: false, message: "Choose an active supplier for this property" };
    }
    const staff = await currentUsersStaff(ctx, auth.user._id);
    if (!staff) {
      return { success: false, message: "Link your login to a staff record before raising a purchase order" };
    }
    if (args.expectedDeliveryDate !== null && !Number.isFinite(args.expectedDeliveryDate)) {
      return { success: false, message: "Expected delivery date is not valid" };
    }
    const notes = cleanNotes(args.notes ?? "");
    if (notes.error) return { success: false, message: notes.error };

    const prepared = await prepareLines(ctx, args.propertyId, args.lines, canAdjust);
    if (prepared.ok === false) return { success: false, message: prepared.message };

    const now = Date.now();
    let orderNumber = `BPO-${now}`;
    const clash = await ctx.db
      .query("barPurchaseOrders")
      .withIndex("by_propertyId_and_orderNumber", (q) =>
        q.eq("propertyId", args.propertyId).eq("orderNumber", orderNumber),
      )
      .first();
    if (clash) orderNumber = `BPO-${now}-2`;
    const total = orderTotal(prepared.lines);
    const purchaseOrderId = await ctx.db.insert("barPurchaseOrders", {
      propertyId: args.propertyId,
      supplierId: args.supplierId,
      orderNumber,
      orderDate: now,
      ...(args.expectedDeliveryDate !== null ? { expectedDeliveryDate: args.expectedDeliveryDate } : {}),
      status: "draft",
      ...(notes.notes ? { notes: notes.notes } : {}),
      subtotal: total,
      taxAmount: 0,
      totalAmount: total,
      createdBy: staff._id,
      createdAt: now,
      updatedAt: now,
    });
    await writeLines(ctx, purchaseOrderId, args.propertyId, prepared.lines, now);
    await recordNotification(ctx, {
      propertyId: args.propertyId,
      kind: "purchase_order_raised",
      title: "Purchase order raised",
      body: `Bar purchase order ${orderNumber} was raised.`,
      href: "/admin/bar-management/purchase-orders",
    });
    return { success: true, message: `Purchase order ${orderNumber} raised`, id: purchaseOrderId };
  },
});

export const updateBarPurchaseOrder = mutation({
  access: { permission: "inventory.update" },
  args: {
    purchaseOrderId: v.id("barPurchaseOrders"),
    supplierId: v.id("suppliers"),
    expectedDeliveryDate: v.union(v.number(), v.null()),
    notes: v.union(v.string(), v.null()),
    lines: v.array(lineInput),
  },
  returns: mutationResult,
  handler: async (ctx, args) => {
    const existing = await ctx.db.get(args.purchaseOrderId);
    if (!existing) return { success: false, message: "Purchase order not found" };
    await requirePermission(ctx, "inventory.update", existing.propertyId);
    if (existing.status !== "draft" && existing.status !== "sent") {
      return { success: false, message: "Only a draft or sent order can be changed" };
    }
    const supplier = await ctx.db.get(args.supplierId);
    if (!supplier || supplier.propertyId !== existing.propertyId || !supplier.isActive) {
      return { success: false, message: "Choose an active supplier for this property" };
    }
    if (args.expectedDeliveryDate !== null && !Number.isFinite(args.expectedDeliveryDate)) {
      return { success: false, message: "Expected delivery date is not valid" };
    }
    const notes = cleanNotes(args.notes ?? "");
    if (notes.error) return { success: false, message: notes.error };

    const prepared = await prepareLines(ctx, existing.propertyId, args.lines, true, existing._id);
    if (prepared.ok === false) return { success: false, message: prepared.message };

    const now = Date.now();
    await releaseOrderAlerts(ctx, existing._id);
    const previous = await ctx.db
      .query("barPurchaseOrderLines")
      .withIndex("by_purchaseOrderId", (q) => q.eq("purchaseOrderId", existing._id))
      .take(MAX_LINES);
    for (const line of previous) await ctx.db.delete(line._id);

    const total = orderTotal(prepared.lines);
    await ctx.db.replace(existing._id, {
      propertyId: existing.propertyId,
      supplierId: args.supplierId,
      orderNumber: existing.orderNumber,
      orderDate: existing.orderDate,
      ...(args.expectedDeliveryDate !== null ? { expectedDeliveryDate: args.expectedDeliveryDate } : {}),
      status: existing.status,
      ...(notes.notes ? { notes: notes.notes } : {}),
      subtotal: total,
      taxAmount: 0,
      totalAmount: total,
      createdBy: existing.createdBy,
      createdAt: existing.createdAt,
      updatedAt: now,
      ...(existing.receivedAt !== undefined ? { receivedAt: existing.receivedAt } : {}),
    });
    await writeLines(ctx, existing._id, existing.propertyId, prepared.lines, now);
    return { success: true, message: `Purchase order ${existing.orderNumber} updated`, id: existing._id };
  },
});

export const setBarPurchaseOrderStatus = mutation({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {
    purchaseOrderId: v.id("barPurchaseOrders"),
    status: v.union(v.literal("sent"), v.literal("cancelled")),
  },
  returns: mutationResult,
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.purchaseOrderId);
    if (!order) return { success: false, message: "Purchase order not found" };
    await requireCreateOrUpdate(ctx, order.propertyId);
    if (order.status !== "draft" && order.status !== "sent") {
      return { success: false, message: "This purchase order can no longer be changed" };
    }
    if (args.status === "sent" && order.status !== "draft") {
      return { success: false, message: "Only a draft can be marked sent" };
    }
    if (args.status === "cancelled") await releaseOrderAlerts(ctx, order._id);
    await ctx.db.patch(order._id, { status: args.status, updatedAt: Date.now() });
    return {
      success: true,
      message: args.status === "sent"
        ? `Purchase order ${order.orderNumber} marked sent`
        : `Purchase order ${order.orderNumber} cancelled`,
      id: order._id,
    };
  },
});

export const receiveBarPurchaseOrder = mutation({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: { purchaseOrderId: v.id("barPurchaseOrders") },
  returns: mutationResult,
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.purchaseOrderId);
    if (!order) return { success: false, message: "Purchase order not found" };
    await requireCreateOrUpdate(ctx, order.propertyId);
    if (order.status !== "draft" && order.status !== "sent") {
      return { success: false, message: "Only a draft or sent order can be received" };
    }
    const lines = await ctx.db
      .query("barPurchaseOrderLines")
      .withIndex("by_purchaseOrderId", (q) => q.eq("purchaseOrderId", order._id))
      .take(MAX_LINES);
    if (lines.length === 0) return { success: false, message: "This purchase order has no lines" };

    const ready: Array<{ line: Doc<"barPurchaseOrderLines">; beverage: Doc<"beverages"> }> = [];
    for (const line of lines) {
      const beverage = await ctx.db.get(line.beverageId);
      if (!beverage || beverage.propertyId !== order.propertyId) {
        return { success: false, message: "A line beverage is no longer on this property" };
      }
      if (!purchaseUnitCost(line.unitPrice)) {
        return { success: false, message: `${beverage.name} needs a unit price of 0 or more` };
      }
      ready.push({ line, beverage });
    }

    const now = Date.now();
    const txnDateKey = await propertyDateKey(ctx, order.propertyId, now);
    for (const { line, beverage } of ready) {
      const inventory = await ensureStoreInventoryForReceive(ctx, {
        propertyId: order.propertyId,
        beverageId: beverage._id,
        reorderThreshold: beverage.reorderLevel || 10,
      });
      const purchased = await applyStorePurchaseCost(
        ctx,
        inventory,
        beverage,
        line.quantity,
        line.unitPrice,
        line.totalPrice,
      );
      await ctx.db.insert("storeTransactions", {
        propertyId: order.propertyId,
        beverageId: beverage._id,
        txnType: "receive",
        qty: line.quantity,
        unitCost: purchased.unitCost,
        totalCost: purchased.totalCost,
        txnDate: now,
        txnDateKey,
        notes: `Received on purchase order ${order.orderNumber}`,
        barPurchaseOrderLineId: line._id,
      });
      const newQty = await applyStoreQtyChange(ctx, inventory, line.quantity);
      if (newQty > inventory.reorderThreshold) {
        await maybeResolveReorderAlert(ctx, {
          propertyId: order.propertyId,
          beverageId: beverage._id,
          qtyInStore: newQty,
          reorderThreshold: inventory.reorderThreshold,
        });
      } else {
        if (line.reorderAlertId) {
          const alert = await ctx.db.get(line.reorderAlertId);
          if (alert && alert.propertyId === order.propertyId && alert.barPurchaseOrderId === order._id) {
            await releaseAlert(ctx, alert);
          }
        }
        await maybeOpenReorderAlert(ctx, {
          propertyId: order.propertyId,
          beverageId: beverage._id,
          qtyInStore: newQty,
          reorderThreshold: inventory.reorderThreshold,
        });
      }
    }

    await ctx.db.patch(order._id, {
      status: "received",
      receivedAt: now,
      updatedAt: now,
    });
    await recordAudit(ctx, {
      propertyId: order.propertyId,
      category: "inventory",
      action: "inventory.bar_goods_received",
      summary: `Received purchase order ${order.orderNumber} into the bar store`,
      entityType: "barPurchaseOrders",
      entityId: order._id,
    });
    return {
      success: true,
      message: `Purchase order ${order.orderNumber} received into the bar store`,
      id: order._id,
    };
  },
});
