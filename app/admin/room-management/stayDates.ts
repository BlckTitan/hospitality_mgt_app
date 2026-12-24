const DAY_MS = 24 * 60 * 60 * 1000;

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function dateKeyInTimeZone(timestamp: number, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(timestamp));
    const year = parts.find((part) => part.type === "year")?.value;
    const month = parts.find((part) => part.type === "month")?.value;
    const day = parts.find((part) => part.type === "day")?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // Invalid timezone falls through to UTC.
  }
  const date = new Date(timestamp);
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/**
 * Overnight date inputs use the stay calendar day.
 * UTC midnight is the date the desk picked. A 12:00 checkout uses the property-local date.
 */
export function overnightDateInputValue(timestamp: number, timeZone?: string): string {
  if (!Number.isFinite(timestamp)) return "";
  if (timestamp % DAY_MS === 0) return new Date(timestamp).toISOString().slice(0, 10);
  return dateKeyInTimeZone(timestamp, timeZone || "UTC");
}

/** Short-stay start times use the browser local clock for datetime-local inputs. */
export function shortStayDateTimeInputValue(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Nights between date-input values. Checkout morning is not an extra night. */
export function nightsBetweenDateInputs(checkIn: string, checkOut: string): number {
  const start = checkIn.slice(0, 10);
  const end = checkOut.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 0;
  const [y1, m1, d1] = start.split("-").map(Number);
  const [y2, m2, d2] = end.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY_MS);
}

export function formatPropertyWhen(
  timestamp: number,
  timeZone: string | undefined,
  withTime: boolean,
): string {
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  };
  if (timeZone) options.timeZone = timeZone;
  try {
    return new Intl.DateTimeFormat(undefined, options).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleDateString();
  }
}
