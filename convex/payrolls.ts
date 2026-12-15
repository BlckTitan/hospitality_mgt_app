import { internalMutation, type MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { Doc, Id } from "./_generated/dataModel";
import { requirePermission } from "./lib/rbac";
import { computePayrollLine, eachUtcDay, type CompRate } from "./lib/payrollCalc";
import { periodFromSchedule, roundMoney, startOfUtcDay, syncStatutoryComponents } from "./lib/payrollHelpers";
import { recordAudit } from "./lib/audit";
import { mutation, query } from "./lib/functions";

const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  calculated: "Ready to review",
  approved: "Approved",
  processed: "Payment files ready",
  paid: "Paid",
};

export const listPayrolls = query({
  access: { permission: "payroll.run.read", propertyArg: "propertyId" },
  args: { propertyId: v.id("properties") },
  handler: async (ctx, args) => {
    const settings = await ctx.db
      .query("payrollSettings")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
      .first();
    const rows = await ctx.db
      .query("payrolls")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
      .collect();
    rows.sort((a, b) => b.payPeriodEnd - a.payPeriodEnd);
    return {
      success: true,
      country: settings?.country,
      data: rows.map((row) => ({ ...row, statusLabel: STATUS_LABEL[row.status] ?? row.status })),
    };
  },
});

export const getPayroll = query({
  access: { permission: "payroll.run.read" },
  args: { payrollId: v.id("payrolls") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.payrollId);
    if (!run) return { success: false, data: null, message: "Payroll not found" };
    await requirePermission(ctx, "payroll.run.read", run.propertyId);
    const lines = await ctx.db
      .query("staffPay")
      .withIndex("by_payrollId", (q) => q.eq("payrollId", run._id))
      .collect();
    const staffPay = await Promise.all(
      lines.map(async (line) => {
        const staff = await ctx.db.get(line.employeeId);
        const items = await ctx.db
          .query("payItems")
          .withIndex("by_staffPayId", (q) => q.eq("staffPayId", line._id))
          .collect();
        const payslip = await ctx.db
          .query("payslips")
          .withIndex("by_staffPayId", (q) => q.eq("staffPayId", line._id))
          .first();
        return {
          ...line,
          staffName: staff ? `${staff.firstName} ${staff.lastName}` : "Unknown",
          paymentMethod: staff?.paymentMethod ?? "cash",
          items,
          payslipId: payslip?._id,
        };
      })
    );
    const exports = await ctx.db
      .query("paymentFiles")
      .withIndex("by_payrollId", (q) => q.eq("payrollId", run._id))
      .collect();
    const schedule = await ctx.db.get(run.payCycleId);
    const settings = await ctx.db
      .query("payrollSettings")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", run.propertyId))
      .first();
    return {
      success: true,
      data: {
        ...run,
        statusLabel: STATUS_LABEL[run.status] ?? run.status,
        country: settings?.country,
        schedule,
        staffPay,
        exports,
      },
    };
  },
});

export const startPayroll = mutation({
  access: { permission: "payroll.run.create", propertyArg: "propertyId" },
  args: {
    propertyId: v.id("properties"),
    payCycleId: v.id("payCycles"),
  },
  handler: async (ctx, args) => {
    const auth = ctx.caller;
    const schedule = await ctx.db.get(args.payCycleId);
    if (!schedule || schedule.propertyId !== args.propertyId) {
      return { success: false, message: "Pay cycle not found" };
    }
    const period = periodFromSchedule(schedule.frequency, schedule.anchorDate);
    const open = await ctx.db
      .query("payrolls")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", args.propertyId))
      .collect();
    const overlap = open.find(
      (run) =>
        (run.status === "draft" || run.status === "calculated") &&
        run.payPeriodStart <= period.payPeriodEnd &&
        run.payPeriodEnd >= period.payPeriodStart
    );
    if (overlap) {
      return { success: false, message: "An open Payroll already covers this period" };
    }
    const now = Date.now();
    const id = await ctx.db.insert("payrolls", {
      propertyId: args.propertyId,
      payCycleId: schedule._id,
      runType: "regular",
      payPeriodStart: period.payPeriodStart,
      payPeriodEnd: period.payPeriodEnd,
      payDate: period.payDate,
      payFrequency: schedule.frequency,
      cutoffDaysBeforePayDate: schedule.cutoffDaysBeforePayDate,
      status: "draft",
      totalGrossPay: 0,
      totalDeductions: 0,
      totalNetPay: 0,
      totalEmployerCost: 0,
      createdBy: auth.user._id,
      createdAt: now,
      updatedAt: now,
    });
    await recordAudit(ctx, {
      propertyId: args.propertyId,
      category: "payroll",
      action: "payroll.started",
      summary: `Started payroll for ${new Date(period.payPeriodStart).toISOString().slice(0, 10)} to ${new Date(period.payPeriodEnd).toISOString().slice(0, 10)}`,
      entityType: "payrolls",
      entityId: id,
      actorUserId: auth.user._id,
      changes: { after: { status: "draft", payPeriodStart: period.payPeriodStart, payPeriodEnd: period.payPeriodEnd } },
    });
    return { success: true, message: "Payroll started", id };
  },
});

async function unlockHoursForPayroll(ctx: { db: any }, runId: Id<"payrolls">) {
  const locked: Doc<"hours">[] = await ctx.db
    .query("hours")
    .withIndex("by_lockedByPayrollId", (q: any) => q.eq("lockedByPayrollId", runId))
    .collect();
  for (const sheet of locked) {
    await ctx.db.patch(sheet._id, {
      lockedAt: undefined,
      lockedByPayrollId: undefined,
      staffPayId: undefined,
      updatedAt: Date.now(),
    });
  }
}

export const preparePay = mutation({
  access: { permission: "payroll.run.calculate" },
  args: { payrollId: v.id("payrolls") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.payrollId);
    if (!run) return { success: false, message: "Payroll not found" };
    const auth = await requirePermission(ctx, "payroll.run.calculate", run.propertyId);
    if (run.status !== "draft" && run.status !== "calculated") {
      return { success: false, message: "Only Draft or Ready to review payrolls can be prepared" };
    }

    await unlockHoursForPayroll(ctx, run._id);
    const priorIncluded = await ctx.db
      .query("staffLiabilities")
      .withIndex("by_includedInPayrollId", (q) => q.eq("includedInPayrollId", run._id))
      .collect();
    for (const liability of priorIncluded) {
      await ctx.db.patch(liability._id, {
        includedInPayrollId: undefined,
        includedInStaffPayId: undefined,
        updatedAt: Date.now(),
      });
    }
    const existingLines = await ctx.db
      .query("staffPay")
      .withIndex("by_payrollId", (q) => q.eq("payrollId", run._id))
      .collect();
    for (const line of existingLines) {
      const items = await ctx.db
        .query("payItems")
        .withIndex("by_staffPayId", (q) => q.eq("staffPayId", line._id))
        .collect();
      for (const item of items) await ctx.db.delete(item._id);
      await ctx.db.delete(line._id);
    }

    const settings = await ctx.db
      .query("payrollSettings")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", run.propertyId))
      .first();
    if (settings) await syncStatutoryComponents(ctx, run.propertyId, settings.country);
    const otMultiplier = settings?.overtimeMultiplier ?? 1.5;
    const dailyLimit = settings?.regularHoursLimitDaily ?? 8;
    const schedule = await ctx.db.get(run.payCycleId);
    const cutoff = startOfUtcDay(run.payDate) - run.cutoffDaysBeforePayDate * 24 * 60 * 60 * 1000;

    const staffs = await ctx.db
      .query("staffs")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", run.propertyId))
      .collect();

    const hours = await ctx.db
      .query("hours")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", run.propertyId))
      .collect();
    const leave = await ctx.db
      .query("timeOff")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", run.propertyId))
      .collect();
    const components = await ctx.db
      .query("payItemTypes")
      .withIndex("by_propertyId_isActive", (q) =>
        q.eq("propertyId", run.propertyId).eq("isActive", true)
      )
      .collect();
    const rules = await ctx.db
      .query("extraPayRules")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", run.propertyId))
      .collect();
    const calendars = await ctx.db
      .query("holidayCalendars")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", run.propertyId))
      .collect();
    const holidayDates = new Set<number>();
    for (const calendar of calendars) {
      const holidays = await ctx.db
        .query("holidays")
        .withIndex("by_holidayCalendarId", (q) => q.eq("holidayCalendarId", calendar._id))
        .collect();
      for (const holiday of holidays) {
        const day = startOfUtcDay(holiday.date);
        if (day >= run.payPeriodStart && day <= run.payPeriodEnd) holidayDates.add(day);
      }
    }

    let totalGross = 0;
    let totalDed = 0;
    let totalNet = 0;
    let totalEmployer = 0;
    const now = Date.now();

    const onThisCycle = (staff: Doc<"staffs">) => {
      if (staff.propertyId !== run.propertyId) return false;
      if (staff.payCycleId) return staff.payCycleId === run.payCycleId;
      if (settings?.defaultPayCycleId) return settings.defaultPayCycleId === run.payCycleId;
      return schedule?.isDefault === true;
    };

    for (const staff of staffs) {
      if (!onThisCycle(staff)) continue;
      const approvedHours = hours.filter(
        (h) =>
          h.employeeId === staff._id &&
          h.status === "approved" &&
          !h.lockedAt &&
          h.workDate >= run.payPeriodStart &&
          h.workDate <= run.payPeriodEnd &&
          (h.approvedAt ?? h.updatedAt) <= cutoff
      );
      const approvedLeave = leave.filter(
        (l) =>
          l.employeeId === staff._id &&
          l.status === "approved" &&
          l.startDate <= run.payPeriodEnd &&
          l.endDate >= run.payPeriodStart &&
          (l.approvedAt ?? l.updatedAt) <= cutoff
      );
      const hourDates = new Set(approvedHours.map((row) => startOfUtcDay(row.workDate)));
      const unpaidDays: number[] = [];
      const paidLeaveDays: Array<{ day: number; countsTowardOvertime: boolean }> = [];
      const seenPaid = new Set<number>();
      for (const entry of approvedLeave) {
        const type = await ctx.db.get(entry.timeOffTypeId);
        const start = Math.max(startOfUtcDay(entry.startDate), startOfUtcDay(run.payPeriodStart));
        const end = Math.min(startOfUtcDay(entry.endDate), startOfUtcDay(run.payPeriodEnd));
        if (end < start) continue;
        for (const day of eachUtcDay(start, end)) {
          if (!type?.paid) unpaidDays.push(day);
          else if (!hourDates.has(day) && !seenPaid.has(day)) {
            seenPaid.add(day);
            paidLeaveDays.push({ day, countsTowardOvertime: type.countsTowardOvertime });
          }
        }
      }

      const hasHours = approvedHours.length > 0;
      const hasLeave = unpaidDays.length > 0 || paidLeaveDays.length > 0;
      const active = staff.employmentStatus === "active" || staff.employmentStatus === "employed";
      if (!active && !hasHours && !hasLeave) continue;

      const historyRows = await ctx.db
        .query("payHistory")
        .withIndex("by_employeeId", (q) => q.eq("employeeId", staff._id))
        .collect();
      const history: CompRate[] = historyRows.map((row) => ({
        id: row._id,
        payType: row.payType,
        baseSalary: row.baseSalary,
        hourlyRate: row.hourlyRate,
        housingAllowance: row.housingAllowance,
        transportAllowance: row.transportAllowance,
        effectiveFrom: row.effectiveFrom,
        effectiveTo: row.effectiveTo,
      }));
      const fallback: CompRate = {
        payType: staff.payType ?? "salary",
        baseSalary: staff.baseSalary ?? staff.salary ?? 0,
        hourlyRate: staff.hourlyRate ?? 0,
        housingAllowance: staff.housingAllowance ?? 0,
        transportAllowance: staff.transportAllowance ?? 0,
        effectiveFrom: run.payPeriodStart,
      };
      const overrides = await ctx.db
        .query("staffPayItems")
        .withIndex("by_employeeId", (q) => q.eq("employeeId", staff._id))
        .collect();
      const approvedLiabilities = (
        await ctx.db
          .query("staffLiabilities")
          .withIndex("by_employeeId_status", (q) =>
            q.eq("employeeId", staff._id).eq("status", "approved"),
          )
          .collect()
      ).filter(
        (row) =>
          row.propertyId === run.propertyId &&
          row.remainingAmount > 0 &&
          !row.includedInPayrollId &&
          !row.deductedPayrollId,
      );

      const line = computePayrollLine({
        history,
        fallback,
        periodStart: run.payPeriodStart,
        periodEnd: run.payPeriodEnd,
        frequency: run.payFrequency,
        hours: approvedHours.map((row) => ({
          workDate: row.workDate,
          regularHours: row.regularHours,
          overtimeHours: row.overtimeHours,
          clockInTime: row.clockInTime,
          clockOutTime: row.clockOutTime,
        })),
        unpaidDays,
        paidLeaveDays,
        annualRent: staff.annualRent ?? 0,
        dailyLimit,
        weeklyLimit: settings?.regularHoursLimitWeekly,
        fallbackOtMultiplier: otMultiplier,
        rules,
        holidayDates,
        components: components.map((row) => ({
          id: row._id,
          code: row.code,
          name: row.name,
          kind: row.kind,
          calculation: row.calculation,
          formulaKey: row.formulaKey,
          params: row.params as Record<string, unknown> | undefined,
          defaultAmount: row.defaultAmount,
          defaultRate: row.defaultRate,
        })),
        overrides: overrides.map((row) => ({
          payItemTypeId: row.payItemTypeId,
          amount: row.amount,
          rate: row.rate,
          isEnabled: row.isEnabled,
        })),
        liabilities: approvedLiabilities.map((row) => ({
          kind: row.kind,
          remainingAmount: row.remainingAmount,
        })),
      });

      const lineId = await ctx.db.insert("staffPay", {
        payrollId: run._id,
        employeeId: staff._id,
        payHistoryIdUsed: line.payHistoryIdUsed,
        payTypeUsed: line.payTypeUsed,
        hourlyRateUsed: line.hourlyRateUsed,
        baseSalaryUsed: line.baseSalaryUsed,
        overtimeMultiplierUsed: line.overtimeMultiplierUsed,
        regularHours: line.regularHours,
        overtimeHours: line.overtimeHours,
        regularPay: line.regularPay,
        overtimePay: line.overtimePay,
        pensionablePay: line.pensionablePay,
        employerCost: line.employerCost,
        grossPay: line.grossPay,
        totalDeductions: line.totalDeductions,
        netPay: line.netPay,
        createdAt: now,
        updatedAt: now,
      });

      for (const item of line.items) {
        await ctx.db.insert("payItems", {
          staffPayId: lineId,
          payItemTypeId: item.payItemTypeId,
          kind: item.kind,
          code: item.code,
          label: item.label,
          amount: item.amount,
          createdAt: now,
        });
      }

      for (const liability of approvedLiabilities) {
        await ctx.db.patch(liability._id, {
          includedInPayrollId: run._id,
          includedInStaffPayId: lineId,
          updatedAt: now,
        });
      }

      for (const sheet of approvedHours) {
        await ctx.db.patch(sheet._id, {
          lockedAt: now,
          lockedByPayrollId: run._id,
          staffPayId: lineId,
          updatedAt: now,
        });
      }

      totalGross += line.grossPay;
      totalDed += line.totalDeductions;
      totalNet += line.netPay;
      totalEmployer += line.employerCost;
    }

    await ctx.db.patch(run._id, {
      status: "calculated",
      calculatedBy: auth.user._id,
      totalGrossPay: roundMoney(totalGross),
      totalDeductions: roundMoney(totalDed),
      totalNetPay: roundMoney(totalNet),
      totalEmployerCost: roundMoney(totalEmployer),
      updatedAt: now,
    });
    await recordAudit(ctx, {
      propertyId: run.propertyId,
      category: "payroll",
      action: "payroll.prepared",
      summary: `Prepared payroll. Net ${roundMoney(totalNet)}`,
      entityType: "payrolls",
      entityId: run._id,
      actorUserId: auth.user._id,
      changes: {
        after: {
          status: "calculated",
          totalGrossPay: roundMoney(totalGross),
          totalDeductions: roundMoney(totalDed),
          totalNetPay: roundMoney(totalNet),
        },
      },
    });
    return { success: true, message: "Pay prepared" };
  },
});

export const approvePayroll = mutation({
  access: { permission: "payroll.run.approve" },
  args: { payrollId: v.id("payrolls") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.payrollId);
    if (!run) return { success: false, message: "Payroll not found" };
    const auth = await requirePermission(ctx, "payroll.run.approve", run.propertyId);
    if (run.status !== "calculated") {
      return { success: false, message: "Prepare pay before Approve payroll" };
    }
    if (auth.user._id === run.createdBy || auth.user._id === run.calculatedBy) {
      return { success: false, message: "Maker cannot approve this Payroll. Another user must Approve payroll." };
    }

    const lines = await ctx.db
      .query("staffPay")
      .withIndex("by_payrollId", (q) => q.eq("payrollId", run._id))
      .collect();
    const now = Date.now();
    const includedLiabilities = await ctx.db
      .query("staffLiabilities")
      .withIndex("by_includedInPayrollId", (q) => q.eq("includedInPayrollId", run._id))
      .collect();

    for (const line of lines) {
      const staff = await ctx.db.get(line.employeeId);
      const items = await ctx.db
        .query("payItems")
        .withIndex("by_staffPayId", (q) => q.eq("staffPayId", line._id))
        .collect();
      const existing = await ctx.db
        .query("payslips")
        .withIndex("by_staffPayId", (q) => q.eq("staffPayId", line._id))
        .first();
      if (!existing) {
        await ctx.db.insert("payslips", {
          staffPayId: line._id,
          propertyId: run.propertyId,
          employeeId: line.employeeId,
          snapshot: {
            staffName: staff ? `${staff.firstName} ${staff.lastName}` : "Staff",
            periodStart: run.payPeriodStart,
            periodEnd: run.payPeriodEnd,
            payDate: run.payDate,
            grossPay: line.grossPay,
            totalDeductions: line.totalDeductions,
            netPay: line.netPay,
            employerCost: line.employerCost ?? 0,
            pensionablePay: line.pensionablePay ?? 0,
            items: items.map((i) => ({ code: i.code, label: i.label, kind: i.kind, amount: i.amount })),
          },
          generatedAt: now,
          createdAt: now,
        });
      }

      for (const liability of includedLiabilities.filter((l) => l.employeeId === line.employeeId)) {
        await ctx.db.patch(liability._id, {
          status: "deducted",
          remainingAmount: 0,
          deductedPayrollId: run._id,
          resolvedAt: now,
          resolvedBy: auth.user._id,
          updatedAt: now,
        });
      }
    }

    const employerCost = roundMoney(run.totalEmployerCost ?? 0);
    const labor = roundMoney(run.totalGrossPay + employerCost);
    const journalId = await ctx.db.insert("journalEntries", {
      propertyId: run.propertyId,
      referenceType: "Payroll",
      referenceId: run._id,
      status: "posted",
      totalDebit: labor,
      totalCredit: labor,
      postedAt: now,
      postedBy: auth.user._id,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("journalEntryLines", {
      journalEntryId: journalId,
      accountCode: "5100",
      accountName: "Labor expense",
      debit: labor,
      credit: 0,
      description: "Payroll labor",
    });
    if (run.totalDeductions > 0) {
      await ctx.db.insert("journalEntryLines", {
        journalEntryId: journalId,
        accountCode: "2100",
        accountName: "Employee deductions payable",
        debit: 0,
        credit: run.totalDeductions,
      });
    }
    if (employerCost > 0) {
      await ctx.db.insert("journalEntryLines", {
        journalEntryId: journalId,
        accountCode: "2120",
        accountName: "Employer pension payable",
        debit: 0,
        credit: employerCost,
      });
    }
    if (run.totalNetPay > 0) {
      await ctx.db.insert("journalEntryLines", {
        journalEntryId: journalId,
        accountCode: "2110",
        accountName: "Wages payable",
        debit: 0,
        credit: run.totalNetPay,
      });
    }

    await ctx.db.patch(run._id, {
      status: "approved",
      approvedBy: auth.user._id,
      approvedAt: now,
      updatedAt: now,
    });
    await recordAudit(ctx, {
      propertyId: run.propertyId,
      category: "payroll",
      action: "payroll.approved",
      summary: `Approved payroll. Net ${run.totalNetPay}`,
      entityType: "payrolls",
      entityId: run._id,
      actorUserId: auth.user._id,
      changes: { before: { status: "calculated" }, after: { status: "approved", totalNetPay: run.totalNetPay } },
    });
    return { success: true, message: "Payroll approved" };
  },
});

export const downloadPaymentFiles = mutation({
  access: { permission: "payroll.run.export" },
  args: { payrollId: v.id("payrolls") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.payrollId);
    if (!run) return { success: false, message: "Payroll not found" };
    const auth = await requirePermission(ctx, "payroll.run.export", run.propertyId);
    if (run.status !== "approved" && run.status !== "processed") {
      return { success: false, message: "Approve payroll before downloading payment files" };
    }
    const lines = await ctx.db
      .query("staffPay")
      .withIndex("by_payrollId", (q) => q.eq("payrollId", run._id))
      .collect();
    const bankRows: string[] = ["staff,accountName,accountNumber,bankName,routingCode,netPay"];
    const cashRows: string[] = ["staff,paymentMethod,netPay"];
    for (const line of lines) {
      const staff = await ctx.db.get(line.employeeId);
      const name = staff ? `${staff.firstName} ${staff.lastName}` : line.employeeId;
      if (staff?.paymentMethod === "bank") {
        bankRows.push(
          [name, staff.accountName ?? "", staff.accountNumber ?? "", staff.bankName ?? "", staff.routingCode ?? "", line.netPay].join(",")
        );
      } else {
        cashRows.push([name, staff?.paymentMethod ?? "cash", line.netPay].join(","));
      }
    }
    const now = Date.now();
    const existing = await ctx.db
      .query("paymentFiles")
      .withIndex("by_payrollId", (q) => q.eq("payrollId", run._id))
      .collect();
    for (const row of existing) await ctx.db.delete(row._id);

    await ctx.db.insert("paymentFiles", {
      payrollId: run._id,
      format: "generic_csv",
      status: "generated",
      content: bankRows.join("\n"),
      generatedBy: auth.user._id,
      generatedAt: now,
      createdAt: now,
    });
    await ctx.db.insert("paymentFiles", {
      payrollId: run._id,
      format: "cash_sheet",
      status: "generated",
      content: cashRows.join("\n"),
      generatedBy: auth.user._id,
      generatedAt: now,
      createdAt: now,
    });
    await ctx.db.patch(run._id, { status: "processed", processedAt: now, updatedAt: now });
    await recordAudit(ctx, {
      propertyId: run.propertyId,
      category: "payroll",
      action: "payroll.processed",
      summary: `Prepared payment files. Net ${run.totalNetPay}`,
      entityType: "payrolls",
      entityId: run._id,
      actorUserId: auth.user._id,
      changes: { after: { status: "processed", totalNetPay: run.totalNetPay } },
    });
    return { success: true, message: "Payment files ready" };
  },
});

async function settlePayrollWages(
  ctx: MutationCtx,
  run: Doc<"payrolls">,
  userId: Id<"users">,
  paidAt: number,
) {
  if (run.totalNetPay <= 0) return run.settlementJournalId;
  const existing = await ctx.db
    .query("journalEntries")
    .withIndex("by_reference", (q) => q.eq("referenceType", "PayrollPayment").eq("referenceId", run._id))
    .first();
  let journalId = existing?._id ?? run.settlementJournalId;
  if (!journalId) {
    journalId = await ctx.db.insert("journalEntries", {
      propertyId: run.propertyId,
      referenceType: "PayrollPayment",
      referenceId: run._id,
      status: "posted",
      totalDebit: run.totalNetPay,
      totalCredit: run.totalNetPay,
      postedAt: paidAt,
      postedBy: userId,
      createdAt: paidAt,
      updatedAt: paidAt,
    });
    await ctx.db.insert("journalEntryLines", {
      journalEntryId: journalId,
      accountCode: "2110",
      accountName: "Wages payable",
      debit: run.totalNetPay,
      credit: 0,
      description: "Wages paid",
    });
    await ctx.db.insert("journalEntryLines", {
      journalEntryId: journalId,
      accountCode: "1000",
      accountName: "Cash",
      debit: 0,
      credit: run.totalNetPay,
    });
  }
  const existingPayment = await ctx.db
    .query("payments")
    .withIndex("by_reference", (q) => q.eq("referenceType", "Payroll").eq("referenceId", run._id))
    .first();
  if (!existingPayment) {
    await ctx.db.insert("payments", {
      propertyId: run.propertyId,
      paymentType: "payroll",
      referenceType: "Payroll",
      referenceId: run._id,
      amount: run.totalNetPay,
      paymentMethod: "mixed",
      status: "completed",
      paidAt,
      createdBy: userId,
      createdAt: Date.now(),
    });
  }
  return journalId;
}

export const markAsPaid = mutation({
  access: { permission: "payroll.run.mark_paid" },
  args: { payrollId: v.id("payrolls") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.payrollId);
    if (!run) return { success: false, message: "Payroll not found" };
    const auth = await requirePermission(ctx, "payroll.run.mark_paid", run.propertyId);
    if (run.approvedBy && auth.user._id === run.approvedBy) {
      return {
        success: false,
        message: "The approver cannot mark this payroll as paid. Another user must release payment.",
      };
    }
    if (run.status === "paid" && (run.settlementJournalId || run.totalNetPay <= 0)) {
      return { success: true, message: "Payroll already marked as paid" };
    }
    if (run.status !== "processed" && run.status !== "approved" && run.status !== "paid") {
      return { success: false, message: "Download payment files (or approve) before Mark as paid" };
    }
    const now = Date.now();
    const settlementJournalId = await settlePayrollWages(ctx, run, auth.user._id, run.paidAt ?? now);
    await ctx.db.patch(run._id, {
      status: "paid",
      paidAt: run.paidAt ?? now,
      settlementJournalId,
      updatedAt: now,
    });
    await recordAudit(ctx, {
      propertyId: run.propertyId,
      category: "payroll",
      action: "payroll.paid",
      summary: `Marked payroll paid. Net ${run.totalNetPay}`,
      entityType: "payrolls",
      entityId: run._id,
      actorUserId: auth.user._id,
      changes: { after: { status: "paid", totalNetPay: run.totalNetPay } },
    });
    return { success: true, message: "Payroll marked as paid" };
  },
});

export const backfillPaidPayrollExpenses = internalMutation({
  args: {},
  handler: async (ctx) => {
    const runs = await ctx.db.query("payrolls").collect();
    let posted = 0;
    for (const run of runs) {
      if (run.status !== "paid" || run.settlementJournalId || run.totalNetPay <= 0) continue;
      const userId = run.createdBy !== run.approvedBy ? run.createdBy : (run.calculatedBy ?? run.createdBy);
      const settlementJournalId = await settlePayrollWages(ctx, run, userId, run.paidAt ?? run.updatedAt);
      if (settlementJournalId) {
        await ctx.db.patch(run._id, { settlementJournalId, updatedAt: Date.now() });
        posted += 1;
      }
    }
    return { success: true, posted };
  },
});

export const getPayslip = query({
  access: { permission: "payroll.payslip.read" },
  args: { payslipId: v.id("payslips") },
  handler: async (ctx, args) => {
    const payslip = await ctx.db.get(args.payslipId);
    if (!payslip) return { success: false, data: null, message: "Payslip not found" };
    await requirePermission(ctx, "payroll.payslip.read", payslip.propertyId);
    const line = await ctx.db.get(payslip.staffPayId);
    const run = line ? await ctx.db.get(line.payrollId) : null;
    const staff = await ctx.db.get(payslip.employeeId);
    const settings = await ctx.db
      .query("payrollSettings")
      .withIndex("by_propertyId", (q) => q.eq("propertyId", payslip.propertyId))
      .first();
    return {
      success: true,
      data: {
        payslip,
        line,
        run,
        country: settings?.country,
        staff: staff
          ? {
              _id: staff._id,
              firstName: staff.firstName,
              lastName: staff.lastName,
              employeeNumber: staff.employeeNumber,
              department: staff.department,
            }
          : null,
      },
    };
  },
});
