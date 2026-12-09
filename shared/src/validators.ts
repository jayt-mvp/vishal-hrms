import { MAX_AGE, MIN_AGE } from './constants.ts';

// ---- Aadhaar: 12 digits, first digit 2-9, Verhoeff checksum ----
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function verhoeffValid(num: string): boolean {
  let c = 0;
  const digits = num.split('').reverse().map(Number);
  for (let i = 0; i < digits.length; i++) c = D[c][P[i % 8][digits[i]]];
  return c === 0;
}

export const normalizeDigits = (v: string) => v.replace(/[\s-]/g, '');

export function isValidAadhaar(v: string): boolean {
  const n = normalizeDigits(v);
  return /^[2-9]\d{11}$/.test(n) && verhoeffValid(n);
}

export function maskAadhaar(v: string): string {
  const n = normalizeDigits(v);
  return `XXXX XXXX ${n.slice(-4)}`;
}

// ---- PAN: AAAAA9999A; 4th char = holder type (P = individual) ----
export const normalizePan = (v: string) => v.trim().toUpperCase();
export function isValidPan(v: string): boolean {
  return /^[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]$/.test(normalizePan(v));
}
export const isIndividualPan = (v: string) => isValidPan(v) && normalizePan(v)[3] === 'P';

/** PAN 4th character → holder type (Income Tax Department). Only P (individual) is an employee's PAN. */
export const PAN_HOLDER_TYPES: Record<string, string> = {
  P: 'Individual',
  C: 'Company',
  H: 'Hindu Undivided Family (HUF)',
  F: 'Firm / LLP',
  A: 'Association of Persons (AOP)',
  T: 'Trust',
  B: 'Body of Individuals (BOI)',
  L: 'Local Authority',
  J: 'Artificial Juridical Person',
  G: 'Government Agency',
};

const PAN_SHAPE = 'AAAAA9999A';
const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

/**
 * What is wrong with an employee's PAN, or null when it is a valid individual PAN.
 * `partial`: the value is still being typed – a short value that fits so far is not an error.
 * Checked position by position (AAAAA9999A) so the message names the character at fault;
 * the 4th character must be P (Individual) – any other holder type is named in the error.
 */
export function employeePanProblem(v: string, partial = false): string | null {
  const s = normalizePan(v).replace(/\s/g, '');
  if (!s) return null;
  if (s.length > 10) return `PAN has 10 characters – this has ${s.length}`;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const letter = PAN_SHAPE[i] === 'A';
    if (letter ? !/[A-Z]/.test(c) : !/\d/.test(c)) {
      const where = i < 5 ? 'The first 5 characters are letters' : i < 9 ? 'Characters 6–9 are digits' : 'The last character is a letter';
      return `${where} (format ABCPE1234F) – the ${ORDINAL[i]} character “${c}” is not a ${letter ? 'letter' : 'digit'}`;
    }
    if (i === 3 && c !== 'P') {
      const type = PAN_HOLDER_TYPES[c];
      return type
        ? `This is a ${type} PAN (4th letter ${c}) – enter the employee's personal PAN, whose 4th letter is P`
        : `“${c}” is not a valid PAN holder type – an employee's personal PAN has P as the 4th letter`;
    }
  }
  if (s.length < 10) return partial ? null : `PAN has 10 characters (${s.length} entered)`;
  return null;
}

// ---- Passport (India): A1234567 – 1 letter, then 7 digits ----
export const PASSPORT_RE = /^[A-Z][0-9]{7}$/;
export const normalizePassport = (v: string) => v.toUpperCase().replace(/\s/g, '');
export const isValidPassport = (v: string) => PASSPORT_RE.test(normalizePassport(v));

/**
 * What is wrong with an Indian passport number, or null when it fits (A1234567).
 * `partial`: still being typed – a short value that fits so far is not an error.
 * Checked position by position so the message names the character at fault.
 */
export function passportProblem(v: string, partial = false): string | null {
  const s = normalizePassport(v);
  if (!s) return null;
  if (s.length > 8) return `Passport number has 8 characters – this has ${s.length}`;
  if (!/[A-Z]/.test(s[0])) return `Passport number starts with a letter (format A1234567) – “${s[0]}” is not a letter`;
  for (let i = 1; i < s.length; i++) {
    if (!/\d/.test(s[i])) return `After the first letter come 7 digits (format A1234567) – the ${ORDINAL[i]} character “${s[i]}” is not a digit`;
  }
  if (s.length < 8) return partial ? null : `Passport number has 8 characters – 1 letter and 7 digits (${s.length} entered)`;
  return null;
}

// ---- Bank ----
export const normalizeIfsc = (v: string) => v.trim().toUpperCase();
export const isValidIfsc = (v: string) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(normalizeIfsc(v));
export const isValidAccountNumber = (v: string) => /^\d{9,18}$/.test(normalizeDigits(v));
export function maskAccount(v: string): string {
  const n = normalizeDigits(v);
  return `${'X'.repeat(Math.max(0, n.length - 4))}${n.slice(-4)}`;
}

// ---- Mobile (India) ----
export function normalizeMobile(v: string): string {
  return normalizeDigits(v).replace(/^(\+?91|0)(?=\d{10}$)/, '');
}
export const isValidMobile = (v: string) => /^[6-9]\d{9}$/.test(normalizeMobile(v));

// ---- Dates / age ----
/** Parses YYYY-MM-DD as a calendar date (no timezone shift). */
export function parseIsoDate(v: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

/** Completed years between dob and onDate (both YYYY-MM-DD). */
export function ageOn(dob: string, onDate: string): number | null {
  const a = parseIsoDate(dob), b = parseIsoDate(onDate);
  if (!a || !b) return null;
  let age = b.y - a.y;
  if (b.m < a.m || (b.m === a.m && b.d < a.d)) age--;
  return age;
}

/** VE/HR/01 §5: block registration below 18 or above 60 (raised from 58 on 04 Dec 2026). */
export function checkAgeAllowed(dob: string, onDate: string): { ok: boolean; age: number | null; reason?: string } {
  const age = ageOn(dob, onDate);
  if (age === null) return { ok: false, age, reason: 'Invalid date of birth' };
  if (age < MIN_AGE) return { ok: false, age, reason: `Age ${age} is below ${MIN_AGE}` };
  if (age > MAX_AGE) return { ok: false, age, reason: `Age ${age} is above ${MAX_AGE}` };
  return { ok: true, age };
}
