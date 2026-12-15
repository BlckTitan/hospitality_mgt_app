import { internalMutation, MutationCtx, QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import { requirePermission } from "./lib/rbac";
import { Doc, Id } from "./_generated/dataModel";
import {
  BILL_TYPES,
  currentPeriodBounds,
  expenseCategoryForBillType,
  FREQUENCIES,
  propertyTimeZone,
  weekWindow,
  type BillType,
  type Frequency,
} from "./lib/billingPeriods";
import { postCashOutflow } from "./lib/postCashOutflow";
import { notifyPaymentOverdue } from "./lib/notifications";
import { fieldChanges, recordAudit } from "./lib/audit";
import { mutation, query } from "./lib/functions";

const billTypeValidator = v.union(
  v.literal("electricity"),
  v.literal("water"),
  v.literal("gas"),
  v.literal("internet"),
  v.literal("cable"),
  v.literal("waste"),
  v.literal("local_government"),
  v.literal("other"),
);

const frequencyValidator = v.union(
  v.literal("weekly"),
  v.literal("monthly"),
  v.literal("annually"),
);

const periodStatusValidator = v.union(
  v.literal("expected"),
  v.literal("pending"),
  v.literal("paid"),
  v.literal("overdue"),
);

const paymentMethodValidator = v.union(
  v.literal("cash"),
  v.literal("card"),
  v.literal("bank_transfer"),
  v.literal("check"),
);

function isBillType(value: string): value is BillType {
  return (BILL_TYPES as readonly string[]).includes(value);
}

function isFrequency(value: string): value is Frequency {
  return (FREQUENCIES as readonly string[]).includes(value);
}

function normalizeCycleDate(
  value: number | undefined,
): { ok: true; cycleDate?: number } | { ok: false; message: string } {
  if (value == null) return { ok: true };
  if (!Number.isFinite(value)) {
    return { ok: false, message: "Choose a valid billing cycle date" };
  }
  const date = new Date(value);
  const year = date.getUTCFullYear();
  if (year < 2000 || year > 2100) {
    return { ok: false, message: "Choose a valid billing cycle date" };
  }
  return {
    ok: true,
    cycleDate: Date.UTC(year, date.getUTCMonth(), date.getUTCDate()),
  };
}

async function findPeriodByStart(
  ctx: QueryCtx | MutationCtx,
  accountId: Id<"billAccounts">,
  periodStart: number,
) {
  return await ctx.db
    .query("billPeriods")
    .withIndex("by_accountId_periodStart", (q) =>
      q.eq("accountId", accountId).eq("periodStart", periodStart),
    )
    .first();
}

async function listBillDocs(ctx: QueryCtx | MutationCtx, periodId: Id<"billPeriods">) {
  const rows = await ctx.db
    .query("billDocuments")
    .withIndex("by_periodId", (q) => q.eq("periodId", periodId))
    .collect();
  return await Promise.all(
    rows.map(async (row) => ({
      ...row,
      url: await ctx.storage.getUrl(row.storageId),
    })),
  );
}

export const listAccounts = query({
  access: { permission: "billing.account.read", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    activeOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("billAccounts")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
      .collect();
    const data = args.activeOnly ? rows.filter((row) => row.isActive) : rows;
    data.sort((a, b) => a.name.localeCompare(b.name));
    return { success: true, data };
  },
});

export const getAccount = query({
  access: { permission: "billing.account.read" },
  args: { accountId: v.id("billAccounts") },
  handler: async (ctx, args) => {
    const account = await ctx.db.get(args.accountId);
    if (!account) {
      return { success: false, data: null, message: "Bill account not found" };
    }
    await requirePermission(ctx, "billing.account.read", account.propertyId);
    return { success: true, data: account };
  },
});

export const createAccount = mutation({
  access: { permission: "billing.account.create", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    name: v.string(),
    billType: billTypeValidator,
    frequency: frequencyValidator,
    isMetered: v.boolean(),
    provider: v.string(),
    accountNumber: v.optional(v.string()),
    supplierId: v.optional(v.id("suppliers")),
    expectedAmount: v.optional(v.number()),
    cycleDate: v.optional(v.number()),
    contractEndDate: v.optional(v.number()),
    glAccountCode: v.optional(v.string()),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const cycle = normalizeCycleDate(args.cycleDate);
    if (cycle.ok === false) return { success: false, message: cycle.message };
    const name = args.name.trim();
    const provider = args.provider.trim();
    if (name.length < 2) {
      return { success: false, message: "Name must be at least 2 characters" };
    }
    if (!provider) {
      return { success: false, message: "Provider is required" };
    }
    if (args.supplierId) {
      const supplier = await ctx.db.get(args.supplierId);
      if (!supplier || supplier.propertyId !== args.propertyId) {
        return { success: false, message: "Supplier is not at this property" };
      }
    }
    const now = Date.now();
    const id = await ctx.db.insert("billAccounts", {
      propertyId: args.propertyId,
      name,
      billType: args.billType,
      frequency: args.frequency,
      isMetered: args.isMetered,
      provider,
      accountNumber: args.accountNumber?.trim() || undefined,
      supplierId: args.supplierId,
      expectedAmount: args.expectedAmount,
      cycleDate: cycle.cycleDate,
      contractEndDate: args.contractEndDate,
      glAccountCode: args.glAccountCode?.trim() || undefined,
      isActive: args.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    });
    const created = await ctx.db.get(id);
    if (created?.isActive) {
      const property = await ctx.db.get(args.propertyId);
      await openCurrentPeriod(ctx, created, now, propertyTimeZone(property));
    }
    await recordAudit(ctx, {
      propertyId: args.propertyId,
      category: "finance",
      action: "finance.account_created",
      summary: `Created ${args.billType.replace(/_/g, " ")} account ${name}`,
      entityType: "billAccounts",
      entityId: id,
      actorUserId: auth.user._id,
      changes: {
        after: { name, billType: args.billType, frequency: args.frequency, provider, expectedAmount: args.expectedAmount ?? null },
      },
    });
    return { success: true, id, message: "Bill account created" };
  },
});

export const updateAccount = mutation({
  access: { permission: "billing.account.update" },
  args: {
    accountId: v.id("billAccounts"),
    name: v.string(),
    billType: billTypeValidator,
    frequency: frequencyValidator,
    isMetered: v.boolean(),
    provider: v.string(),
    accountNumber: v.optional(v.string()),
    supplierId: v.optional(v.id("suppliers")),
    expectedAmount: v.optional(v.number()),
    cycleDate: v.optional(v.number()),
    contractEndDate: v.optional(v.number()),
    glAccountCode: v.optional(v.string()),
    isActive: v.boolean(),
  },
  handler: async (ctx, args) => {
    const account = await ctx.db.get(args.accountId);
    if (!account) {
      return { success: false, message: "Bill account not found" };
    }
    const auth = await requirePermission(ctx, "billing.account.update", account.propertyId);
    const cycle = normalizeCycleDate(args.cycleDate);
    if (cycle.ok === false) return { success: false, message: cycle.message };
    const name = args.name.trim();
    const provider = args.provider.trim();
    if (name.length < 2) {
      return { success: false, message: "Name must be at least 2 characters" };
    }
    if (!provider) {
      return { success: false, message: "Provider is required" };
    }
    if (args.supplierId) {
      const supplier = await ctx.db.get(args.supplierId);
      if (!supplier || supplier.propertyId !== account.propertyId) {
        return { success: false, message: "Supplier is not at this property" };
      }
    }
    const cycleChanged =
      cycle.cycleDate !== account.cycleDate || args.frequency !== account.frequency;
    await ctx.db.patch(args.accountId, {
      name,
      billType: args.billType,
      frequency: args.frequency,
      isMetered: args.isMetered,
      provider,
      accountNumber: args.accountNumber?.trim() || undefined,
      supplierId: args.supplierId,
      expectedAmount: args.expectedAmount,
      contractEndDate: args.contractEndDate,
      glAccountCode: args.glAccountCode?.trim() || undefined,
      isActive: args.isActive,
      ...(cycle.cycleDate != null ? { cycleDate: cycle.cycleDate } : {}),
      updatedAt: Date.now(),
    });
    if (cycle.cycleDate == null && account.cycleDate != null) {
      const fresh = await ctx.db.get(args.accountId);
      if (fresh) {
        const { _id, _creationTime, cycleDate: _cycleDate, ...rest } = fresh;
        await ctx.db.replace(args.accountId, rest);
      }
    }
    if (args.isActive) {
      const updated = await ctx.db.get(args.accountId);
      if (updated) {
        const property = await ctx.db.get(updated.propertyId);
        const now = Date.now();
        const timeZone = propertyTimeZone(property);
        await openCurrentPeriod(ctx, updated, now, timeZone);
        if (cycleChanged) {
          await refreshCurrentDueDate(ctx, updated, now, timeZone);
        }
      }
    }
    await recordAudit(ctx, {
      propertyId: account.propertyId,
      category: "finance",
      action: "finance.account_updated",
      summary: `Updated bill account ${name}`,
      entityType: "billAccounts",
      entityId: account._id,
      actorUserId: auth.user._id,
      changes: fieldChanges(
        {
          name: account.name,
          billType: account.billType,
          frequency: account.frequency,
          provider: account.provider,
          expectedAmount: account.expectedAmount ?? null,
          isActive: account.isActive,
        },
        {
          name,
          billType: args.billType,
          frequency: args.frequency,
          provider,
          expectedAmount: args.expectedAmount ?? null,
          isActive: args.isActive,
        },
      ),
    });
    return { success: true, message: "Bill account updated" };
  },
});

export const listPeriods = query({
  access: { permission: "billing.period.read", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    status: v.optional(periodStatusValidator),
  },
  handler: async (ctx, args) => {
    const rows = args.status
      ? await ctx.db
          .query("billPeriods")
          .withIndex("by_propertyId_status", (q) =>
            q.eq("propertyId", args.propertyId).eq("status", args.status!),
          )
          .collect()
      : await ctx.db
          .query("billPeriods")
          .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
          .collect();
    const accounts = await ctx.db
      .query("billAccounts")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
      .collect();
    const accountById = new Map(accounts.map((account) => [account._id, account]));
    const data = await Promise.all(
      rows.map(async (row) => {
        const account = accountById.get(row.accountId);
        const documents = await listBillDocs(ctx, row._id);
        return {
          ...row,
          accountName: account?.name ?? "Unknown",
          billType: account?.billType ?? "other",
          frequency: account?.frequency ?? "monthly",
          provider: account?.provider ?? "",
          isMetered: account?.isMetered ?? false,
          documents,
        };
      }),
    );
    data.sort((a, b) => a.dueDate - b.dueDate);
    return { success: true, data };
  },
});

export const getPeriod = query({
  access: { permission: "billing.period.read" },
  args: { periodId: v.id("billPeriods") },
  handler: async (ctx, args) => {
    const period = await ctx.db.get(args.periodId);
    if (!period) {
      return { success: false, data: null, message: "Bill not found" };
    }
    await requirePermission(ctx, "billing.period.read", period.propertyId);
    const account = await ctx.db.get(period.accountId);
    const documents = await listBillDocs(ctx, period._id);
    return {
      success: true,
      data: {
        ...period,
        account,
        documents,
      },
    };
  },
});

const chartQuotaValidator = v.object({
  accountId: v.id("billAccounts"),
  name: v.string(),
  billType: billTypeValidator,
  frequency: frequencyValidator,
  amount: v.number(),
  annualized: v.number(),
  share: v.number(),
  source: v.union(v.literal("captured"), v.literal("expected")),
});

const chartPointValidator = v.object({
  periodStart: v.number(),
  amount: v.number(),
  unitRate: v.union(v.number(), v.null()),
});

const chartSeriesValidator = v.object({
  accountId: v.id("billAccounts"),
  name: v.string(),
  points: v.array(chartPointValidator),
});

const ANNUAL_FACTOR: Record<Frequency, number> = {
  weekly: 52,
  monthly: 12,
  annually: 1,
};

export const getBillingCharts = query({
  access: { permission: "billing.period.read", propertyArg: "propertyId" },
  args: { propertyId: v.id("properties") },
  returns: v.object({
    success: v.literal(true),
    data: v.object({
      quota: v.array(chartQuotaValidator),
      series: v.array(chartSeriesValidator),
    }),
  }),
  handler: async (ctx, args) => {
    const accounts = await ctx.db
      .query("billAccounts")
      .withIndex("by_propertyId_isActive", (q) =>
        q.eq("propertyId", args.propertyId).eq("isActive", true),
      )
      .take(40);

    const rows = await Promise.all(
      accounts.map(async (account) => {
        const periods = await ctx.db
          .query("billPeriods")
          .withIndex("by_accountId_periodStart", (q) => q.eq("accountId", account._id))
          .order("desc")
          .take(24);
        const captured = periods
          .filter((period) => period.amount != null && period.amount > 0)
          .sort((a, b) => a.periodStart - b.periodStart);
        const latest = captured[captured.length - 1];
        const amount = latest?.amount ?? account.expectedAmount;
        const factor = isFrequency(account.frequency) ? ANNUAL_FACTOR[account.frequency] : 1;
        const quota =
          amount != null && Number.isFinite(amount) && amount > 0 && isBillType(account.billType) && isFrequency(account.frequency)
            ? {
                accountId: account._id,
                name: account.name,
                billType: account.billType,
                frequency: account.frequency,
                amount,
                annualized: amount * factor,
                share: 0,
                source: latest ? ("captured" as const) : ("expected" as const),
              }
            : null;
        return {
          quota,
          series: {
            accountId: account._id,
            name: account.name,
            points: captured.map((period) => ({
              periodStart: period.periodStart,
              amount: period.amount ?? 0,
              unitRate: period.unitRate ?? null,
            })),
          },
        };
      }),
    );

    const quotaRows = rows
      .map((row) => row.quota)
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .sort((a, b) => b.annualized - a.annualized || a.name.localeCompare(b.name));
    const annualTotal = quotaRows.reduce((sum, row) => sum + row.annualized, 0);
    const quota = quotaRows.map((row) => ({
      ...row,
      share: annualTotal > 0 ? (row.annualized / annualTotal) * 100 : 0,
    }));
    const series = rows
      .map((row) => row.series)
      .filter((row) => row.points.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));

    return { success: true as const, data: { quota, series } };
  },
});

export const listDashboard = query({
  access: { permission: "billing.period.read", propertyArg: "propertyId" },
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    const property = await ctx.db.get(args.propertyId);
    const timeZone = propertyTimeZone(property);
    const now = Date.now();
    const week = weekWindow(now, timeZone);
    const periods = await ctx.db
      .query("billPeriods")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
      .collect();
    const accounts = await ctx.db
      .query("billAccounts")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
      .collect();
    const accountById = new Map(accounts.map((account) => [account._id, account]));
    const withAccount = periods.map((row) => {
      const account = accountById.get(row.accountId);
      return {
        ...row,
        accountName: account?.name ?? "Unknown",
        billType: account?.billType ?? "other",
        provider: account?.provider ?? "",
      };
    });
    const overdue = withAccount
      .filter((row) => row.status === "overdue" || (row.status !== "paid" && row.dueDate < now))
      .sort((a, b) => a.dueDate - b.dueDate);
    const dueThisWeek = withAccount
      .filter(
        (row) =>
          row.status !== "paid" &&
          row.dueDate >= week.periodStart &&
          row.dueDate <= week.periodEnd,
      )
      .sort((a, b) => a.dueDate - b.dueDate);
    return {
      success: true,
      data: {
        overdue,
        dueThisWeek,
        accountCount: accounts.filter((account) => account.isActive).length,
      },
    };
  },
});

async function refreshCurrentDueDate(
  ctx: MutationCtx,
  account: Doc<"billAccounts">,
  now: number,
  timeZone: string,
) {
  if (!isFrequency(account.frequency)) return;
  const bounds = currentPeriodBounds(now, account.frequency, timeZone, account.cycleDate);
  const existing = await findPeriodByStart(ctx, account._id, bounds.periodStart);
  if (!existing || existing.status === "paid" || existing.dueDate === bounds.dueDate) return;
  const status =
    bounds.dueDate < now
      ? "overdue"
      : existing.amount != null
        ? "pending"
        : "expected";
  await ctx.db.patch(existing._id, {
    dueDate: bounds.dueDate,
    status,
    updatedAt: now,
  });
}

async function openCurrentPeriod(
  ctx: MutationCtx,
  account: Doc<"billAccounts">,
  now: number,
  timeZone: string,
) {
  if (!account.isActive || !isFrequency(account.frequency)) {
    return null;
  }
  const bounds = currentPeriodBounds(now, account.frequency, timeZone, account.cycleDate);
  const existing = await findPeriodByStart(ctx, account._id, bounds.periodStart);
  if (existing) {
    return existing._id;
  }
  return await ctx.db.insert("billPeriods", {
    accountId: account._id,
    propertyId: account.propertyId,
    periodStart: bounds.periodStart,
    periodEnd: bounds.periodEnd,
    dueDate: bounds.dueDate,
    status: "expected",
    createdAt: now,
    updatedAt: now,
  });
}

export const ensureCurrentPeriod = mutation({
  access: { permission: "billing.period.update" },
  args: { accountId: v.id("billAccounts") },
  handler: async (ctx, args) => {
    const account = await ctx.db.get(args.accountId);
    if (!account) {
      return { success: false, message: "Bill account not found" };
    }
    await requirePermission(ctx, "billing.period.update", account.propertyId);
    if (!account.isActive) {
      return { success: false, message: "Account is inactive" };
    }
    const property = await ctx.db.get(account.propertyId);
    const id = await openCurrentPeriod(
      ctx,
      account,
      Date.now(),
      propertyTimeZone(property),
    );
    return { success: true, id, message: "Current period is ready" };
  },
});

export const capturePeriod = mutation({
  access: { permission: "billing.period.update" },
  args: {
    periodId: v.id("billPeriods"),
    amount: v.number(),
    invoiceNumber: v.optional(v.string()),
    usageAmount: v.optional(v.number()),
    unitRate: v.optional(v.number()),
    meterReading: v.optional(v.number()),
    previousMeterReading: v.optional(v.number()),
    dueDate: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const period = await ctx.db.get(args.periodId);
    if (!period) {
      return { success: false, message: "Bill not found" };
    }
    const auth = await requirePermission(ctx, "billing.period.update", period.propertyId);
    if (period.status === "paid") {
      return { success: false, message: "Paid bills cannot be edited" };
    }
    if (!Number.isFinite(args.amount) || args.amount <= 0) {
      return { success: false, message: "Amount must be greater than 0" };
    }
    const dueDate = args.dueDate ?? period.dueDate;
    const nextStatus = dueDate < Date.now() ? "overdue" : "pending";
    await ctx.db.patch(args.periodId, {
      amount: args.amount,
      invoiceNumber: args.invoiceNumber?.trim() || undefined,
      usageAmount: args.usageAmount,
      unitRate: args.unitRate,
      meterReading: args.meterReading,
      previousMeterReading: args.previousMeterReading,
      dueDate,
      status: nextStatus,
      updatedAt: Date.now(),
    });
    if (nextStatus === "overdue" && period.status !== "overdue") {
      await notifyPaymentOverdue(ctx, period);
    }
    const account = await ctx.db.get(period.accountId);
    await recordAudit(ctx, {
      propertyId: period.propertyId,
      category: "finance",
      action: "finance.bill_captured",
      summary: `Captured ${args.amount} on ${account?.name ?? "a bill"}`,
      entityType: "billPeriods",
      entityId: period._id,
      actorUserId: auth.user._id,
      changes: {
        before: { amount: period.amount ?? null, status: period.status },
        after: { amount: args.amount, status: nextStatus, invoiceNumber: args.invoiceNumber?.trim() || null },
      },
    });
    return { success: true, message: "Bill captured" };
  },
});

export const generateUploadUrl = mutation({
  access: { permission: "billing.period.update", propertyArg: "propertyId" },
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    return await ctx.storage.generateUploadUrl();
  },
});

export const attachDocument = mutation({
  access: { permission: "billing.period.update" },
  args: {
    periodId: v.id("billPeriods"),
    kind: v.union(v.literal("bill"), v.literal("receipt")),
    storageId: v.id("_storage"),
    fileName: v.string(),
    mimeType: v.optional(v.string()),
    fileSize: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const period = await ctx.db.get(args.periodId);
    if (!period) {
      return { success: false, message: "Bill not found" };
    }
    const auth = await requirePermission(ctx, "billing.period.update", period.propertyId);
    await ctx.db.insert("billDocuments", {
      periodId: period._id,
      kind: args.kind,
      storageId: args.storageId,
      fileName: args.fileName,
      mimeType: args.mimeType,
      fileSize: args.fileSize,
      uploadedBy: auth.user._id,
      createdAt: Date.now(),
    });
    return { success: true, message: "Document attached" };
  },
});

export const markPeriodPaid = mutation({
  access: { permission: "billing.pay" },
  args: {
    periodId: v.id("billPeriods"),
    paymentMethod: paymentMethodValidator,
  },
  handler: async (ctx, args) => {
    const period = await ctx.db.get(args.periodId);
    if (!period) {
      return { success: false, message: "Bill not found" };
    }
    const auth = await requirePermission(ctx, "billing.pay", period.propertyId);
    if (period.status === "paid" && period.expenseId) {
      return { success: true, message: "Already posted to expenses" };
    }
    if (!period.amount || period.amount <= 0) {
      return { success: false, message: "Capture an amount before marking paid" };
    }
    const documents = await ctx.db
      .query("billDocuments")
      .withIndex("by_periodId", (q) => q.eq("periodId", period._id))
      .collect();
    if (!documents.some((doc) => doc.kind === "bill")) {
      return { success: false, message: "Attach the original bill before marking paid" };
    }
    const existingBySource = await ctx.db
      .query("expenses")
      .withIndex("by_sourceType_sourceId", (q) =>
        q.eq("sourceType", "PropertyBill").eq("sourceId", period._id),
      )
      .first();
    if (existingBySource) {
      const now = Date.now();
      const posted = await postCashOutflow(ctx, {
        propertyId: period.propertyId,
        sourceType: "PropertyBill",
        sourceId: period._id,
        amount: period.amount,
        category: "utilities",
        paymentMethod: args.paymentMethod,
        createdBy: auth.user._id,
        expenseDate: existingBySource.expenseDate,
      });
      await ctx.db.patch(period._id, {
        status: "paid",
        expenseId: posted.expenseId,
        paidAt: period.paidAt ?? now,
        updatedAt: now,
      });
      return { success: true, message: "Already posted to expenses" };
    }
    const account = await ctx.db.get(period.accountId);
    if (!account) {
      return { success: false, message: "Bill account not found" };
    }
    const invoiceNumber = period.invoiceNumber?.trim();
    if (invoiceNumber) {
      const propertyExpenses = await ctx.db
        .query("expenses")
        .withIndex("by_propertyId_expenseDate", (q) => q.eq("propertyId", period.propertyId))
        .collect();
      const duplicate = propertyExpenses.find(
        (row) =>
          row.invoiceNumber === invoiceNumber &&
          row.vendor === account.provider &&
          row.amount === period.amount &&
          row.sourceId !== period._id,
      );
      if (duplicate) {
        return {
          success: false,
          message:
            "An expense with this vendor, invoice number, and amount already exists. Do not post twice.",
        };
      }
    }
    const now = Date.now();
    const billType = isBillType(account.billType) ? account.billType : "other";
    const posted = await postCashOutflow(ctx, {
      propertyId: period.propertyId,
      sourceType: "PropertyBill",
      sourceId: period._id,
      amount: period.amount,
      category: expenseCategoryForBillType(billType),
      subcategory: billType,
      description: `${account.name} (${account.billType})`,
      vendor: account.provider,
      invoiceNumber,
      paymentMethod: args.paymentMethod,
      paymentType: "PropertyBill",
      createdBy: auth.user._id,
      expenseDate: now,
    });
    await ctx.db.patch(period._id, {
      status: "paid",
      expenseId: posted.expenseId,
      paidAt: period.paidAt ?? now,
      updatedAt: now,
    });
    return {
      success: true,
      message: posted.alreadyPosted
        ? "Already posted to expenses"
        : "Bill paid and posted to expenses",
    };
  },
});

export const generateCurrentPeriods = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const accounts = await ctx.db.query("billAccounts").collect();
    const propertyZones = new Map<string, string>();
    for (const account of accounts) {
      if (!account.isActive || !isFrequency(account.frequency)) {
        continue;
      }
      let timeZone = propertyZones.get(account.propertyId);
      if (!timeZone) {
        const property = await ctx.db.get(account.propertyId);
        timeZone = propertyTimeZone(property);
        propertyZones.set(account.propertyId, timeZone);
      }
      await openCurrentPeriod(ctx, account, now, timeZone);
    }
    const periods = await ctx.db.query("billPeriods").collect();
    for (const period of periods) {
      if (period.status !== "paid" && period.dueDate < now && period.status !== "overdue") {
        await ctx.db.patch(period._id, { status: "overdue", updatedAt: now });
        await notifyPaymentOverdue(ctx, period);
      }
    }
  },
});
