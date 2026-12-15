import { MutationCtx } from "../_generated/server";
import { Id } from "../_generated/dataModel";

export const AUDIT_CATEGORIES = [
  "user_admin",
  "finance",
  "inventory",
  "reservation",
  "payroll",
  "settings",
] as const;

export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

type AuditChanges = {
  before?: unknown;
  after?: unknown;
};

type AuditEvent = {
  category: AuditCategory;
  action: string;
  summary: string;
  entityType: string;
  entityId: string;
  propertyId?: Id<"properties"> | null;
  actorUserId?: Id<"users"> | null;
  actorName?: string;
  changes?: AuditChanges | null;
};

const REDACT_KEY = /password|secret|token|accountnumber|nationalid|routingcode|taxid|apikey|authorization/i;

function sanitize(value: unknown, depth = 0): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    return value.length > 240 ? `${value.slice(0, 240)}…` : value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (depth >= 4) return null;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitize(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (!key || key.startsWith("_") || key.startsWith("$")) continue;
      if (count >= 40) break;
      count += 1;
      out[key] = REDACT_KEY.test(key) ? "[redacted]" : sanitize(child, depth + 1);
    }
    return out;
  }
  return null;
}

export function fieldChanges(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): AuditChanges | null {
  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) continue;
    previous[key] = before[key] ?? null;
    next[key] = after[key] ?? null;
    if (Object.keys(next).length >= 25) break;
  }
  if (Object.keys(next).length === 0) return null;
  return { before: previous, after: next };
}

/** True permission keys that flipped, capped so a role edit stays a small document. */
export function permissionDelta(before: unknown, after: unknown): AuditChanges | null {
  const previousRecord =
    before && typeof before === "object" ? (before as Record<string, unknown>) : {};
  const nextRecord = after && typeof after === "object" ? (after as Record<string, unknown>) : {};
  const previous: Record<string, boolean> = {};
  const next: Record<string, boolean> = {};
  const keys = new Set([...Object.keys(previousRecord), ...Object.keys(nextRecord)]);
  for (const key of keys) {
    const was = Boolean(previousRecord[key]);
    const now = Boolean(nextRecord[key]);
    if (was === now) continue;
    previous[key] = was;
    next[key] = now;
    if (Object.keys(next).length >= 40) break;
  }
  if (Object.keys(next).length === 0) return null;
  return { before: previous, after: next };
}

async function resolveActor(
  ctx: MutationCtx,
  event: AuditEvent,
): Promise<{ actorUserId?: Id<"users">; actorName: string }> {
  if (event.actorName && event.actorUserId) {
    return { actorUserId: event.actorUserId, actorName: event.actorName };
  }
  if (event.actorUserId) {
    const user = await ctx.db.get(event.actorUserId);
    return {
      actorUserId: event.actorUserId,
      actorName: event.actorName || user?.name || user?.email || "Unknown user",
    };
  }
  if (event.actorName) {
    return { actorName: event.actorName };
  }

  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return { actorName: "System" };

  const matches = await ctx.db
    .query("users")
    .withIndex("byExternalId", (q) => q.eq("externalId", identity.subject))
    .take(1);
  const user = matches[0];
  if (!user) {
    return { actorName: identity.name || identity.email || "Signed-in user" };
  }
  return { actorUserId: user._id, actorName: user.name || user.email || "Signed-in user" };
}

/** Writes one immutable audit row in the caller's transaction. */
export async function recordAudit(ctx: MutationCtx, event: AuditEvent): Promise<void> {
  const summary = event.summary.trim();
  if (!summary) return;

  const actor = await resolveActor(ctx, event);
  const propertyId = event.propertyId ?? undefined;
  const changes = event.changes ? sanitize(event.changes) : null;

  await ctx.db.insert("auditLogs", {
    scope: propertyId ? "property" : "organization",
    ...(propertyId ? { propertyId } : {}),
    category: event.category,
    action: event.action,
    summary: summary.length > 500 ? `${summary.slice(0, 500)}…` : summary,
    entityType: event.entityType,
    entityId: event.entityId,
    ...(actor.actorUserId ? { userId: actor.actorUserId } : {}),
    actorName: actor.actorName,
    ...(changes ? { changes } : {}),
    timestamp: Date.now(),
  });
}
