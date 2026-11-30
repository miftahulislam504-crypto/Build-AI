// Channel controls: pause, weekly schedule, night rule for reminders, and validation of what the
// owner sends from the app. Pure functions, no database, so they are easy to test.
import { DHAKA_OFFSET_MS } from "../ai/config.ts";

export interface ScheduleWindow {
  /** 0 = Sunday ... 6 = Saturday (Asia/Dhaka calendar day). */
  day: number;
  from: string;
  to: string;
}

export interface PauseState {
  paused: boolean;
  pauseUntil: string | null;
}

export type PauseOption = "1h" | "3h" | "today" | "until_resumed" | "resume";

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutesOfDay(hhmm: string): number {
  const match = HHMM.exec(hhmm);
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Local (Asia/Dhaka) weekday, minutes since midnight and hour for a moment in time. */
export function dhakaParts(now: Date): { weekday: number; minutes: number; hour: number } {
  const local = new Date(now.getTime() + DHAKA_OFFSET_MS);
  return { weekday: local.getUTCDay(), minutes: local.getUTCHours() * 60 + local.getUTCMinutes(), hour: local.getUTCHours() };
}

export function isPaused(state: PauseState, now: Date): boolean {
  if (state.paused) return true;
  return state.pauseUntil !== null && new Date(state.pauseUntil).getTime() > now.getTime();
}

/** Null schedule means always on. An empty list is rejected by validation, so it never reaches here. */
export function isWithinSchedule(schedule: ScheduleWindow[] | null, now: Date): boolean {
  if (schedule === null || schedule.length === 0) return true;
  const { weekday, minutes } = dhakaParts(now);
  return schedule.some((w) => w.day === weekday && minutesOfDay(w.from) <= minutes && minutes < minutesOfDay(w.to));
}

/** Night hours for reminders: from startHour (inclusive) to endHour (exclusive), wrapping midnight. */
export function isNight(now: Date, startHour: number, endHour: number): boolean {
  const { hour } = dhakaParts(now);
  if (startHour === endHour) return false;
  return startHour > endHour ? hour >= startHour || hour < endHour : hour >= startHour && hour < endHour;
}

/** The next midnight in Asia/Dhaka, as an ISO time. "Pause for today" lasts until then. */
export function endOfDhakaDay(now: Date): string {
  const local = new Date(now.getTime() + DHAKA_OFFSET_MS);
  const nextMidnightLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1);
  return new Date(nextMidnightLocal - DHAKA_OFFSET_MS).toISOString();
}

export function pauseFromOption(option: PauseOption, now: Date): PauseState {
  switch (option) {
    case "1h":
      return { paused: false, pauseUntil: new Date(now.getTime() + 3600_000).toISOString() };
    case "3h":
      return { paused: false, pauseUntil: new Date(now.getTime() + 3 * 3600_000).toISOString() };
    case "today":
      return { paused: false, pauseUntil: endOfDhakaDay(now) };
    case "until_resumed":
      return { paused: true, pauseUntil: null };
    case "resume":
      return { paused: false, pauseUntil: null };
  }
}

const PAUSE_OPTIONS: readonly string[] = ["1h", "3h", "today", "until_resumed", "resume"];

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function validateSchedule(input: unknown): ValidationResult<ScheduleWindow[] | null> {
  if (input === null) return { ok: true, value: null };
  if (!Array.isArray(input)) return { ok: false, error: "The schedule must be a list of time windows." };
  if (input.length === 0) return { ok: false, error: "Add at least one time window, or turn the schedule off." };
  if (input.length > 28) return { ok: false, error: "Too many time windows." };
  const out: ScheduleWindow[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return { ok: false, error: "Each time window needs a day, a start and an end." };
    const w = raw as Record<string, unknown>;
    const day = w.day;
    const from = w.from;
    const to = w.to;
    if (typeof day !== "number" || !Number.isInteger(day) || day < 0 || day > 6) return { ok: false, error: "A day must be 0 (Sunday) to 6 (Saturday)." };
    if (typeof from !== "string" || typeof to !== "string" || !HHMM.test(from) || !HHMM.test(to)) {
      return { ok: false, error: "Times must look like 09:00." };
    }
    if (minutesOfDay(from) >= minutesOfDay(to)) {
      return { ok: false, error: "A window must end after it starts. For a window past midnight, use two windows." };
    }
    out.push({ day, from, to });
  }
  return { ok: true, value: out };
}

/** What the app may change on a channel, already checked. Keys are database column names. */
export interface ChannelSettingsPatch {
  paused?: boolean;
  pause_until?: string | null;
  schedule?: ScheduleWindow[] | null;
  silence_minutes?: number;
  reminder_delay_minutes?: number | null;
  /** WhatsApp only. */
  wa_mode?: "ads_only" | "ads_and_direct";
}

export function parseSettingsPatch(body: Record<string, unknown>, now: Date): ValidationResult<ChannelSettingsPatch> {
  const patch: ChannelSettingsPatch = {};

  if (body.pause !== undefined) {
    if (typeof body.pause !== "string" || !PAUSE_OPTIONS.includes(body.pause)) {
      return { ok: false, error: "Unknown pause option." };
    }
    const state = pauseFromOption(body.pause as PauseOption, now);
    patch.paused = state.paused;
    patch.pause_until = state.pauseUntil;
  }

  if (body.schedule !== undefined) {
    const result = validateSchedule(body.schedule);
    if (!result.ok) return result;
    patch.schedule = result.value;
  }

  if (body.silence_minutes !== undefined) {
    const v = body.silence_minutes;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 1440) {
      return { ok: false, error: "Silence time must be between 1 minute and 24 hours." };
    }
    patch.silence_minutes = v;
  }

  if (body.reminder_delay_minutes !== undefined) {
    const v = body.reminder_delay_minutes;
    if (v === null) {
      patch.reminder_delay_minutes = null;
    } else if (typeof v !== "number" || !Number.isInteger(v) || v < 15 || v > 720) {
      return { ok: false, error: "The reminder delay must be between 15 minutes and 12 hours." };
    } else {
      patch.reminder_delay_minutes = v;
    }
  }

  if (body.wa_mode !== undefined) {
    if (body.wa_mode !== "ads_only" && body.wa_mode !== "ads_and_direct") {
      return { ok: false, error: "Unknown WhatsApp mode." };
    }
    patch.wa_mode = body.wa_mode;
  }

  if (Object.keys(patch).length === 0) return { ok: false, error: "Nothing to change." };
  return { ok: true, value: patch };
}

/** Why the AI is not answering on a channel right now, or null when it is on. */
export function channelBlockReason(
  channel: { status: string; paused: boolean; pauseUntil: string | null; schedule: ScheduleWindow[] | null },
  now: Date,
): "not_connected" | "paused" | "outside_schedule" | null {
  if (channel.status !== "connected") return "not_connected";
  if (isPaused(channel, now)) return "paused";
  if (!isWithinSchedule(channel.schedule, now)) return "outside_schedule";
  return null;
}
