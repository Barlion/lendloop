import { ConvexError } from "convex/values";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Return Nairobi's current calendar day as UTC midnight. */
export function todayUtcMidnightInNairobi(now = Date.now()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: "year" | "month" | "day") => {
    const value = parts.find((item) => item.type === type)?.value;
    if (!value) throw new Error(`Missing ${type} from Nairobi date`);
    return Number(value);
  };
  return Date.UTC(part("year"), part("month") - 1, part("day"));
}

export function isUtcCalendarDay(value: number): boolean {
  return Number.isSafeInteger(value) && value % DAY_MS === 0;
}

/** Client-supplied days are only cache keys; they must match server time. */
export function requireCurrentNairobiDay(value: number): number {
  if (!isUtcCalendarDay(value) || value !== todayUtcMidnightInNairobi()) {
    throw new ConvexError("Availability date must be Nairobi today");
  }
  return value;
}
