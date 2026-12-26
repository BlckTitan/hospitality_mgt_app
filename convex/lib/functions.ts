import {
  mutation as rawMutation,
  query as rawQuery,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import type {
  ArgsArrayForOptionalValidator,
  ArgsArrayToObject,
  DefaultArgsForOptionalValidator,
  RegisteredMutation,
  RegisteredQuery,
  ReturnValueForOptionalValidator,
} from "convex/server";
import { v, type PropertyValidators, type Validator } from "convex/values";
import type { Id } from "../_generated/dataModel";
import {
  requireAuthenticated,
  requirePermission,
  requirePermissionOrFirstProperty,
  type AuthContext,
} from "./rbac";
import { readClientRequestId, replayOrRun, stripClientRequestId } from "./submitKeys";

/**
 * Authorization for a public query or mutation.
 *
 * `access` is required. A function that omits it does not typecheck, so a new
 * query or mutation cannot ship without an explicit decision. The check runs
 * before the handler. When it returns an auth context, the handler receives
 * that context as `ctx.caller`. Convex's own `ctx.auth` is left unchanged.
 *
 * `ctx.caller` is `null` only for `{ public }` and `{ identity }`. Every other
 * mode throws before the handler, so `ctx.caller` is an `AuthContext`.
 *
 * - `{ permission, propertyArg? }` calls `requirePermission`
 * - `{ authenticated: true }` requires a signed-in user who already has a profile
 * - `{ identity: true }` requires a signed-in identity, including first login before a profile exists
 * - `{ permissionOrFirstProperty }` is the first-property bootstrap on mutations
 * - `{ check }` is for a gate that depends on a loaded document or more than one permission
 * - `{ public: true, reason }` is the escape hatch for functions that must stay
 *   reachable while signed out, or that return their own unauthorized result
 */
export type QueryAccess =
  | { public: true; reason: string }
  | { identity: true }
  | { authenticated: true }
  | { permission: string; propertyArg?: string }
  | { check: (ctx: QueryCtx, args: any) => Promise<AuthContext> };

export type MutationAccess =
  | QueryAccess
  | { permissionOrFirstProperty: string }
  | { check: (ctx: MutationCtx, args: any) => Promise<AuthContext> };

type AnyAccess = QueryAccess | MutationAccess;

/** Signed-out modes do not attach a profile. Every other mode has already required one. */
type CallerForAccess<Access> = Access extends { public: true } | { identity: true }
  ? null
  : AuthContext;

type ValidatorLike =
  | PropertyValidators
  | Validator<any, "required", any>
  | void;

async function enforceAccess(
  ctx: QueryCtx | MutationCtx,
  access: AnyAccess,
  args: Record<string, unknown>,
): Promise<AuthContext | null> {
  if ("public" in access) {
    return null;
  }
  if ("identity" in access) {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new Error("Not authenticated");
    }
    return null;
  }
  if ("authenticated" in access) {
    return await requireAuthenticated(ctx);
  }
  if ("permissionOrFirstProperty" in access) {
    return await requirePermissionOrFirstProperty(ctx as MutationCtx, access.permissionOrFirstProperty);
  }
  if ("check" in access) {
    return await access.check(ctx as QueryCtx & MutationCtx, args);
  }

  if (access.propertyArg) {
    const propertyId = args[access.propertyArg];
    if (typeof propertyId !== "string" || propertyId.length === 0) {
      throw new Error(`Missing property argument "${access.propertyArg}"`);
    }
    return await requirePermission(ctx, access.permission, propertyId as Id<"properties">);
  }
  return await requirePermission(ctx, access.permission);
}

function register<Ctx extends QueryCtx | MutationCtx>(
  builder: (config: {
    args?: unknown;
    returns?: unknown;
    handler: (ctx: Ctx, ...args: any[]) => any;
  }) => any,
  config: {
    args?: unknown;
    returns?: unknown;
    access: AnyAccess;
    handler: (ctx: Ctx & { caller: any }, ...args: any[]) => any;
  },
) {
  const raw: { args?: unknown; returns?: unknown; handler: (ctx: Ctx, ...args: any[]) => any } = {
    handler: async (ctx: Ctx, ...args: any[]) => {
      const argObj = (args[0] ?? {}) as Record<string, unknown>;
      const caller = await enforceAccess(ctx, config.access, argObj);
      return await config.handler({ ...ctx, caller }, ...args);
    },
  };
  if (config.args !== undefined) raw.args = config.args;
  if (config.returns !== undefined) raw.returns = config.returns;
  return builder(raw);
}

function withClientRequestId(args: unknown): PropertyValidators {
  if (args === undefined) {
    return { clientRequestId: v.optional(v.string()) };
  }
  if (typeof args === "object" && args !== null && !Array.isArray(args)) {
    return {
      ...(args as PropertyValidators),
      clientRequestId: v.optional(v.string()),
    };
  }
  return { clientRequestId: v.optional(v.string()) };
}

export function query<
  Access extends QueryAccess,
  ArgsValidator extends ValidatorLike = void,
  ReturnsValidator extends ValidatorLike = void,
  ReturnValue extends ReturnValueForOptionalValidator<ReturnsValidator> = any,
  OneOrZeroArgs extends ArgsArrayForOptionalValidator<ArgsValidator> =
    DefaultArgsForOptionalValidator<ArgsValidator>,
>(config: {
  args?: ArgsValidator;
  returns?: ReturnsValidator;
  access: Access;
  handler: (
    ctx: QueryCtx & { caller: CallerForAccess<NoInfer<Access>> },
    ...args: OneOrZeroArgs
  ) => ReturnValue;
}): RegisteredQuery<"public", ArgsArrayToObject<OneOrZeroArgs>, ReturnValue> {
  return register(rawQuery as any, config);
}

export function mutation<
  Access extends MutationAccess,
  ArgsValidator extends ValidatorLike = void,
  ReturnsValidator extends ValidatorLike = void,
  ReturnValue extends ReturnValueForOptionalValidator<ReturnsValidator> = any,
  OneOrZeroArgs extends ArgsArrayForOptionalValidator<ArgsValidator> =
    DefaultArgsForOptionalValidator<ArgsValidator>,
>(config: {
  args?: ArgsValidator;
  returns?: ReturnsValidator;
  access: Access;
  handler: (
    ctx: MutationCtx & { caller: CallerForAccess<NoInfer<Access>> },
    ...args: OneOrZeroArgs
  ) => ReturnValue;
}): RegisteredMutation<"public", ArgsArrayToObject<OneOrZeroArgs>, ReturnValue> {
  return register(rawMutation as any, {
    ...config,
    args: withClientRequestId(config.args),
    handler: async (ctx: MutationCtx & { caller: CallerForAccess<NoInfer<Access>> }, ...handlerArgs: any[]) => {
      const argObj = (handlerArgs[0] ?? {}) as Record<string, unknown>;
      const clientRequestId = readClientRequestId(argObj.clientRequestId);
      const stripped = stripClientRequestId(argObj);
      const nextArgs = [stripped, ...handlerArgs.slice(1)];
      const userId = ctx.caller && "user" in ctx.caller ? ctx.caller.user._id : null;
      if (clientRequestId && userId) {
        return await replayOrRun(ctx, userId, clientRequestId, async () =>
          await config.handler(ctx, ...(nextArgs as OneOrZeroArgs)),
        );
      }
      return await config.handler(ctx, ...(nextArgs as OneOrZeroArgs));
    },
  });
}
