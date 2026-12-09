import { DEFAULT_UIN_DIGITS, DEFAULT_UIN_PREFIX } from './constants.ts';
import { SKILL_LEVELS, type SkillLevel } from './masters.ts';
import { formatUin } from './uin.ts';
import { parseIsoDate } from './validators.ts';

type Raw = Record<string, unknown>;
export type SettingErrors = Record<string, string>;

// ---------------- Serial number (plan.md 1.2, 2.1a) ----------------

/** An employee-number series: each company has its own (companies.ts, 09 Dec 2026 – was one for the whole group). */
export interface SerialState {
  prefix: string;
  digits: number;
  /** Last number already in use. The next approval gets last + 1. */
  last: number;
  /** Numbers issued by this system. Once > 0, prefix and digits are fixed. */
  issuedCount: number;
  version: number;
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_SERIAL: SerialState = {
  prefix: DEFAULT_UIN_PREFIX,
  digits: DEFAULT_UIN_DIGITS,
  last: 0,
  issuedCount: 0,
  version: 0,
  updatedAt: '',
  updatedBy: '',
};

export const nextUin = (s: Pick<SerialState, 'prefix' | 'digits' | 'last'>) => formatUin(s.last + 1, { prefix: s.prefix, digits: s.digits });

export interface SerialChange {
  prefix?: string;
  digits?: number;
  last?: number;
  reason: string;
}

/** Forward-only rules: the counter may never move back, and the format is fixed once numbers are issued. */
export function validateSerialChange(cur: SerialState, raw: Raw): { value: SerialChange; errors: SettingErrors } {
  const errors: SettingErrors = {};
  const value: SerialChange = { reason: String(raw.reason ?? '').trim() };
  if (!value.reason) errors.reason = 'Give a reason – it goes into the audit trail';

  if (raw.prefix !== undefined) {
    const p = String(raw.prefix).trim().toUpperCase();
    if (!/^[A-Z]{1,5}$/.test(p)) errors.prefix = 'Prefix: 1–5 capital letters';
    else if (p !== cur.prefix && cur.issuedCount > 0) errors.prefix = 'Prefix is fixed once numbers have been issued';
    else value.prefix = p;
  }
  if (raw.digits !== undefined) {
    const d = Number(raw.digits);
    if (!Number.isInteger(d) || d < 4 || d > 10) errors.digits = 'Digits: 4 to 10';
    else if (d < cur.digits && cur.issuedCount > 0) errors.digits = 'Digits can only be increased once numbers have been issued';
    else value.digits = d;
  }
  if (raw.last !== undefined) {
    const n = Number(raw.last);
    const digits = value.digits ?? cur.digits;
    if (!Number.isInteger(n) || n < 0) errors.last = 'Enter a whole number';
    else if (n < cur.last) errors.last = `The counter only moves forward – it is already at ${cur.last}`;
    else if (String(n + 1).length > digits) errors.last = `${digits} digits cannot hold the next number – increase digits first`;
    else value.last = n;
  }
  if (value.prefix === undefined && value.digits === undefined && value.last === undefined) errors.form = 'Nothing to change';
  return { value, errors };
}

// ---------------- Attendance rules (plan.md 2.5) – shift times come from each site ----------------

/**
 * Day result from the punches (plan.md 2.5b). A day with only an IN or only an OUT is always
 * SINGLE_PUNCH = "Pending (Single Punch)": no hours, no OT, and it goes through the same
 * correction as a missed punch (Site HR → HO HR final). Not a setting (HR rule 12).
 */
export const DAY_STATUS_LABELS = {
  PRESENT: 'Present',
  HALF_DAY: 'Half day',
  ABSENT: 'Absent',
  SINGLE_PUNCH: 'Pending (Single Punch)',
} as const;
export type DayStatus = keyof typeof DAY_STATUS_LABELS;
export const DAY_STATUS_CODES: Record<DayStatus, string> = { PRESENT: 'P', HALF_DAY: 'HD', ABSENT: 'A', SINGLE_PUNCH: 'SP' };

export interface AttendanceRules {
  /** Minutes after the shift's In time before a punch is late */
  graceMinutes: number;
  /** Minutes before the shift's Out time that still count as a full day */
  earlyLeaveMinutes: number;
  /** Worked hours (first IN → last OUT) below this = Half day (HR rule 15: 4.5 h) */
  halfDayBelowHours: number;
  /** Worked hours below this = Absent (HR rule 15: 2 h). Must be lower than the half-day limit. */
  absentBelowHours: number;
  /** Time after the shift's Out time shorter than this is not overtime */
  minOtMinutes: number;
  /** Late marks in a month that cost half a day (0 = never) */
  lateMarksPerHalfDay: number;
  updatedAt: string;
  updatedBy: string;
}

/**
 * Late, early leave and overtime follow each shift's own In/Out (Shifts). Half day and absent
 * go by hours worked: < 4.5 h = Half day, < 2 h = Absent (plan.md 2.5b rule 15).
 */
export const DEFAULT_ATTENDANCE_RULES: AttendanceRules = {
  graceMinutes: 15,
  earlyLeaveMinutes: 15,
  halfDayBelowHours: 4.5,
  absentBelowHours: 2,
  minOtMinutes: 30,
  lateMarksPerHalfDay: 3,
  updatedAt: '',
  updatedBy: '',
};

function num(raw: Raw, k: string, label: string, min: number, max: number, errors: SettingErrors, step = 0.5): number | undefined {
  const v = Number(raw[k]);
  if (raw[k] === '' || raw[k] === undefined || !Number.isFinite(v)) return void (errors[k] = `${label} is required`);
  if (v < min || v > max) return void (errors[k] = `${label}: ${min} to ${max}`);
  if (Math.round(v / step) * step !== v) return void (errors[k] = `${label}: steps of ${step}`);
  return v;
}

/**
 * The day's status from its punches: only IN or only OUT → SINGLE_PUNCH (pending correction);
 * no punch → ABSENT; otherwise by hours worked (see dayStatusByHours).
 */
export function dayStatusFromPunches(
  p: { firstIn: string | null; lastOut: string | null; workedMinutes: number },
  rules: Pick<AttendanceRules, 'halfDayBelowHours' | 'absentBelowHours'>,
): DayStatus {
  if (!p.firstIn && !p.lastOut) return 'ABSENT';
  if (!p.firstIn || !p.lastOut) return 'SINGLE_PUNCH';
  return dayStatusByHours(p.workedMinutes, rules);
}

/** 'Present' | 'Half day' | 'Absent' from hours worked (first IN → last OUT, break not deducted). */
export function dayStatusByHours(workedMinutes: number, rules: Pick<AttendanceRules, 'halfDayBelowHours' | 'absentBelowHours'>): 'PRESENT' | 'HALF_DAY' | 'ABSENT' {
  if (workedMinutes < rules.absentBelowHours * 60) return 'ABSENT';
  if (workedMinutes < rules.halfDayBelowHours * 60) return 'HALF_DAY';
  return 'PRESENT';
}

export function validateAttendanceRules(raw: Raw): { value: Omit<AttendanceRules, 'updatedAt' | 'updatedBy'>; errors: SettingErrors } {
  const e: SettingErrors = {};
  const value = {
    graceMinutes: num(raw, 'graceMinutes', 'Grace minutes', 0, 120, e, 1),
    earlyLeaveMinutes: num(raw, 'earlyLeaveMinutes', 'Early leave minutes', 0, 120, e, 1),
    halfDayBelowHours: num(raw, 'halfDayBelowHours', 'Half day below', 0.5, 24, e, 0.25),
    absentBelowHours: num(raw, 'absentBelowHours', 'Absent below', 0, 24, e, 0.25),
    minOtMinutes: num(raw, 'minOtMinutes', 'Minimum OT minutes', 0, 240, e, 1),
    lateMarksPerHalfDay: num(raw, 'lateMarksPerHalfDay', 'Late marks per half day', 0, 31, e, 1),
  };
  if (value.halfDayBelowHours !== undefined && value.absentBelowHours !== undefined && value.absentBelowHours >= value.halfDayBelowHours) {
    e.absentBelowHours = 'Must be less than the half-day limit';
  }
  return { value: value as Omit<AttendanceRules, 'updatedAt' | 'updatedBy'>, errors: e };
}

// ---------------- Statutory rates (plan.md 2.6) – effective-dated, history never rewritten ----------------

export interface PtSlab {
  /** Monthly gross from (inclusive), ₹ */
  from: number;
  /** Monthly gross up to (inclusive), ₹; null = no upper limit */
  to: number | null;
  /** PT per month, ₹ */
  amount: number;
}

export interface StatutoryRates {
  /** YYYY-MM-DD – applies to pay periods starting on or after this date */
  effectiveFrom: string;
  pf: { employeePct: number; employerPct: number; wageCeiling: number; capAtCeiling: boolean };
  esic: { employeePct: number; employerPct: number; grossCeiling: number };
  /** Gujarat professional tax */
  pt: { slabs: PtSlab[] };
  /** Gujarat labour welfare fund, deducted in the listed months */
  lwf: { employee: number; employer: number; months: number[] };
  /** Gujarat minimum daily wage per skill level, ₹; null = not entered yet */
  minWages: Record<SkillLevel, number | null>;
  /** OT pay = hourly rate × this (Factories Act: 2) */
  otMultiplier: number;
  note: string;
  createdAt: string;
  createdBy: string;
}

/** Starting values from plan.md 2.6. Minimum wages must be entered from the current Gujarat notification. */
export const DEFAULT_STATUTORY: Omit<StatutoryRates, 'effectiveFrom' | 'createdAt' | 'createdBy'> = {
  pf: { employeePct: 12, employerPct: 12, wageCeiling: 15000, capAtCeiling: true },
  esic: { employeePct: 0.75, employerPct: 3.25, grossCeiling: 21000 },
  pt: {
    slabs: [
      { from: 0, to: 11999, amount: 0 },
      { from: 12000, to: null, amount: 200 },
    ],
  },
  lwf: { employee: 6, employer: 12, months: [6, 12] },
  minWages: { UNSKILLED: null, SEMI_SKILLED: null, SKILLED: null, HIGHLY_SKILLED: null },
  otMultiplier: 2,
  note: '',
};

export function validateStatutory(raw: Raw): { value: Omit<StatutoryRates, 'createdAt' | 'createdBy'>; errors: SettingErrors } {
  const e: SettingErrors = {};
  const obj = (k: string) => (raw[k] && typeof raw[k] === 'object' ? (raw[k] as Raw) : {});
  const sub = (prefix: string) => {
    const se: SettingErrors = {};
    return {
      se,
      flush: () => Object.entries(se).forEach(([k, v]) => (e[`${prefix}.${k}`] = v)),
    };
  };

  const effectiveFrom = String(raw.effectiveFrom ?? '');
  if (!parseIsoDate(effectiveFrom)) e.effectiveFrom = 'Pick the date these rates apply from';

  const pfRaw = obj('pf');
  const pfE = sub('pf');
  const pf = {
    employeePct: num(pfRaw, 'employeePct', 'Employee %', 0, 50, pfE.se, 0.01) ?? 0,
    employerPct: num(pfRaw, 'employerPct', 'Employer %', 0, 50, pfE.se, 0.01) ?? 0,
    wageCeiling: num(pfRaw, 'wageCeiling', 'Wage ceiling', 0, 1_000_000, pfE.se, 1) ?? 0,
    capAtCeiling: Boolean(pfRaw.capAtCeiling),
  };
  pfE.flush();

  const esRaw = obj('esic');
  const esE = sub('esic');
  const esic = {
    employeePct: num(esRaw, 'employeePct', 'Employee %', 0, 20, esE.se, 0.01) ?? 0,
    employerPct: num(esRaw, 'employerPct', 'Employer %', 0, 20, esE.se, 0.01) ?? 0,
    grossCeiling: num(esRaw, 'grossCeiling', 'Gross ceiling', 0, 1_000_000, esE.se, 1) ?? 0,
  };
  esE.flush();

  const slabsRaw = Array.isArray(obj('pt').slabs) ? (obj('pt').slabs as Raw[]) : [];
  const slabs: PtSlab[] = slabsRaw.map((s) => ({
    from: Number(s.from),
    to: s.to === null || s.to === '' || s.to === undefined ? null : Number(s.to),
    amount: Number(s.amount),
  }));
  if (!slabs.length) e['pt.slabs'] = 'Add at least one PT slab';
  else {
    slabs.sort((a, b) => a.from - b.from);
    for (let i = 0; i < slabs.length; i++) {
      const s = slabs[i];
      if (![s.from, s.amount].every((x) => Number.isFinite(x) && x >= 0) || (s.to !== null && !(Number.isFinite(s.to) && s.to >= s.from))) {
        e['pt.slabs'] = `Slab ${i + 1}: check the amounts`;
        break;
      }
      if (i === 0 && s.from !== 0) e['pt.slabs'] = 'The first slab must start at ₹0';
      if (i > 0 && slabs[i - 1].to !== null && s.from !== slabs[i - 1].to! + 1) e['pt.slabs'] = `Slab ${i + 1} must start right after slab ${i}`;
      if (i < slabs.length - 1 && s.to === null) e['pt.slabs'] = 'Only the last slab can be open-ended';
    }
    if (!e['pt.slabs'] && slabs[slabs.length - 1].to !== null) e['pt.slabs'] = 'The last slab must have no upper limit';
  }

  const lwfRaw = obj('lwf');
  const lwfE = sub('lwf');
  const months = Array.isArray(lwfRaw.months) ? [...new Set((lwfRaw.months as unknown[]).map(Number))].sort((a, b) => a - b) : [];
  const lwf = {
    employee: num(lwfRaw, 'employee', 'Employee ₹', 0, 1000, lwfE.se, 1) ?? 0,
    employer: num(lwfRaw, 'employer', 'Employer ₹', 0, 1000, lwfE.se, 1) ?? 0,
    months,
  };
  if (months.some((m) => !Number.isInteger(m) || m < 1 || m > 12)) lwfE.se.months = 'Months must be 1–12';
  lwfE.flush();

  const mwRaw = obj('minWages');
  const minWages = {} as Record<SkillLevel, number | null>;
  for (const k of SKILL_LEVELS) {
    const v = mwRaw[k];
    if (v === null || v === undefined || v === '') minWages[k] = null;
    else if (!Number.isFinite(Number(v)) || Number(v) <= 0 || Number(v) > 10_000) e[`minWages.${k}`] = 'Daily wage in ₹';
    else minWages[k] = Math.round(Number(v) * 100) / 100;
  }

  const otMultiplier = num(raw, 'otMultiplier', 'OT multiplier', 1, 3, e, 0.25) ?? 2;
  const note = String(raw.note ?? '').trim().slice(0, 300);

  return { value: { effectiveFrom, pf, esic, pt: { slabs }, lwf, minWages, otMultiplier, note }, errors: e };
}

/** The version in force on a date: the latest effectiveFrom on or before it. */
export function ratesOn<T extends { effectiveFrom: string }>(versions: readonly T[], date: string): T | null {
  return [...versions].filter((v) => v.effectiveFrom <= date).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null;
}

/** PT for a monthly gross under the given slabs. */
export function ptFor(gross: number, slabs: readonly PtSlab[]): number {
  return slabs.find((s) => gross >= s.from && (s.to === null || gross <= s.to))?.amount ?? 0;
}
