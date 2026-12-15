import { MutationCtx, QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { requirePermission } from "./lib/rbac";
import { canViewTeamRecords, isFloorServiceOnly, rolesForProperty } from "./lib/staffScope";
import { issueStockToUser, resolveBeverageUnitCost } from "./lib/barStock";
import { recordNotification } from "./lib/notifications";
import { recordAudit } from "./lib/audit";
import { mutation, query } from "./lib/functions";

type DbCtx = MutationCtx | QueryCtx;

async function loadRequestWithLines(ctx: DbCtx, requestId: Id<"stockRequests">) {
  const request = await ctx.db.get(requestId);
  if (!request) return null;
  const lines = await ctx.db
    .query("stockRequestLines")
    .withIndex("by_requestId", (q) => q.eq("requestId", requestId))
    .collect();
  const linesWithData = await Promise.all(
    lines.map(async (line) => {
      const beverage = await ctx.db.get(line.beverageId);
      const inventory = await ctx.db
        .query("storeInventories")
        .withIndex("by_propertyId_beverageId", (q) =>
          q.eq("propertyId", request.propertyId).eq("beverageId", line.beverageId),
        )
        .first();
      return {
        ...line,
        beverage,
        qtyInStore: inventory?.qtyInStore ?? 0,
      };
    }),
  );
  const [bar, requester, reviewer] = await Promise.all([
    ctx.db.get(request.barId),
    ctx.db.get(request.requestedByUserId),
    request.reviewedByUserId ? ctx.db.get(request.reviewedByUserId) : null,
  ]);
  return { ...request, bar, requester, reviewer, lines: linesWithData };
}

function statusFromLines(lines: Array<Pick<Doc<"stockRequestLines">, "status">>) {
  const pending = lines.filter((line) => line.status === "pending").length;
  const approved = lines.filter((line) => line.status === "approved").length;
  const rejected = lines.filter((line) => line.status === "rejected").length;
  if (pending > 0) return approved > 0 ? "partial" : "pending";
  if (approved > 0 && rejected === 0) return "approved";
  if (approved === 0 && rejected > 0) return "rejected";
  // Every line is decided, and the request was only partly issued.
  // "partial" stays on the record, but the open queue must ignore it.
  if (approved > 0) return "partial";
  return "pending";
}

async function refreshRequestStatus(
  ctx: MutationCtx,
  requestId: Id<"stockRequests">,
  reviewedByUserId: Id<"users">,
) {
  const lines = await ctx.db
    .query("stockRequestLines")
    .withIndex("by_requestId", (q) => q.eq("requestId", requestId))
    .collect();
  const status = statusFromLines(lines);
  await ctx.db.patch(requestId, {
    status,
    reviewedAt: Date.now(),
    reviewedByUserId,
  });
  return status;
}

export const listStockRequests = query({
  access: { permission: "fnb.read", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    status: v.optional(
      v.union(
        v.literal("pending"),
        v.literal("approved"),
        v.literal("partial"),
        v.literal("rejected"),
        v.literal("cancelled"),
      ),
    ),
    mineOnly: v.optional(v.boolean()),
    openOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const seeAll = canViewTeamRecords(rolesForProperty(auth, args.propertyId));

    let rows;
    if (args.openOnly) {
      const [pending, partial] = await Promise.all([
        ctx.db
          .query("stockRequests")
          .withIndex("by_propertyId_status", (q) =>
            q.eq("propertyId", args.propertyId).eq("status", "pending"),
          )
          .order("desc")
          .take(100),
        ctx.db
          .query("stockRequests")
          .withIndex("by_propertyId_status", (q) =>
            q.eq("propertyId", args.propertyId).eq("status", "partial"),
          )
          .order("desc")
          .take(100),
      ]);
      const seen = new Set<string>();
      rows = [...pending, ...partial]
        .sort((a, b) => b.requestedAt - a.requestedAt)
        .filter((row) => {
          if (seen.has(row._id)) return false;
          seen.add(row._id);
          return true;
        });
    } else if (args.status) {
      rows = await ctx.db
        .query("stockRequests")
        .withIndex("by_propertyId_status", (q) =>
          q.eq("propertyId", args.propertyId).eq("status", args.status!),
        )
        .order("desc")
        .take(100);
    } else {
      rows = await ctx.db
        .query("stockRequests")
        .withIndex("by_propertyId_requestedAt", (q) => q.eq("propertyId", args.propertyId))
        .order("desc")
        .take(100);
    }

    const scoped = seeAll && !args.mineOnly
      ? rows
      : rows.filter((row) => row.requestedByUserId === auth.user._id);

    const loaded = await Promise.all(
      scoped.map(async (request) => {
        const withLines = await loadRequestWithLines(ctx, request._id);
        return withLines!;
      }),
    );
    const data = args.openOnly
      ? loaded.filter((request) => request.lines.some((line) => line.status === "pending"))
      : loaded;
    return { success: true, data };
  },
});

export const getStockRequest = query({
  access: { permission: "fnb.read" },
  args: { requestId: v.id("stockRequests") },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request) {
      return { success: false, data: null, message: "Stock request not found" };
    }
    const auth = await requirePermission(ctx, "fnb.read", request.propertyId);
    const seeAll = canViewTeamRecords(rolesForProperty(auth, request.propertyId));
    if (!seeAll && request.requestedByUserId !== auth.user._id) {
      return { success: false, data: null, message: "Not allowed to view this request" };
    }
    const data = await loadRequestWithLines(ctx, args.requestId);
    return { success: true, data };
  },
});

export const createStockRequest = mutation({
  access: { permission: "fnb.create", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    barId: v.id("bars"),
    note: v.optional(v.string()),
    lines: v.array(
      v.object({
        beverageId: v.id("beverages"),
        qtyRequested: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    if (args.lines.length === 0) {
      return { success: false, message: "Add at least one beverage line" };
    }

    const bar = await ctx.db.get(args.barId);
    if (!bar || bar.propertyId !== args.propertyId || !bar.isActive) {
      return { success: false, message: "Bar does not exist or is inactive" };
    }

    const seen = new Set<string>();
    for (const line of args.lines) {
      if (line.qtyRequested <= 0) {
        return { success: false, message: "Each line quantity must be greater than 0" };
      }
      if (seen.has(line.beverageId)) {
        return { success: false, message: "Duplicate beverage on the same request" };
      }
      seen.add(line.beverageId);
      const beverage = await ctx.db.get(line.beverageId);
      if (!beverage || beverage.propertyId !== args.propertyId || !beverage.isActive) {
        return { success: false, message: "Beverage does not exist or is inactive" };
      }
    }

    const now = Date.now();
    const requestId = await ctx.db.insert("stockRequests", {
      propertyId: args.propertyId,
      barId: args.barId,
      requestedByUserId: auth.user._id,
      status: "pending",
      note: args.note,
      requestedAt: now,
    });

    for (const line of args.lines) {
      await ctx.db.insert("stockRequestLines", {
        propertyId: args.propertyId,
        requestId,
        beverageId: line.beverageId,
        qtyRequested: line.qtyRequested,
        status: "pending",
      });
    }

    const itemCount = args.lines.length;
    await recordNotification(ctx, {
      propertyId: args.propertyId,
      kind: "stock_request",
      title: "Stock request",
      body: `${itemCount} item${itemCount === 1 ? "" : "s"} requested for ${bar.name}.`,
      href: "/admin/bar-management/stock-requests",
    });

    return { success: true, message: "Stock request submitted", id: requestId };
  },
});

export const cancelStockRequest = mutation({
  access: { permission: "fnb.update" },
  args: { requestId: v.id("stockRequests") },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request) {
      return { success: false, message: "Stock request not found" };
    }
    const auth = await requirePermission(ctx, "fnb.update", request.propertyId);
    if (request.requestedByUserId !== auth.user._id) {
      return { success: false, message: "You can only cancel your own requests" };
    }
    if (request.status !== "pending") {
      return { success: false, message: "Only pending requests can be cancelled" };
    }
    await ctx.db.patch(args.requestId, {
      status: "cancelled",
      reviewedAt: Date.now(),
      reviewedByUserId: auth.user._id,
    });
    const lines = await ctx.db
      .query("stockRequestLines")
      .withIndex("by_requestId", (q) => q.eq("requestId", args.requestId))
      .collect();
    for (const line of lines) {
      if (line.status === "pending") {
        await ctx.db.patch(line._id, { status: "rejected" });
      }
    }
    return { success: true, message: "Stock request cancelled" };
  },
});

export const approveStockRequestLine = mutation({
  access: { permission: "inventory.update" },
  args: {
    lineId: v.id("stockRequestLines"),
    qtyApproved: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const line = await ctx.db.get(args.lineId);
    if (!line) {
      return { success: false, message: "Request line not found" };
    }
    const request = await ctx.db.get(line.requestId);
    if (!request) {
      return { success: false, message: "Stock request not found" };
    }
    const auth = await requirePermission(ctx, "inventory.update", request.propertyId);
    if (isFloorServiceOnly(rolesForProperty(auth, request.propertyId))) {
      return { success: false, message: "Only store staff can review stock requests" };
    }
    if (request.status === "cancelled" || request.status === "rejected") {
      return { success: false, message: "This request is closed" };
    }
    if (line.status !== "pending") {
      return { success: false, message: "Line is already processed" };
    }

    const qty = args.qtyApproved ?? line.qtyRequested;
    if (qty <= 0 || qty > line.qtyRequested) {
      return { success: false, message: "Approved qty must be between 1 and requested qty" };
    }

    const beverage = await ctx.db.get(line.beverageId);
    if (!beverage || beverage.propertyId !== request.propertyId) {
      return { success: false, message: "Beverage does not exist" };
    }

    const issued = await issueStockToUser(ctx, {
      propertyId: request.propertyId,
      beverageId: line.beverageId,
      barId: request.barId,
      userId: request.requestedByUserId,
      qty,
      notes: request.note ? `Stock request: ${request.note}` : "Approved stock request",
      stockRequestLineId: line._id,
      unitPrice: beverage.unitPrice,
      unitCost: await resolveBeverageUnitCost(ctx, beverage),
    });
    if (issued.success === false) {
      return { success: false, message: issued.message };
    }

    await ctx.db.patch(line._id, {
      status: "approved",
      qtyApproved: qty,
    });
    await refreshRequestStatus(ctx, request._id, auth.user._id);
    await recordAudit(ctx, {
      propertyId: request.propertyId,
      category: "inventory",
      action: "inventory.store_issued",
      summary: `Issued ${qty} ${beverage.name} from an approved stock request`,
      entityType: "storeTransactions",
      entityId: issued.transactionId,
      actorUserId: auth.user._id,
      changes: {
        after: { qty, beverage: beverage.name, requestId: request._id },
      },
    });
    return { success: true, message: "Line approved and stock issued", transactionId: issued.transactionId };
  },
});

export const rejectStockRequest = mutation({
  access: { permission: "inventory.update" },
  args: {
    requestId: v.id("stockRequests"),
    rejectionReason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const request = await ctx.db.get(args.requestId);
    if (!request) {
      return { success: false, message: "Stock request not found" };
    }
    const auth = await requirePermission(ctx, "inventory.update", request.propertyId);
    if (isFloorServiceOnly(rolesForProperty(auth, request.propertyId))) {
      return { success: false, message: "Only store staff can review stock requests" };
    }
    if (request.status !== "pending" && request.status !== "partial") {
      return { success: false, message: "Only open requests can be rejected" };
    }

    const lines = await ctx.db
      .query("stockRequestLines")
      .withIndex("by_requestId", (q) => q.eq("requestId", args.requestId))
      .collect();
    for (const line of lines) {
      if (line.status === "pending") {
        await ctx.db.patch(line._id, { status: "rejected" });
      }
    }
    if (args.rejectionReason) {
      await ctx.db.patch(args.requestId, { rejectionReason: args.rejectionReason });
    }
    await refreshRequestStatus(ctx, args.requestId, auth.user._id);
    return { success: true, message: "Pending lines rejected" };
  },
});

export const rejectStockRequestLine = mutation({
  access: { permission: "inventory.update" },
  args: {
    lineId: v.id("stockRequestLines"),
  },
  handler: async (ctx, args) => {
    const line = await ctx.db.get(args.lineId);
    if (!line) {
      return { success: false, message: "Request line not found" };
    }
    const request = await ctx.db.get(line.requestId);
    if (!request) {
      return { success: false, message: "Stock request not found" };
    }
    const auth = await requirePermission(ctx, "inventory.update", request.propertyId);
    if (isFloorServiceOnly(rolesForProperty(auth, request.propertyId))) {
      return { success: false, message: "Only store staff can review stock requests" };
    }
    if (line.status !== "pending") {
      return { success: false, message: "Line is already processed" };
    }
    await ctx.db.patch(line._id, { status: "rejected" });
    await refreshRequestStatus(ctx, request._id, auth.user._id);
    return { success: true, message: "Line rejected" };
  },
});
