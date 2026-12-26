import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

const CLIENT_REQUEST_ID_MAX = 80;

export function readClientRequestId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim();
  if (key.length === 0 || key.length > CLIENT_REQUEST_ID_MAX) return null;
  return key;
}

export function stripClientRequestId<T extends Record<string, unknown>>(args: T): Omit<T, "clientRequestId"> {
  const { clientRequestId: _clientRequestId, ...rest } = args;
  return rest;
}

function isFailedResult(result: unknown): boolean {
  return Boolean(
    result &&
      typeof result === "object" &&
      "success" in result &&
      (result as { success: unknown }).success === false,
  );
}

/**
 * Replay a finished write when the same user retries the same click.
 * Failed results are not stored, so the caller can correct the form and try again.
 */
export async function replayOrRun<T>(
  ctx: MutationCtx,
  userId: Id<"users">,
  clientRequestId: string,
  run: () => Promise<T>,
): Promise<T> {
  const existing = await ctx.db
    .query("submitKeys")
    .withIndex("by_userId_and_key", (q) => q.eq("userId", userId).eq("key", clientRequestId))
    .unique();
  if (existing) {
    return existing.result as T;
  }

  const result = await run();
  if (!isFailedResult(result)) {
    await ctx.db.insert("submitKeys", {
      userId,
      key: clientRequestId,
      result: result === undefined ? null : result,
      createdAt: Date.now(),
    });
  }
  return result;
}
