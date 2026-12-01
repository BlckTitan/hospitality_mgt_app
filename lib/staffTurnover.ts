export const TURNOVER_DEPARTMENTS = [
  "front-office",
  "housekeeping",
  "fnb",
  "restaurant",
  "maintenance",
  "finance",
  "admin",
  "other",
] as const;

export type TurnoverDepartment = (typeof TURNOVER_DEPARTMENTS)[number];

export const TURNOVER_DEPARTMENT_LABELS: Record<TurnoverDepartment, string> = {
  "front-office": "Front office",
  housekeeping: "Housekeeping",
  fnb: "Food & beverage",
  restaurant: "Restaurant",
  maintenance: "Maintenance",
  finance: "Finance",
  admin: "Admin",
  other: "Other",
};

const LEAVER_LIMIT = 8;

export type TurnoverPerson<T extends string = string> = {
  id: T;
  name: string;
  role: string;
  department: TurnoverDepartment;
  /** Instant they joined. */
  hire: number;
  /** Instant they left. Null while they are still employed. */
  left: number | null;
  current: boolean;
  onLeave: boolean;
};

export type TurnoverDepartmentRow = {
  department: TurnoverDepartment;
  label: string;
  headcount: number;
  hired: number;
  left: number;
  turnoverRate: number | null;
};

export type TurnoverLeaver<T extends string = string> = {
  id: T;
  name: string;
  role: string;
  departmentLabel: string;
  leftAt: number;
};

export type TurnoverSummary<T extends string = string> = {
  headcount: number;
  onLeave: number;
  hired: number;
  left: number;
  worked: number;
  turnoverRate: number | null;
  averageTenureMonths: number | null;
  departments: TurnoverDepartmentRow[];
  leavers: TurnoverLeaver<T>[];
  leaverCount: number;
};

const MONTH_MS = (365.2425 / 12) * 86_400_000;

function workedDuring<T extends string>(person: TurnoverPerson<T>, start: number, end: number) {
  return person.hire < end && (person.left === null || person.left >= start);
}

function movement<T extends string>(people: TurnoverPerson<T>[], start: number, end: number) {
  let hired = 0;
  let left = 0;
  let worked = 0;
  for (const person of people) {
    if (person.hire >= start && person.hire < end) hired += 1;
    if (person.left !== null && person.left >= start && person.left < end) left += 1;
    if (workedDuring(person, start, end)) worked += 1;
  }
  return {
    hired,
    left,
    worked,
    turnoverRate: worked > 0 ? (left / worked) * 100 : null,
  };
}

/**
 * Turnover is people who left divided by everyone employed at any point in the period.
 * Headcount and tenure describe who is employed at `now`, including people on leave.
 */
export function summarizeStaffTurnover<T extends string>(
  people: TurnoverPerson<T>[],
  start: number,
  end: number,
  now: number,
): TurnoverSummary<T> {
  const totals = movement(people, start, end);
  let headcount = 0;
  let onLeave = 0;
  let tenureMs = 0;
  for (const person of people) {
    if (!person.current) continue;
    headcount += 1;
    if (person.onLeave) onLeave += 1;
    tenureMs += Math.max(0, now - person.hire);
  }

  const departments: TurnoverDepartmentRow[] = [];
  for (const department of TURNOVER_DEPARTMENTS) {
    const group = people.filter((person) => person.department === department);
    if (group.length === 0) continue;
    const stats = movement(group, start, end);
    const current = group.filter((person) => person.current).length;
    if (current === 0 && stats.hired === 0 && stats.left === 0) continue;
    departments.push({
      department,
      label: TURNOVER_DEPARTMENT_LABELS[department],
      headcount: current,
      hired: stats.hired,
      left: stats.left,
      turnoverRate: stats.turnoverRate,
    });
  }

  const leavers = people
    .filter((person) => person.left !== null && person.left >= start && person.left < end)
    .sort((a, b) => (b.left ?? 0) - (a.left ?? 0));

  return {
    headcount,
    onLeave,
    hired: totals.hired,
    left: totals.left,
    worked: totals.worked,
    turnoverRate: totals.turnoverRate,
    averageTenureMonths: headcount > 0 ? tenureMs / headcount / MONTH_MS : null,
    departments,
    leavers: leavers.slice(0, LEAVER_LIMIT).map((person) => ({
      id: person.id,
      name: person.name,
      role: person.role,
      departmentLabel: TURNOVER_DEPARTMENT_LABELS[person.department],
      leftAt: person.left ?? start,
    })),
    leaverCount: leavers.length,
  };
}
