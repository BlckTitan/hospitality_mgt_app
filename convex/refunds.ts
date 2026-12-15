
import { v } from "convex/values";
import { tryRequirePermission } from "./lib/rbac";
import { recordAudit } from "./lib/audit";
import { mutation } from "./lib/functions";

const paymentMethod = v.union(
  v.literal("cash"),
  v.literal("card"),
  v.literal("bank_transfer"),
  v.literal("other"),
);

const refundResult = v.object({
  success: v.boolean(),
  message: v.string(),
  id: v.optional(v.id("payments")),
});

/** Records money returned to a guest or customer and writes the audit row with it. */
export const recordRefund = mutation({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {
    propertyId: v.id("properties"),
    amount: v.number(),
    paymentMethod,
    reason: v.string(),
    referenceLabel: v.string(),
  },
  returns: refundResult,
  handler: async (ctx, args) => {
    const auth =
      (await tryRequirePermission(ctx, "finance.refund", args.propertyId))
      ?? (await tryRequirePermission(ctx, "financial.refund", args.propertyId));
    if (!auth) {
      throw new Error("Unauthorized");
    }

    const amount = Math.round(args.amount * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000) {
      return { success: false, message: "Enter a refund amount greater than 0" };
    }
    const reason = args.reason.trim();
    if (!reason) return { success: false, message: "Enter why this refund was issued" };
    if (reason.length > 240) {
      return { success: false, message: "Reason must be 240 characters or fewer" };
    }
    const referenceLabel = args.referenceLabel.trim();
    if (!referenceLabel) {
      return { success: false, message: "Enter the booking, check, or receipt this refund applies to" };
    }
    if (referenceLabel.length > 80) {
      return { success: false, message: "Reference must be 80 characters or fewer" };
    }

    const now = Date.now();
    const paymentId = await ctx.db.insert("payments", {
      propertyId: args.propertyId,
      paymentType: "refund",
      referenceType: "Refund",
      referenceId: referenceLabel,
      amount,
      paymentMethod: args.paymentMethod,
      status: "completed",
      paidAt: now,
      createdBy: auth.user._id,
      createdAt: now,
    });

    await recordAudit(ctx, {
      propertyId: args.propertyId,
      category: "finance",
      action: "finance.refund",
      summary: `Refunded ${amount} by ${args.paymentMethod.replace(/_/g, " ")} for ${referenceLabel}`,
      entityType: "payments",
      entityId: paymentId,
      actorUserId: auth.user._id,
      actorName: auth.user.name,
      changes: {
        after: {
          amount,
          paymentMethod: args.paymentMethod,
          referenceLabel,
          reason,
        },
      },
    });

    return { success: true, message: "Refund recorded", id: paymentId };
  },
});
