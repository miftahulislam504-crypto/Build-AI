// Season-smart hooks (M10). The posts and hooks lean on what is happening in Bangladesh right now: Eid,
// Ramadan, Pohela Boishakh, winter and so on. The calendar is a table (content_seasons, the plan's
// config/season_calendar) so it can be changed without a new app or function.
//
// Islamic dates are worked out with the tabular Islamic calendar. The real date depends on the moon,
// so a day's difference is normal: each season has date_adjust_days (-1, 0 or +1) that the operator
// sets when the moon sighting is known (see supabase/optional/content_admin.sql).
// All dates are Bangladesh dates (UTC+6, no daylight saving).

export type SeasonKind = "fixed" | "hijri" | "range";

export interface SeasonRow {
  key: string;
  nameEn: string;
  nameBn: string;
  kind: SeasonKind;
  /** fixed: Gregorian month. hijri: Islamic month (1-12). range: Gregorian month it starts. */
  month: number;
  /** The matching day of the month. */
  day: number;
  /** range only: the Gregorian month and day it ends (may be earlier in the year than the start). */
  endMonth: number | null;
  endDay: number | null;
  /** fixed and hijri: how many days the occasion lasts, counting the first day. */
  durationDays: number;
  /** How many days before it starts that the season is already worth mentioning. */
  leadDays: number;
  /** -1, 0 or +1: moon sighting or local custom. */
  dateAdjustDays: number;
  hintEn: string;
  hintBn: string;
  active: boolean;
}

export interface ActiveSeason {
  key: string;
  nameEn: string;
  nameBn: string;
  kind: SeasonKind;
  phase: "now" | "upcoming";
  /** 0 while it is on. */
  daysUntil: number;
  hintEn: string;
  hintBn: string;
}

// --- day numbers ---------------------------------------------------------------------------------
// "Fixed" day numbers count days from 1 January of year 1 (Calendrical Calculations, R.D.).

const UNIX_EPOCH_FIXED = 719163;

export function fixedFromGregorian(year: number, month: number, day: number): number {
  return Math.round(Date.UTC(year, month - 1, day) / 86_400_000) + UNIX_EPOCH_FIXED;
}

export function gregorianFromFixed(fixed: number): { year: number; month: number; day: number } {
  const date = new Date((fixed - UNIX_EPOCH_FIXED) * 86_400_000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

const ISLAMIC_EPOCH = 227015; // 1 Muharram 1 AH (civil), as a fixed day number

export function fixedFromIslamic(year: number, month: number, day: number): number {
  return day + 29 * (month - 1) + Math.floor(month / 2) + 354 * (year - 1) + Math.floor((3 + 11 * year) / 30) + ISLAMIC_EPOCH - 1;
}

export function islamicFromFixed(fixed: number): { year: number; month: number; day: number } {
  const year = Math.floor((30 * (fixed - ISLAMIC_EPOCH) + 10646) / 10631);
  const priorDays = fixed - fixedFromIslamic(year, 1, 1);
  const month = Math.min(12, Math.ceil((priorDays - 29) / 29.5) + 1);
  const day = fixed - fixedFromIslamic(year, month, 1) + 1;
  return { year, month, day };
}

/** Today's date in Bangladesh as a day number. */
export function dhakaFixed(now: Date): number {
  const local = new Date(now.getTime() + 6 * 3_600_000);
  return fixedFromGregorian(local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate());
}

// --- which seasons are on --------------------------------------------------------------------------

interface Window {
  /** First day of the occasion (after the date adjustment). */
  start: number;
  end: number;
}

function occurrences(row: SeasonRow, today: number): Window[] {
  const adjust = row.dateAdjustDays;
  const greg = gregorianFromFixed(today);
  const out: Window[] = [];

  if (row.kind === "hijri") {
    const hijri = islamicFromFixed(today);
    for (const year of [hijri.year - 1, hijri.year, hijri.year + 1]) {
      const start = fixedFromIslamic(year, row.month, row.day) + adjust;
      out.push({ start, end: start + row.durationDays - 1 });
    }
  } else if (row.kind === "fixed") {
    for (const year of [greg.year - 1, greg.year, greg.year + 1]) {
      const start = fixedFromGregorian(year, row.month, row.day) + adjust;
      out.push({ start, end: start + row.durationDays - 1 });
    }
  } else if (row.endMonth !== null && row.endDay !== null) {
    for (const year of [greg.year - 1, greg.year, greg.year + 1]) {
      const start = fixedFromGregorian(year, row.month, row.day);
      const endYear = row.endMonth < row.month || (row.endMonth === row.month && row.endDay < row.day) ? year + 1 : year;
      out.push({ start, end: fixedFromGregorian(endYear, row.endMonth, row.endDay) });
    }
  }
  return out;
}

/** The seasons that are on or about to start, the most pressing first. */
export function activeSeasons(rows: SeasonRow[], now: Date, maxCount = 2): ActiveSeason[] {
  const today = dhakaFixed(now);
  const found: ActiveSeason[] = [];

  for (const row of rows) {
    if (!row.active) continue;
    let best: ActiveSeason | null = null;
    for (const window of occurrences(row, today)) {
      const opens = window.start - row.leadDays;
      if (today < opens || today > window.end) continue;
      const candidate: ActiveSeason = {
        key: row.key,
        nameEn: row.nameEn,
        nameBn: row.nameBn,
        kind: row.kind,
        phase: today >= window.start ? "now" : "upcoming",
        daysUntil: Math.max(0, window.start - today),
        hintEn: row.hintEn,
        hintBn: row.hintBn,
      };
      if (best === null || candidate.daysUntil < best.daysUntil) best = candidate;
    }
    if (best) found.push(best);
  }

  // Occasions (Eid, Pohela Boishakh) before the long seasons (winter, monsoon); then the nearest first.
  const rank = (s: ActiveSeason) => (s.kind === "range" ? 1 : 0);
  found.sort((a, b) => rank(a) - rank(b) || a.daysUntil - b.daysUntil || a.key.localeCompare(b.key));
  return found.slice(0, maxCount);
}
