import { Id } from "../_generated/dataModel";
import {
  calculateNgPaye,
  periodsPerYear,
  roundMoney,
  type PayFrequency,
} from "./payrollPacks";
import { addUtcDays, applyPayItemType, startOfUtcDay } from "./payrollHelpers";

export type PayType = "hourly" | "salary" | "mixed";

export type CompRate = {
  id?: Id<"payHistory">;
  payType: PayType;
  baseSalary?: number;
  hourlyRate?: number;
  housingAllowance?: number;
  transportAllowance?: number;
  effectiveFrom: number;
  effectiveTo?: number;
};

export type ExtraRule = {
  kind: "daily_overtime" | "weekly_overtime" | "night" | "weekend" | "public_holiday";
  multiplier: number;
  startTime?: string;
  endTime?: string;
  isActive: boolean;
};

export type WorkedHours = {
  workDate: number;
  regularHours: number;
  overtimeHours: number;
  clockInTime?: number;
  clockOutTime?: number;
};

export type PayComponent = {
  id: Id<"payItemTypes">;
  code: string;
  name: string;
  kind: "earning" | "allowance" | "deduction" | "employer";
  calculation: "flat" | "percent_of_gross" | "pack_formula";
  formulaKey?: string;
  params?: Record<string, unknown>;
  defaultAmount?: number;
  defaultRate?: number;
};

export type PayOverride = {
  payItemTypeId: Id<"payItemTypes">;
  amount?: number;
  rate?: number;
  isEnabled: boolean;
};

export type PayLineItem = {
  kind: "earning" | "allowance" | "overtime" | "deduction" | "employer";
  code: string;
  label: string;
  amount: number;
  payItemTypeId?: Id<"payItemTypes">;
};

export type PayrollLine = {
  payHistoryIdUsed?: Id<"payHistory">;
  payTypeUsed: PayType;
  hourlyRateUsed?: number;
  baseSalaryUsed?: number;
  overtimeMultiplierUsed: number;
  regularHours: number;
  overtimeHours: number;
  regularPay: number;
  overtimePay: number;
  pensionablePay: number;
  employerCost: number;
  grossPay: number;
  totalDeductions: number;
  netPay: number;
  items: PayLineItem[];
};

const STATUTORY_FORMULAS = new Set(["ng_paye", "ng_pension_employee", "ng_pension_employer"]);

export function calendarDaysInclusive(startMs: number, endMs: number): number {
  const start = startOfUtcDay(startMs);
  const end = startOfUtcDay(endMs);
  if (end < start) return 1;
  return Math.round((end - start) / (24 * 60 * 60 * 1000)) + 1;
}

export function eachUtcDay(startMs: number, endMs: number): number[] {
  const days: number[] = [];
  const end = startOfUtcDay(endMs);
  for (let t = startOfUtcDay(startMs); t <= end; t = addUtcDays(t, 1)) days.push(t);
  return days;
}

export function rateOnDay(rows: CompRate[], day: number, fallback: CompRate): CompRate {
  const start = startOfUtcDay(day);
  let best: CompRate | undefined;
  for (const row of rows) {
    const from = startOfUtcDay(row.effectiveFrom);
    const to = row.effectiveTo === undefined ? undefined : startOfUtcDay(row.effectiveTo);
    if (from <= start && (to === undefined || start < to)) {
      if (!best || from >= startOfUtcDay(best.effectiveFrom)) best = row;
    }
  }
  return best ?? fallback;
}

export function blendAmount(
  rows: CompRate[],
  periodStart: number,
  periodEnd: number,
  fallback: CompRate,
  pick: (row: CompRate) => number,
): { amount: number; endRow: CompRate } {
  const days = eachUtcDay(periodStart, periodEnd);
  let total = 0;
  let endRow = fallback;
  for (const day of days) {
    const row = rateOnDay(rows, day, fallback);
    total += pick(row);
    endRow = row;
  }
  return { amount: roundMoney(total / Math.max(days.length, 1)), endRow };
}

function minutesOfDay(hhmm?: string): number | undefined {
  if (!hhmm) return undefined;
  const [h, m] = hhmm.split(":").map(Number);
  if (Number.isNaN(h)) return undefined;
  return (h || 0) * 60 + (m || 0);
}

function nightHoursBetween(clockIn: number, clockOut: number, startTime?: string, endTime?: string): number {
  const startMin = minutesOfDay(startTime);
  const endMin = minutesOfDay(endTime);
  if (startMin === undefined || endMin === undefined || clockOut <= clockIn) return 0;
  const dayMs = 24 * 60 * 60 * 1000;
  let total = 0;
  const last = startOfUtcDay(clockOut);
  for (let day = startOfUtcDay(clockIn); day <= last; day = addUtcDays(day, 1)) {
    const windows: Array<[number, number]> =
      endMin > startMin
        ? [[day + startMin * 60_000, day + endMin * 60_000]]
        : [
            [day + startMin * 60_000, day + dayMs],
            [day, day + endMin * 60_000],
          ];
    for (const [from, to] of windows) {
      const overlap = Math.min(clockOut, to) - Math.max(clockIn, from);
      if (overlap > 0) total += overlap / (60 * 60 * 1000);
    }
  }
  return Math.min(total, (clockOut - clockIn) / (60 * 60 * 1000));
}

function weekKey(ms: number): string {
  const date = new Date(startOfUtcDay(ms));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - day + 4);
  return date.toISOString().slice(0, 10);
}

type DayPay = {
  workDate: number;
  regularHours: number;
  regularPay: number;
  otHours: number;
  otPay: number;
  premiumHours: number;
  straightTime: number;
  rate: number;
  premiums: PayLineItem[];
};

function activeRule(rules: ExtraRule[], kind: ExtraRule["kind"]): ExtraRule | undefined {
  return rules.find((rule) => rule.isActive && rule.kind === kind);
}

export function classifyWorkedHours(args: {
  rows: WorkedHours[];
  rateOn: (workDate: number) => number;
  dailyLimit: number;
  weeklyLimit?: number;
  fallbackOtMultiplier: number;
  rules: ExtraRule[];
  holidayDates: Set<number>;
}): {
  regularHours: number;
  overtimeHours: number;
  regularPay: number;
  overtimePay: number;
  straightTimePay: number;
  premiums: PayLineItem[];
  otMultiplier: number;
} {
  const dailyLimit = args.dailyLimit > 0 ? args.dailyLimit : 8;
  const dailyRule = activeRule(args.rules, "daily_overtime");
  const weeklyRule = activeRule(args.rules, "weekly_overtime");
  const weekendRule = activeRule(args.rules, "weekend");
  const holidayRule = activeRule(args.rules, "public_holiday");
  const nightRule = activeRule(args.rules, "night");
  const otMultiplier = dailyRule?.multiplier ?? args.fallbackOtMultiplier;
  const weeklyLimit = args.weeklyLimit && args.weeklyLimit > 0 ? args.weeklyLimit : 40;
  const days: DayPay[] = [];

  for (const row of args.rows) {
    const total = Math.max(0, row.regularHours + row.overtimeHours);
    const rate = args.rateOn(row.workDate);
    const straightTime = total * rate;
    const workDate = startOfUtcDay(row.workDate);
    const dow = new Date(workDate).getUTCDay();
    const isWeekend = dow === 0 || dow === 6;
    const isHoliday = args.holidayDates.has(workDate);
    const day: DayPay = {
      workDate,
      regularHours: 0,
      regularPay: 0,
      otHours: 0,
      otPay: 0,
      premiumHours: 0,
      straightTime,
      rate,
      premiums: [],
    };

    if (isHoliday && holidayRule) {
      day.premiumHours = total;
      day.premiums.push({
        kind: "earning",
        code: "PREMIUM_HOLIDAY",
        label: "Public holiday",
        amount: roundMoney(total * rate * holidayRule.multiplier),
      });
    } else if (isWeekend && weekendRule) {
      day.premiumHours = total;
      day.premiums.push({
        kind: "earning",
        code: "PREMIUM_WEEKEND",
        label: "Weekend",
        amount: roundMoney(total * rate * weekendRule.multiplier),
      });
    } else {
      let nightHours = 0;
      if (nightRule && row.clockInTime && row.clockOutTime) {
        nightHours = Math.min(total, nightHoursBetween(row.clockInTime, row.clockOutTime, nightRule.startTime, nightRule.endTime));
      }
      const dayHours = Math.max(0, total - nightHours);
      if (nightHours > 0 && nightRule) {
        day.premiumHours += nightHours;
        day.premiums.push({
          kind: "earning",
          code: "PREMIUM_NIGHT",
          label: "Night",
          amount: roundMoney(nightHours * rate * nightRule.multiplier),
        });
      }
      const regularHours = Math.min(dayHours, dailyLimit);
      const otHours = Math.max(0, dayHours - dailyLimit);
      day.regularHours = regularHours;
      day.regularPay = regularHours * rate;
      day.otHours = otHours;
      day.otPay = otHours * rate * otMultiplier;
    }
    days.push(day);
  }

  if (weeklyRule) {
    const groups = new Map<string, DayPay[]>();
    for (const day of days) {
      const key = weekKey(day.workDate);
      groups.set(key, [...(groups.get(key) ?? []), day]);
    }
    for (const group of groups.values()) {
      const regular = group.reduce((sum, day) => sum + day.regularHours, 0);
      let excess = regular - weeklyLimit;
      if (excess <= 0) continue;
      const ordered = [...group].sort((a, b) => b.workDate - a.workDate);
      for (const day of ordered) {
        if (excess <= 0) break;
        const move = Math.min(day.regularHours, excess);
        if (move <= 0) continue;
        day.regularHours -= move;
        day.regularPay -= move * day.rate;
        day.otHours += move;
        day.otPay += move * day.rate * weeklyRule.multiplier;
        excess -= move;
      }
    }
  }

  const premiums = new Map<string, PayLineItem>();
  let regularHours = 0;
  let overtimeHours = 0;
  let regularPay = 0;
  let overtimePay = 0;
  let straightTimePay = 0;
  for (const day of days) {
    regularHours += day.regularHours;
    overtimeHours += day.otHours + day.premiumHours;
    regularPay += day.regularPay;
    overtimePay += day.otPay;
    straightTimePay += day.straightTime;
    for (const premium of day.premiums) {
      const existing = premiums.get(premium.code);
      if (existing) existing.amount = roundMoney(existing.amount + premium.amount);
      else premiums.set(premium.code, { ...premium });
    }
  }

  return {
    regularHours: roundMoney(regularHours),
    overtimeHours: roundMoney(overtimeHours),
    regularPay: roundMoney(regularPay),
    overtimePay: roundMoney(overtimePay),
    straightTimePay: roundMoney(straightTimePay),
    premiums: [...premiums.values()].filter((item) => item.amount !== 0),
    otMultiplier,
  };
}

function componentAmount(
  component: PayComponent,
  override: PayOverride | undefined,
  base: number,
): number {
  if (override && !override.isEnabled) return 0;
  if (override?.amount !== undefined) return roundMoney(override.amount);
  const rate = override?.rate ?? component.defaultRate ?? 0;
  if (component.calculation === "percent_of_gross" || component.formulaKey?.startsWith("ng_pension")) {
    return roundMoney(base * rate);
  }
  return applyPayItemType({
    calculation: component.calculation === "pack_formula" ? "flat" : component.calculation,
    amount: override?.amount,
    rate: override?.rate,
    defaultAmount: component.defaultAmount,
    defaultRate: component.defaultRate,
    gross: base,
    frequency: "monthly",
  });
}

export function computePayrollLine(args: {
  history: CompRate[];
  fallback: CompRate;
  periodStart: number;
  periodEnd: number;
  frequency: PayFrequency;
  hours: WorkedHours[];
  unpaidDays: number[];
  paidLeaveDays: Array<{ day: number; countsTowardOvertime: boolean }>;
  annualRent: number;
  dailyLimit: number;
  weeklyLimit?: number;
  fallbackOtMultiplier: number;
  rules: ExtraRule[];
  holidayDates: Set<number>;
  components: PayComponent[];
  overrides: PayOverride[];
  liabilities: Array<{ kind: "cash_shortage" | "stock_shortage"; remainingAmount: number }>;
}): PayrollLine {
  const periodDays = eachUtcDay(args.periodStart, args.periodEnd);
  const unpaid = new Set(args.unpaidDays.map((day) => startOfUtcDay(day)));
  const paidFraction = Math.max(0, (periodDays.length - unpaid.size) / Math.max(periodDays.length, 1));
  const salaryBlend = blendAmount(args.history, args.periodStart, args.periodEnd, args.fallback, (row) => row.baseSalary ?? 0);
  const housingBlend = blendAmount(args.history, args.periodStart, args.periodEnd, args.fallback, (row) => row.housingAllowance ?? 0);
  const transportBlend = blendAmount(args.history, args.periodStart, args.periodEnd, args.fallback, (row) => row.transportAllowance ?? 0);
  const endRate = rateOnDay(args.history, args.periodEnd, args.fallback);
  const payType = endRate.payType;
  const classified = classifyWorkedHours({
    rows: args.hours,
    rateOn: (workDate) => rateOnDay(args.history, workDate, args.fallback).hourlyRate ?? 0,
    dailyLimit: args.dailyLimit,
    weeklyLimit: args.weeklyLimit,
    fallbackOtMultiplier: args.fallbackOtMultiplier,
    rules: args.rules,
    holidayDates: args.holidayDates,
  });

  let leaveRegularHours = 0;
  let leaveRegularPay = 0;
  let leaveOtHours = 0;
  let leaveOtPay = 0;
  let leaveStraight = 0;
  if (payType === "hourly" || payType === "mixed") {
    for (const leave of args.paidLeaveDays) {
      const day = startOfUtcDay(leave.day);
      if (unpaid.has(day)) continue;
      const rate = rateOnDay(args.history, day, args.fallback).hourlyRate ?? 0;
      const hours = args.dailyLimit > 0 ? args.dailyLimit : 8;
      const straight = hours * rate;
      leaveStraight += straight;
      if (leave.countsTowardOvertime) {
        leaveOtHours += hours;
        leaveOtPay += straight * classified.otMultiplier;
      } else if (payType === "hourly") {
        leaveRegularHours += hours;
        leaveRegularPay += straight;
      }
    }
  }

  const housingPay = roundMoney(housingBlend.amount * paidFraction);
  const transportPay = roundMoney(transportBlend.amount * paidFraction);
  const salaryPay = roundMoney(salaryBlend.amount * paidFraction);
  const hourlyRegularPay = roundMoney(classified.regularPay + leaveRegularPay);
  const hourlyOvertimePay = roundMoney(classified.overtimePay + leaveOtPay);
  const regularPay = payType === "hourly" ? hourlyRegularPay : salaryPay;
  const overtimePay = payType === "salary" ? 0 : hourlyOvertimePay;
  const premiums = payType === "salary" ? [] : classified.premiums;

  const items: PayLineItem[] = [{ kind: "earning", code: "BASIC", label: "Basic pay", amount: regularPay }];
  if (overtimePay > 0) items.push({ kind: "overtime", code: "OT", label: "Overtime", amount: overtimePay });
  items.push(...premiums);
  if (housingPay > 0) items.push({ kind: "earning", code: "HOUSING", label: "Housing allowance", amount: housingPay });
  if (transportPay > 0) items.push({ kind: "earning", code: "TRANSPORT", label: "Transport allowance", amount: transportPay });

  let gross = regularPay + overtimePay + premiums.reduce((sum, item) => sum + item.amount, 0) + housingPay + transportPay;
  const overrideFor = (id: Id<"payItemTypes">) => args.overrides.find((row) => row.payItemTypeId === id);

  for (const component of args.components) {
    if (component.kind !== "earning" && component.kind !== "allowance") continue;
    if (component.formulaKey && STATUTORY_FORMULAS.has(component.formulaKey)) continue;
    const override = overrideFor(component.id);
    if (override && !override.isEnabled) continue;
    const amount = applyPayItemType({
      calculation: component.calculation === "pack_formula" ? "flat" : component.calculation,
      formulaKey: component.formulaKey,
      params: component.params,
      amount: override?.amount,
      rate: override?.rate,
      defaultAmount: component.defaultAmount,
      defaultRate: component.defaultRate,
      gross,
      frequency: args.frequency,
    });
    if (amount === 0) continue;
    items.push({
      kind: component.kind,
      code: component.code,
      label: component.name,
      amount,
      payItemTypeId: component.id,
    });
    gross += amount;
  }
  gross = roundMoney(gross);

  const straightTime =
    payType === "hourly" ? roundMoney(classified.straightTimePay + leaveStraight) : salaryPay;
  const pensionablePay = roundMoney(straightTime + housingPay + transportPay);
  let employerCost = 0;
  let employeePension = 0;

  const employeePensionComponent = args.components.find((row) => row.formulaKey === "ng_pension_employee");
  if (employeePensionComponent) {
    employeePension = componentAmount(employeePensionComponent, overrideFor(employeePensionComponent.id), pensionablePay);
    if (employeePension !== 0) {
      items.push({
        kind: "deduction",
        code: employeePensionComponent.code,
        label: employeePensionComponent.name,
        amount: employeePension,
        payItemTypeId: employeePensionComponent.id,
      });
    }
  }
  const employerPensionComponent = args.components.find((row) => row.formulaKey === "ng_pension_employer");
  if (employerPensionComponent) {
    employerCost = componentAmount(employerPensionComponent, overrideFor(employerPensionComponent.id), pensionablePay);
    if (employerCost !== 0) {
      items.push({
        kind: "employer",
        code: employerPensionComponent.code,
        label: employerPensionComponent.name,
        amount: employerCost,
        payItemTypeId: employerPensionComponent.id,
      });
    }
  }

  const paye = args.components.find((row) => row.formulaKey === "ng_paye");
  if (paye) {
    const override = overrideFor(paye.id);
    if (!override || override.isEnabled) {
      const amount =
        override?.amount !== undefined
          ? roundMoney(override.amount)
          : calculateNgPaye(gross, periodsPerYear(args.frequency), paye.params, employeePension, args.annualRent);
      if (amount !== 0) {
        items.push({
          kind: "deduction",
          code: paye.code,
          label: paye.name,
          amount,
          payItemTypeId: paye.id,
        });
      }
    }
  }

  for (const component of args.components) {
    if (component.kind !== "deduction") continue;
    if (component.formulaKey && STATUTORY_FORMULAS.has(component.formulaKey)) continue;
    const override = overrideFor(component.id);
    if (override && !override.isEnabled) continue;
    const amount = applyPayItemType({
      calculation: component.calculation === "pack_formula" ? "flat" : component.calculation,
      formulaKey: component.formulaKey,
      params: component.params,
      amount: override?.amount,
      rate: override?.rate,
      defaultAmount: component.defaultAmount,
      defaultRate: component.defaultRate,
      gross,
      frequency: args.frequency,
    });
    if (amount === 0) continue;
    items.push({
      kind: "deduction",
      code: component.code,
      label: component.name,
      amount,
      payItemTypeId: component.id,
    });
  }

  for (const liability of args.liabilities) {
    items.push({
      kind: "deduction",
      code: liability.kind === "cash_shortage" ? "CASH_SHORT" : "STOCK_SHORT",
      label: liability.kind === "cash_shortage" ? "Cash shortage recovery" : "Stock shortage recovery",
      amount: roundMoney(liability.remainingAmount),
    });
  }

  let deductions = 0;
  let finalGross = 0;
  for (const item of items) {
    if (item.kind === "deduction") deductions += item.amount;
    else if (item.kind !== "employer") finalGross += item.amount;
  }

  const hourlyRateUsed = rateOnDay(args.history, args.periodEnd, args.fallback).hourlyRate;
  return {
    payHistoryIdUsed: salaryBlend.endRow.id,
    payTypeUsed: payType,
    hourlyRateUsed: hourlyRateUsed || undefined,
    baseSalaryUsed: salaryBlend.amount || undefined,
    overtimeMultiplierUsed: classified.otMultiplier,
    regularHours: roundMoney(classified.regularHours + leaveRegularHours),
    overtimeHours: roundMoney((payType === "salary" ? 0 : classified.overtimeHours) + leaveOtHours),
    regularPay,
    overtimePay: payType === "salary" ? 0 : overtimePay,
    pensionablePay,
    employerCost: roundMoney(employerCost),
    grossPay: roundMoney(finalGross),
    totalDeductions: roundMoney(deductions),
    netPay: roundMoney(finalGross - deductions),
    items,
  };
}
