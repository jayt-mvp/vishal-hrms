import { WEEKDAYS, type Weekday } from './masters.ts';
import { parseIsoDate } from './validators.ts';

/**
 * Shifts (from "VE & VEPL – Sitewise Timings Rev00"). A site can have several shifts
 * (General / Night, Male / Female …). Each shift has tags, a fixed break, and timings per
 * weekday. Timing revisions are dated (effectiveFrom) so a new revision never changes past
 * attendance. Night shifts may end the next morning (out < in).
 */

export interface ShiftDay {
  /** HH:MM */
  in: string;
  /** HH:MM – earlier than `in` means the next day (night shift) */
  out: string;
}

export interface ShiftVersion {
  /** YYYY-MM-DD */
  effectiveFrom: string;
  /** null = weekly off */
  days: Record<Weekday, ShiftDay | null>;
  /** Break taken inside the shift. Not deducted: working time is the full In–Out span (12 h for 08:30–20:30). null = no break */
  breakMinutes: number | null;
  note: string;
}

export interface Shift {
  id: string;
  siteCode: string;
  name: string;
  /** e.g. DAY, NIGHT, GENERAL, MALE, FEMALE, or anything else */
  tags: string[];
  /** Oldest first */
  versions: ShiftVersion[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export const SUGGESTED_SHIFT_TAGS = ['GENERAL', 'DAY', 'NIGHT', 'MALE', 'FEMALE'] as const;
/** When a site's shifts carry these tags, the employee's gender alone picks the shift. */
export const GENDER_SHIFT_TAGS = { MALE: 'MALE', FEMALE: 'FEMALE' } as const;
export const DEFAULT_BREAK_MINUTES = 30;

export const WEEKDAY_SHORT: Record<Weekday, string> = { SUN: 'Sun', MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat' };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** In → Out in minutes; an Out earlier than In runs into the next day. */
export function spanMinutes(d: ShiftDay): number {
  const a = minutes(d.in);
  const b = minutes(d.out);
  return b > a ? b - a : b + 1440 - a;
}
export const isOvernight = (d: ShiftDay) => minutes(d.out) <= minutes(d.in);
/** Working time counted for attendance: the full In → Out span, break included (decided 02 Dec 2026). */
export const workingMinutes = (d: ShiftDay) => spanMinutes(d);
export const fmtHours = (mins: number) => `${Math.floor(mins / 60)}${mins % 60 ? `.${String(Math.round(((mins % 60) / 60) * 100)).replace(/0$/, '')}` : ''} h`;

/** The timing revision in force on a date (latest effectiveFrom on or before it). */
export function versionOn(shift: Pick<Shift, 'versions'>, date: string): ShiftVersion | null {
  return [...shift.versions].filter((v) => v.effectiveFrom <= date).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null;
}

const weekdayOf = (date: string): Weekday => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];

/** Timing for a calendar date: null = weekly off, undefined = no revision in force yet. */
export function timingOn(shift: Pick<Shift, 'versions'>, date: string): (ShiftDay & { breakMinutes: number; workingMinutes: number; overnight: boolean }) | null | undefined {
  const v = versionOn(shift, date);
  if (!v) return undefined;
  const d = v.days[weekdayOf(date)];
  if (!d) return null;
  const brk = v.breakMinutes ?? 0;
  return { ...d, breakMinutes: brk, workingMinutes: workingMinutes(d), overnight: isOvernight(d) };
}

/** "Mon–Sat 08:30–19:30 · Sun off" – groups weekdays with the same timing. */
export function describeVersion(v: ShiftVersion): string {
  const order: Weekday[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
  const parts: string[] = [];
  let i = 0;
  while (i < order.length) {
    const d = v.days[order[i]];
    const key = d ? `${d.in}–${d.out}` : 'off';
    let j = i;
    while (j + 1 < order.length) {
      const n = v.days[order[j + 1]];
      if ((n ? `${n.in}–${n.out}` : 'off') !== key) break;
      j++;
    }
    const days = i === j ? WEEKDAY_SHORT[order[i]] : `${WEEKDAY_SHORT[order[i]]}–${WEEKDAY_SHORT[order[j]]}`;
    parts.push(`${days} ${key}`);
    i = j + 1;
  }
  return parts.join(' · ');
}

/** Same timing on the given days, the rest off. */
export function uniformDays(timing: ShiftDay, off: readonly Weekday[] = ['SUN']): Record<Weekday, ShiftDay | null> {
  return Object.fromEntries(WEEKDAYS.map((w) => [w, off.includes(w) ? null : { ...timing }])) as Record<Weekday, ShiftDay | null>;
}

export const normalizeTag = (t: string) => t.trim().toUpperCase().replace(/\s+/g, '_').slice(0, 20);

type Raw = Record<string, unknown>;

export function validateShiftVersion(raw: unknown): { value: ShiftVersion | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const r = (raw && typeof raw === 'object' ? raw : {}) as Raw;
  const effectiveFrom = String(r.effectiveFrom ?? '');
  if (!parseIsoDate(effectiveFrom)) errors.effectiveFrom = 'Pick the date these timings apply from';
  const breakMinutes = r.breakMinutes === undefined || r.breakMinutes === '' ? DEFAULT_BREAK_MINUTES : Number(r.breakMinutes);
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 180) errors.breakMinutes = 'Break: 0–180 minutes';
  const daysRaw = (r.days && typeof r.days === 'object' ? r.days : {}) as Raw;
  const days = {} as Record<Weekday, ShiftDay | null>;
  for (const w of WEEKDAYS) {
    const d = daysRaw[w] as Raw | null | undefined;
    if (!d) {
      days[w] = null;
      continue;
    }
    const tin = String(d.in ?? '');
    const tout = String(d.out ?? '');
    if (!TIME_RE.test(tin) || !TIME_RE.test(tout)) {
      errors[`days.${w}`] = `${WEEKDAY_SHORT[w]}: use HH:MM for in and out`;
      continue;
    }
    if (tin === tout) {
      errors[`days.${w}`] = `${WEEKDAY_SHORT[w]}: in and out cannot be the same`;
      continue;
    }
    days[w] = { in: tin, out: tout };
    if (workingMinutes(days[w]!) < 60) errors[`days.${w}`] = `${WEEKDAY_SHORT[w]}: shift is shorter than 1 hour`;
    else if (!errors.breakMinutes && breakMinutes >= workingMinutes(days[w]!)) errors[`days.${w}`] = `${WEEKDAY_SHORT[w]}: break is as long as the shift`;
  }
  if (!WEEKDAYS.some((w) => days[w])) errors.days = 'At least one working day';
  const note = String(r.note ?? '').trim().slice(0, 200);
  return { value: Object.keys(errors).length ? null : { effectiveFrom, days, breakMinutes, note }, errors };
}

/** Name, site and tags. Timings are validated per version. */
export function validateShift(raw: Raw, partial = false): { value: Partial<Shift>; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const value: Partial<Shift> = {};
  if (!partial || raw.siteCode !== undefined) {
    const s = String(raw.siteCode ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(s)) errors.siteCode = 'Choose a site';
    else value.siteCode = s;
  }
  if (!partial || raw.name !== undefined) {
    const n = String(raw.name ?? '').trim().replace(/\s+/g, ' ');
    if (n.length < 2 || n.length > 40) errors.name = 'Shift name: 2–40 characters';
    else value.name = n;
  }
  if (!partial || raw.tags !== undefined) {
    const tags = Array.isArray(raw.tags) ? [...new Set(raw.tags.map((t) => normalizeTag(String(t))).filter(Boolean))] : [];
    if (tags.length > 8) errors.tags = 'At most 8 tags';
    else value.tags = tags;
  }
  if (raw.active !== undefined) value.active = Boolean(raw.active);
  else if (!partial) value.active = true;
  return { value, errors };
}

/** Male/Female shifts of a site, if the site splits by gender. */
export function genderShifts<T extends Pick<Shift, 'tags' | 'active'>>(siteShifts: readonly T[]): { MALE?: T; FEMALE?: T } | null {
  const active = siteShifts.filter((s) => s.active);
  const MALE = active.find((s) => s.tags.includes(GENDER_SHIFT_TAGS.MALE));
  const FEMALE = active.find((s) => s.tags.includes(GENDER_SHIFT_TAGS.FEMALE));
  return MALE || FEMALE ? { MALE, FEMALE } : null;
}

/** Excel stores times as a fraction of a day (0.354166… = 08:30). */
export function excelTime(v: unknown): string | null {
  if (typeof v === 'string' && TIME_RE.test(v.trim().padStart(5, '0'))) return v.trim().padStart(5, '0');
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < 0 || n >= 1.0001) {
    if (v instanceof Date) return `${String(v.getUTCHours()).padStart(2, '0')}:${String(v.getUTCMinutes()).padStart(2, '0')}`;
    return null;
  }
  const total = Math.round(n * 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
