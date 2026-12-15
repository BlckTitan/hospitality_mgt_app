
import { v } from "convex/values";
import { Id } from "./_generated/dataModel";
import { getAuthContext } from "./lib/rbac";
import { managedPropertyIds, notificationKind, NotificationKind } from "./lib/notifications";
import { mutation, query } from "./lib/functions";

const inboxItem = v.object({
  id: v.id("notifications"),
  kind: notificationKind,
  title: v.string(),
  body: v.string(),
  href: v.string(),
  createdAt: v.number(),
  propertyName: v.string(),
  isNew: v.boolean(),
});

type InboxItem = {
  id: Id<"notifications">;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string;
  createdAt: number;
  propertyName: string;
  isNew: boolean;
};

const RECENT_LIMIT = 20;

export const listForCurrentUser = query({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {},
  returns: v.object({
    visible: v.boolean(),
    unread: v.boolean(),
    items: v.array(inboxItem),
  }),
  handler: async (ctx) => {
    const auth = await getAuthContext(ctx);
    if (!auth) {
      return { visible: false, unread: false, items: [] };
    }
    const propertyIds = managedPropertyIds(auth);
    if (propertyIds.length === 0) {
      return { visible: false, unread: false, items: [] };
    }

    const items: InboxItem[] = [];
    let unread = false;

    for (const propertyId of propertyIds) {
      const property = await ctx.db.get(propertyId);
      const propertyName = property?.name ?? "Property";
      const rows = await ctx.db
        .query("notifications")
        .withIndex("by_propertyId_and_createdAt", (q) => q.eq("propertyId", propertyId))
        .order("desc")
        .take(RECENT_LIMIT);
      const cursor = await ctx.db
        .query("notificationCursors")
        .withIndex("by_userId_and_propertyId", (q) =>
          q.eq("userId", auth.user._id).eq("propertyId", propertyId),
        )
        .first();
      const seenAt = cursor?.seenAt ?? 0;
      if (rows[0] && rows[0].createdAt > seenAt) unread = true;
      for (const row of rows) {
        items.push({
          id: row._id,
          kind: row.kind,
          title: row.title,
          body: row.body,
          href: row.href,
          createdAt: row.createdAt,
          propertyName,
          isNew: row.createdAt > seenAt,
        });
      }
    }

    items.sort((a, b) => b.createdAt - a.createdAt);
    return { visible: true, unread, items: items.slice(0, RECENT_LIMIT) };
  },
});

export const markSeen = mutation({
  access: { public: true, reason: "Handler returns its own result when access is missing." },
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const auth = await getAuthContext(ctx);
    if (!auth) return null;
    const now = Date.now();
    for (const propertyId of managedPropertyIds(auth)) {
      const cursor = await ctx.db
        .query("notificationCursors")
        .withIndex("by_userId_and_propertyId", (q) =>
          q.eq("userId", auth.user._id).eq("propertyId", propertyId),
        )
        .first();
      if (cursor) {
        await ctx.db.patch(cursor._id, { seenAt: now });
      } else {
        await ctx.db.insert("notificationCursors", {
          userId: auth.user._id,
          propertyId,
          seenAt: now,
        });
      }
    }
    return null;
  },
});
