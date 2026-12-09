/**
 * Country jurisdiction packs. Catalog lives in code, not a Convex table.
 * Launch packs: NG + generic. Unknown ISO codes fall back to generic.
 */

export type PackComponent = {
  code: string;
  name: string;
  kind: "earning" | "allowance" | "deduction" | "employer";
  calculation: "flat" | "percent_of_gross" | "pack_formula";
  formulaKey?: string;
  params?: Record<string, unknown>;
  defaultAmount?: number;
  defaultRate?: number;
};

/** Nigeria Tax Act 2025 Fourth Schedule, cumulative caps, in force 1 Jan 2026. */
export const NG_PAYE_BANDS: Array<{ upTo: number | null; rate: number }> = [
  { upTo: 800_000, rate: 0 },
  { upTo: 3_000_000, rate: 0.15 },
  { upTo: 12_000_000, rate: 0.18 },
  { upTo: 25_000_000, rate: 0.21 },
  { upTo: 50_000_000, rate: 0.23 },
  { upTo: null, rate: 0.25 },
];

export const NG_PAYE_PARAMS: Record<string, unknown> = {
  bands: NG_PAYE_BANDS,
  rentReliefRate: 0.2,
  rentReliefCap: 500_000,
  minimumWageAnnual: 70_000 * 12,
};

export type PackHoliday = { month: number; day: number; name: string; isPaid: boolean };

export type PayFrequency = "weekly" | "bi-weekly" | "monthly" | "annually";

export type JurisdictionPack = {
  id: string;
  country: string;
  regularHoursLimitDaily: number;
  overtimeMultiplier: number;
  defaultScheduleName: string;
  defaultFrequency: PayFrequency;
  cutoffDaysBeforePayDate: number;
  components: PackComponent[];
  timeOffTypes: Array<{ code: string; name: string; paid: boolean; countsTowardOvertime: boolean }>;
  holidays: PackHoliday[];
  extraPayRules: Array<{
    kind: "daily_overtime" | "weekly_overtime" | "night" | "weekend" | "public_holiday";
    multiplier: number;
    startTime?: string;
    endTime?: string;
  }>;
};

const GENERIC_PACK: JurisdictionPack = {
  id: "generic",
  country: "generic",
  regularHoursLimitDaily: 8,
  overtimeMultiplier: 1.5,
  defaultScheduleName: "Monthly",
  defaultFrequency: "monthly",
  cutoffDaysBeforePayDate: 2,
  components: [],
  timeOffTypes: [
    { code: "110001", name: "Annual leave", paid: true, countsTowardOvertime: false },
    { code: "110002", name: "Sick leave", paid: true, countsTowardOvertime: false },
    { code: "110003", name: "Unpaid leave", paid: false, countsTowardOvertime: false },
  ],
  holidays: [
    { month: 1, day: 1, name: "New Year's Day", isPaid: true },
    { month: 12, day: 25, name: "Christmas Day", isPaid: true },
  ],
  extraPayRules: [
    { kind: "daily_overtime", multiplier: 1.5 },
    { kind: "weekend", multiplier: 1.5 },
    { kind: "public_holiday", multiplier: 2 },
  ],
};

const NG_PACK: JurisdictionPack = {
  id: "NG",
  country: "NG",
  regularHoursLimitDaily: 8,
  overtimeMultiplier: 1.5,
  defaultScheduleName: "Monthly",
  defaultFrequency: "monthly",
  cutoffDaysBeforePayDate: 3,
  components: [
    {
      code: "210001",
      name: "PAYE",
      kind: "deduction",
      calculation: "pack_formula",
      formulaKey: "ng_paye",
      params: NG_PAYE_PARAMS,
    },
    {
      code: "210002",
      name: "Employee pension",
      kind: "deduction",
      calculation: "pack_formula",
      formulaKey: "ng_pension_employee",
      defaultRate: 0.08,
    },
    {
      code: "210003",
      name: "Employer pension",
      kind: "employer",
      calculation: "pack_formula",
      formulaKey: "ng_pension_employer",
      defaultRate: 0.1,
    },
  ],
  timeOffTypes: [
    { code: "110001", name: "Annual leave", paid: true, countsTowardOvertime: false },
    { code: "110002", name: "Sick leave", paid: true, countsTowardOvertime: false },
    { code: "110003", name: "Unpaid leave", paid: false, countsTowardOvertime: false },
  ],
  holidays: [
    { month: 1, day: 1, name: "New Year's Day", isPaid: true },
    { month: 5, day: 1, name: "Workers' Day", isPaid: true },
    { month: 6, day: 12, name: "Democracy Day", isPaid: true },
    { month: 10, day: 1, name: "Independence Day", isPaid: true },
    { month: 12, day: 25, name: "Christmas Day", isPaid: true },
    { month: 12, day: 26, name: "Boxing Day", isPaid: true },
  ],
  extraPayRules: [
    { kind: "daily_overtime", multiplier: 1.5 },
    { kind: "weekend", multiplier: 1.5 },
    { kind: "public_holiday", multiplier: 2 },
  ],
};

const PACKS: Record<string, JurisdictionPack> = {
  NG: NG_PACK,
  generic: GENERIC_PACK,
};

export function resolveJurisdictionPack(country?: string | null): JurisdictionPack {
  const code = (country ?? "").trim().toUpperCase();
  if (code && PACKS[code]) return PACKS[code];
  return GENERIC_PACK;
}

/**
 * Period PAYE under the Nigeria Tax Act 2025.
 * Chargeable income is annual gross minus employee pension and rent relief.
 * Earnings at or below the minimum wage are exempt. The old consolidated relief allowance is not applied.
 */
export function calculateNgPaye(
  periodGross: number,
  periodsPerYearCount: number,
  params?: Record<string, unknown>,
  periodEmployeePension = 0,
  annualRent = 0,
): number {
  const periods = periodsPerYearCount > 0 ? periodsPerYearCount : 1;
  const annual = periodGross * periods;
  const minimumWageAnnual =
    typeof params?.minimumWageAnnual === "number" ? params.minimumWageAnnual : 70_000 * 12;
  if (annual <= minimumWageAnnual) return 0;
  const bands =
    (params?.bands as Array<{ upTo: number | null; rate: number }> | undefined) ?? NG_PAYE_BANDS;
  const rentRate = typeof params?.rentReliefRate === "number" ? params.rentReliefRate : 0.2;
  const rentCap = typeof params?.rentReliefCap === "number" ? params.rentReliefCap : 500_000;
  const rentRelief = annualRent > 0 ? Math.min(annualRent * rentRate, rentCap) : 0;
  const pensionRelief = Math.max(0, periodEmployeePension) * periods;
  let taxable = Math.max(0, annual - pensionRelief - rentRelief);
  let tax = 0;
  let previous = 0;
  for (const band of bands) {
    const cap = band.upTo ?? Number.POSITIVE_INFINITY;
    const slice = Math.min(taxable, Math.max(0, cap - previous));
    tax += slice * band.rate;
    taxable -= slice;
    previous = cap;
    if (taxable <= 0) break;
  }
  return roundMoney(tax / periods);
}

export function periodsPerYear(frequency: PayFrequency): number {
  if (frequency === "weekly") return 52;
  if (frequency === "bi-weekly") return 26;
  if (frequency === "annually") return 1;
  return 12;
}

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}
