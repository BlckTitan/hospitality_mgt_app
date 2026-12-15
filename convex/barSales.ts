
import { v } from "convex/values";
import { explainNoBarOperator, listBarSellers, NOT_ON_ROTATION, NOBODY_ON_ROTATION } from "./lib/barSalesPerson";
import { propertyDateKey } from "./lib/barStock";
import { isAdministratorAtProperty, requirePermission } from "./lib/rbac";
import { isFloorServiceOnly, rolesForProperty } from "./lib/staffScope";
import { query } from "./lib/functions";

const ADMIN_ONLY = "Only an administrator can record a sale for the waiter on rotation.";

export const listOnShiftSellers = query({
  access: { permission: "fnb.read", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    barId: v.optional(v.id("bars")),
    logDate: v.optional(v.string()),
    includeEnded: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const today = await propertyDateKey(ctx, args.propertyId);
    const logDate = args.logDate || today;
    const roles = rolesForProperty(auth, args.propertyId);
    const floor = isFloorServiceOnly(roles);
    const admin = isAdministratorAtProperty(auth, args.propertyId);

    const bars = args.barId
      ? [await ctx.db.get(args.barId)].filter(
          (bar) => Boolean(bar && bar.propertyId === args.propertyId && bar.isActive),
        )
      : (
          await ctx.db
            .query("bars")
            .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
            .collect()
        ).filter((bar) => bar.isActive);

    const sellers = [];
    for (const bar of bars) {
      if (!bar) continue;
      const people = await listBarSellers(ctx, {
        auth,
        propertyId: args.propertyId,
        barId: bar._id,
        logDate,
        today,
        includeEnded: args.includeEnded,
      });
      for (const person of people) {
        sellers.push({ ...person, barName: bar.name });
      }
    }
    sellers.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

    if (!admin) {
      const mine = sellers.filter((seller) => seller.userId === auth.user._id);
      if (mine.length > 0) {
        return {
          success: true as const,
          mode: "self" as const,
          mustChoose: mine.length > 1,
          message: null,
          sellers: mine,
        };
      }
      if (sellers.length === 0 || floor) {
        return {
          success: true as const,
          mode: "self" as const,
          mustChoose: false,
          message: sellers.length === 0
            ? await explainNoBarOperator(ctx, auth, args.propertyId, args.barId)
            : NOT_ON_ROTATION,
          sellers: [],
        };
      }
      return {
        success: true as const,
        mode: "blocked" as const,
        mustChoose: false,
        message: ADMIN_ONLY,
        sellers: [],
      };
    }
    return {
      success: true as const,
      mode: "admin" as const,
      mustChoose: sellers.length > 1,
      message: sellers.length === 0 ? NOBODY_ON_ROTATION : null,
      sellers,
    };
  },
});
