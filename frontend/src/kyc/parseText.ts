import { isValidAadhaar, isValidIfsc, isValidPan, isValidPassport } from '@hrms/shared';
import { BANKS } from './ifscBanks.ts';

/** "15-08-1990", "15/08/1990" or "1990-08-15" → "1990-08-15" ('' if it is not a real date) */
export function toIsoDate(s: string): string {
  const t = s.trim();
  let y: number, m: number, d: number;
  let r = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t);
  if (r) [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t))) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else return '';
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 1900) return '';
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** "S/O: Ramesh Kumar" → "Ramesh Kumar"; plain "C/O" (guardian, landlord…) is not taken as the father. */
export function relativeFromCareOf(co: string): string {
  const r = /^\s*(S|D|W)\s*\/?\s*O\s*[:.,-]?\s*(.+)$/i.exec(co);
  return r ? tidyName(r[2]) : '';
}

const tidyName = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/[,.;:]+$/, '')
    .trim();


/**
 * Picks KYC fields out of the text Tesseract read from a photo (src/kyc/ocr.ts). OCR text is
 * noisy – Hindi lines come out as junk, O / 0, I / 1, S / 5 and B / 8 get mixed up – so every
 * value is checked (Aadhaar checksum, PAN and IFSC format) and anything unsure is left out
 * rather than guessed. Site HR confirms every value before it is used.
 */

export interface ReadFields {
  name?: string;
  fatherOrSpouseName?: string;
  dob?: string;
  gender?: 'MALE' | 'FEMALE' | 'OTHER';
  aadhaar?: string;
  /** last 4 Aadhaar digits when only a masked number ("XXXX XXXX 1234") is printed */
  aadhaarLast4?: string;
  permanentAddress?: string;
  pan?: string;
  bankAccount?: string;
  ifsc?: string;
  bankName?: string;
  accountHolderName?: string;
  /** when only the year of birth is printed (older Aadhaar cards) – not a field, shown as a note */
  yearOfBirth?: string;
  passportNumber?: string;
  medicalDate?: string;
  medicalExpiry?: string;
  policeDate?: string;
  policeExpiry?: string;
  /** from the nominee's Aadhaar card */
  nomineeName?: string;
  nomineeAadhaar?: string;
}

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/[|_~`"“”]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/** letters OCR commonly reads in place of digits */
const toDigits = (s: string) => s.replace(/[Oo]/g, '0').replace(/[Il|!]/g, '1').replace(/[S]/g, '5').replace(/[B]/g, '8').replace(/[Z]/g, '2');
/** digits OCR commonly reads in place of capital letters */
const toLetters = (s: string) => s.replace(/0/g, 'O').replace(/1/g, 'I').replace(/5/g, 'S').replace(/8/g, 'B').replace(/2/g, 'Z');

/** A plausible printed English name: letters, spaces, dots, apostrophes; no card words. */
const STOP = /\b(GOVERNMENT|GOVT|INDIA|INCOME|TAX|DEPARTMENT|PERMANENT|ACCOUNT|NUMBER|CARD|SIGNATURE|DOB|BIRTH|DATE|YEAR|MALE|FEMALE|AADHAAR|AADHAR|ENROL|ENROLMENT|VID|ADDRESS|FATHER|NAME|UNIQUE|IDENTIFICATION|AUTHORITY|ISSUE|DOWNLOAD|BANK|BRANCH|IFSC|PAY|BEARER|ORDER|RUPEES|VALID|PLEASE|SIGN|ABOVE|HELP|WWW|GOV)\b/i;
function asName(l: string): string | null {
  const t = l.replace(/^[^A-Za-z]+/, '').replace(/[^A-Za-z.]+$/, '').trim();
  if (!/^[A-Za-z][A-Za-z .']{1,58}[A-Za-z.]$/.test(t)) return null;
  if (STOP.test(t)) return null;
  const words = t.split(' ').filter(Boolean);
  // at least one real word (two letters or more); junk lines from Hindi text are short fragments
  if (!words.some((w) => w.replace(/\./g, '').length >= 3)) return null;
  return titleCase(t);
}
export const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s.'])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());

const DATE = /(\d{1,2})\s?[/\-.]\s?(\d{1,2})\s?[/\-.]\s?(\d{4})/;
function findDob(ls: string[]): { dob: string; index: number } | null {
  // a labelled date first, then any date on the card
  const order = [...ls.keys()].sort((a, b) => Number(/DOB|D\.O\.B|BIRTH|जन्म/i.test(ls[b])) - Number(/DOB|D\.O\.B|BIRTH|जन्म/i.test(ls[a])));
  for (const i of order) {
    const m = DATE.exec(toDigits(ls[i].replace(/[A-Za-z]+/g, (w) => (/^[OolISBZ]+$/.test(w) ? w : ' '))));
    const iso = m ? toIsoDate(`${m[1]}/${m[2]}/${m[3]}`) : '';
    if (iso) return { dob: iso, index: i };
  }
  return null;
}

/** MALE / FEMALE also when OCR reads L as I / 1 / | ("MAIE"), Hindi पुरुष / महिला, or "Gender: M" / "Sex: F". */
function findGender(text: string): ReadFields['gender'] {
  if (/\bF[EC]MA[LI1|]E\b|महिला|स्त्री/i.test(text)) return 'FEMALE';
  if (/\bMA[LI1|]E\b|पुरुष/i.test(text)) return 'MALE';
  if (/\bTRANSGENDER\b|ट्रांसजेंडर/i.test(text)) return 'OTHER';
  const m = /\b(?:gender|sex)\s*[:/\-.]?\s*([MFT])\b/i.exec(text);
  if (m) return m[1].toUpperCase() === 'M' ? 'MALE' : m[1].toUpperCase() === 'F' ? 'FEMALE' : 'OTHER';
  return undefined;
}

// ---------------------------------------------------------------- Aadhaar

export function parseAadhaarText(text: string): ReadFields {
  const out: ReadFields = {};
  const ls = lines(text);
  // 12 digits in groups of 4, not part of the 16-digit VID; the checksum decides
  for (const l of ls) {
    if (/\bVID\b/i.test(l)) continue;
    for (const m of l.matchAll(/(?<![\dA-Za-z])([\dOoIlSB]{4})\s?([\dOoIlSB]{4})\s?([\dOoIlSB]{4})(?!\s?[\dOoIlSB])/g)) {
      const d = toDigits(m[1] + m[2] + m[3]);
      if (/^\d{12}$/.test(d) && isValidAadhaar(d)) {
        out.aadhaar = d;
        break;
      }
    }
    if (out.aadhaar) break;
  }
  if (!out.aadhaar) {
    const masked = /[Xx*]{4}\s?[Xx*]{4}\s?(\d{4})\b/.exec(text);
    if (masked) out.aadhaarLast4 = masked[1];
  }
  const dob = findDob(ls);
  if (dob) {
    out.dob = dob.dob;
    // the English name is printed just above the date of birth (the Hindi name above that)
    for (let i = dob.index - 1; i >= Math.max(0, dob.index - 3); i--) {
      const n = asName(ls[i]);
      if (n) {
        out.name = n;
        break;
      }
    }
  }
  if (!dob) {
    // older cards print only "Year of Birth : 1985" – keep the name above it and say so
    const at = ls.findIndex((l) => /year\s*of\s*birth|\bY\.?O\.?B\b|जन्म\s*वर्ष/i.test(l));
    const y = at >= 0 ? /\b(19|20)\d{2}\b/.exec(toDigits(ls[at].replace(/[A-Za-z]+/g, ' ')))?.[0] : undefined;
    if (y) {
      out.yearOfBirth = y;
      for (let i = at - 1; i >= Math.max(0, at - 3); i--) {
        const n = asName(ls[i]);
        if (n) {
          out.name = n;
          break;
        }
      }
    }
  }
  out.gender = findGender(text);

  // back side / letter: "Address: S/O Suresh Kumar, 12 Shanti Nagar, …, Gujarat - 390016"
  const at = ls.findIndex((l) => /^address\b|\baddress\s*:/i.test(l));
  if (at >= 0) {
    const parts: string[] = [];
    for (let i = at; i < ls.length && i < at + 8; i++) {
      const l = i === at ? ls[i].replace(/^.*?address\s*:?\s*/i, '') : ls[i];
      if (!l) continue;
      parts.push(l);
      if (/\b\d{6}\b/.test(l)) break;
    }
    const joined = parts.join(', ').replace(/,\s*,/g, ',').replace(/\s+,/g, ',');
    const co = /\b([SDW])\s*\/\s*O\s*[:.]?\s*([A-Za-z .]+?)(?:,|$)/i.exec(joined);
    if (co) {
      const rel = relativeFromCareOf(`${co[1]}/O ${co[2]}`);
      if (rel) out.fatherOrSpouseName = titleCase(rel);
    }
    const address = joined.replace(/^\s*[SDWC]\s*\/\s*O\s*[:.]?\s*[A-Za-z .]+?,\s*/i, '').trim();
    if (address.length >= 10 && /\b\d{6}\b/.test(address)) out.permanentAddress = address;
  }
  return out;
}

// ---------------------------------------------------------------- PAN

/** A 10-character token read as PAN, with letter / digit mix-ups fixed by position (AAAAA9999A). */
function asPan(token: string): string | null {
  const t = token.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (t.length !== 10) return null;
  const fixed = toLetters(t.slice(0, 5)) + toDigits(t.slice(5, 9)) + toLetters(t.slice(9));
  return isValidPan(fixed) ? fixed : null;
}

export function parsePanText(text: string): ReadFields {
  const out: ReadFields = {};
  const ls = lines(text);
  for (const l of ls) {
    for (const tok of l.split(/\s+/)) {
      const p = asPan(tok);
      if (p) {
        out.pan = p;
        break;
      }
    }
    if (out.pan) break;
  }
  if (!out.pan) {
    // sometimes split by a space: "ABCPE 1234F"
    const m = /\b([A-Z0-9]{5})\s([A-Z0-9]{4}\s?[A-Z0-9])\b/.exec(text.toUpperCase());
    const p = m && asPan(m[1] + m[2]);
    if (p) out.pan = p;
  }
  const dob = findDob(ls);
  if (dob) out.dob = dob.dob;

  // new cards: "Name" / "Father's Name" labels with the value on the next line
  const nextName = (i: number) => {
    for (let j = i + 1; j < Math.min(ls.length, i + 3); j++) {
      const n = asName(ls[j]);
      if (n) return n;
    }
    return undefined;
  };
  const fatherAt = ls.findIndex((l) => /father|पिता/i.test(l));
  const nameAt = ls.findIndex((l, i) => i !== fatherAt && /(^|\W)name\b|नाम/i.test(l) && !/father|पिता/i.test(l));
  if (nameAt >= 0) out.name = nextName(nameAt);
  if (fatherAt >= 0) out.fatherOrSpouseName = nextName(fatherAt);
  if (!out.name) {
    // old cards: name, then father's name, then date of birth, under INCOME TAX DEPARTMENT
    const end = dob ? dob.index : ls.length;
    const names = ls.slice(0, end).map(asName).filter((n): n is string => Boolean(n));
    if (names.length >= 2) [out.name, out.fatherOrSpouseName] = names.slice(-2);
    else if (names.length === 1) out.name = names[0];
  }
  // a firm's PAN (4th letter not P) is kept: the form then shows "use the personal PAN"
  return out;
}

// ---------------------------------------------------------------- cheque / passbook

/** First four letters of the IFSC → bank (ifscBanks.ts); otherwise the name printed on the cheque / passbook. */
export const bankFromIfsc = (ifsc: string) => BANKS[ifsc.slice(0, 4).toUpperCase()] ?? '';

/**
 * The bank name once the IFSC changes from `before` to `after` in the form: filled from the IFSC
 * when it is empty or was filled from the previous IFSC; a name typed by hand is kept (undefined =
 * leave it as it is). An unknown bank code clears only a name that came from the previous IFSC.
 */
export function bankNameForIfsc(before: string, after: string, bankName: string): string | undefined {
  const was = bankFromIfsc(before);
  const auto = !bankName || (Boolean(was) && bankName === was);
  const next = bankFromIfsc(after);
  return auto && next !== bankName ? next : undefined;
}

export function parseBankText(text: string): ReadFields {
  const out: ReadFields = {};
  const ls = lines(text);
  const upper = text.toUpperCase();
  for (const m of upper.matchAll(/\b([A-Z0-9]{4})\s?([0O])\s?([A-Z0-9]{6})\b/g)) {
    // branch part: digits with a stray "O" are digits ("OO1234" → "001234"); "ALKAPU" stays letters
    const branch = /\d/.test(m[3]) && /^[\dO]+$/.test(m[3]) ? m[3].replace(/O/g, '0') : m[3];
    const ifsc = toLetters(m[1]) + '0' + branch;
    if (isValidIfsc(ifsc)) {
      out.ifsc = ifsc;
      break;
    }
  }
  // account number only when it is labelled – a cheque also carries the cheque, MICR and
  // phone numbers, and guessing the wrong one is worse than leaving the box empty
  for (const l of ls) {
    // "A/c" is often read as "Alc", "A1c" or "A|c"
    const m = /(?:\bA\s*[\/lI1|]?\s*C\b|ACCOUNT|ACCT|\bSB\b|\bCA\b)\s*(?:NO|NUMBER|NUM)?\.?\s*[:#.\-]?\s*([\dOoIlSB][\dOoIlSB \-]{7,24})/i.exec(l);
    if (!m) continue;
    const d = toDigits(m[1]).replace(/[\s-]/g, '').replace(/\D.*$/, '');
    if (/^\d{9,18}$/.test(d)) {
      out.bankAccount = d;
      break;
    }
  }
  // holder name: "Name: …" / "A/c Holder: …" on passbooks; on cheques printed above the signature line
  for (const l of ls) {
    const m = /(?:A\s*[\/lI1|]\s*C\s*HOLDER|ACCOUNT\s*HOLDER|CUSTOMER\s*NAME|\bNAME)\s*(?:NAME)?\s*[:\-.]\s*(.+)$/i.exec(l);
    const n = m && asName(m[1]);
    if (n) {
      out.accountHolderName = n;
      break;
    }
  }
  if (!out.accountHolderName) {
    const sign = ls.findIndex((l) => /please sign above|authori[sz]ed signator/i.test(l));
    for (let i = sign - 1; sign > 0 && i >= Math.max(0, sign - 3); i--) {
      const n = asName(ls[i].replace(/\b(MR|MRS|MS|SHRI|SMT)\.?\s+/i, ''));
      if (n) {
        out.accountHolderName = n;
        break;
      }
    }
  }
  out.bankName = (out.ifsc && bankFromIfsc(out.ifsc)) || titleCase(ls.find((l) => /\bBANK\b/i.test(l) && l.length <= 40)?.replace(/[^A-Za-z &.]/g, '').trim() ?? '') || undefined;
  return out;
}

// ---------------- certificates (medical fitness, police verification) ----------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** 2-digit years (12/03/26): 20yy, unless that is more than 10 years ahead. */
const fullYear = (yy: number) => {
  const now = new Date().getUTCFullYear();
  return 2000 + yy > now + 10 ? 1900 + yy : 2000 + yy;
};

/**
 * Every date in a line, in order, as YYYY-MM-DD: 12/03/2026, 12-03-2026, 12.03.2026, 12/03/26,
 * 2026-03-12, 12 Mar 2026, 12-March-2026, 12th March, 2026, March 12, 2026, 12-Mar-26.
 */
export function datesIn(line: string): string[] {
  return datesAt(line).map((x) => x.iso);
}

/** Like datesIn, with where each date starts in the line. */
function datesAt(line: string): { at: number; iso: string }[] {
  const out: { at: number; iso: string }[] = [];
  const taken: [number, number][] = [];
  const push = (at: number, len: number, d: number, m: number, y: number) => {
    if (taken.some(([a, b]) => at < b && at + len > a)) return; // already part of another date
    const iso = toIsoDate(`${d}/${m}/${y}`);
    if (!iso) return;
    out.push({ at, iso });
    taken.push([at, at + len]);
  };
  const each = (re: RegExp, f: (r: RegExpMatchArray) => [number, number, number] | null) => {
    for (const r of line.matchAll(re)) {
      const v = f(r);
      if (v) push(r.index ?? 0, r[0].length, ...v);
    }
  };
  const month = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;
  each(/(?<!\d)(\d{4})\s?[/\-.]\s?(\d{1,2})\s?[/\-.]\s?(\d{1,2})(?!\d)/g, (r) => [Number(r[3]), Number(r[2]), Number(r[1])]);
  each(/(?<!\d)(\d{1,2})\s?[/\-.]\s?(\d{1,2})\s?[/\-.]\s?(\d{4})(?!\d)/g, (r) => [Number(r[1]), Number(r[2]), Number(r[3])]);
  each(/(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[\s\-./,]*([A-Za-z]{3,9})\.?[\s\-./,]*(\d{4}|\d{2})(?!\d)/g, (r) => {
    const m = month(r[2]);
    return m ? [Number(r[1]), m, r[3].length === 2 ? fullYear(Number(r[3])) : Number(r[3])] : null;
  });
  each(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)/g, (r) => {
    const m = month(r[1]);
    return m ? [Number(r[2]), m, Number(r[3])] : null;
  });
  // 12/03/26 last, so it never cuts a 4-digit year short
  each(/(?<!\d)(\d{1,2})\s?[/\-.]\s?(\d{1,2})\s?[/\-.]\s?(\d{2})(?!\d)/g, (r) => [Number(r[1]), Number(r[2]), fullYear(Number(r[3]))]);
  return out.sort((a, b) => a.at - b.at);
}

/** OCR mix-ups inside dates: O → 0, I / l / | → 1 (only next to digits or date separators). */
function cleanDigits(line: string): string {
  return line
    .replace(/[Oo](?=\d)|(?<=\d)[Oo]/g, '0')
    .replace(/(?<=[\d/\-.])[Il|](?=[\d/\-.])|(?<=[/\-.])[Il|](?=\d)|(?<=\d)[Il|](?=[/\-.])|(?<![A-Za-z])[Il|](?=\d[/\-.])/g, '1');
}

const EXPIRY_WORDS = /valid\s*(till|upto|up\s*to|until|thru|through)|validity|expir|due\s*date|next\s*(due|exam|renewal|check)|renew|valid\s*to\b/i;
/** Labels that name the certificate's own date – strongest first. */
const ISSUE_STRONG = /date\s*of\s*(issue|exam|examination|verification|certificate|report|clearance)|(issue|certificate|examination|verification|report)\s*date|issued\s*(on|date)|examined\s*on|verified\s*on|certified\s*on|fit\s*on|checked\s*on/i;
const ISSUE_WEAK = /\bdated?\b|\bdtd?\b\.?|\bdate\s*[:.\-]|\bon\s*date|\bdate\b/i;
/** Dates on these lines are never the certificate date (birth, the application, the passport's own dates…). */
const OTHER_DATES = /birth|\bd\.?\s?o\.?\s?b\b|\bage\b|born|appl(y|ied|ication)|received|submitted|request|joining|\bd\.?\s?o\.?\s?j\b|passport|aadhaa?r|previous|last\s*exam/i;
/** "valid for one year", "validity: 6 months", "valid for a period of 2 years" */
const PERIOD = /valid(?:ity)?\b[^.\n]{0,30}?\b(\d{1,2}|one|two|three|six|twelve|a)\s*(year|yr|month)s?/i;
const NUMBER_WORDS: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, six: 6, twelve: 12 };

export interface CertificateDates {
  /** the certificate's own date (issue / examination / verification) */
  issueDate?: string;
  /** printed expiry / valid-till date */
  expiryDate?: string;
  /** "valid for 6 months" printed without a date – the caller works out the expiry from it */
  validityMonths?: number;
}

/**
 * Certificate date and expiry date from a medical fitness or police verification certificate.
 * The certificate date is the best-labelled date ("Date of issue / examination / verification",
 * "Issued / Verified on" beat a plain "Date:" or "Dt."), never a date of birth, application,
 * passport or Aadhaar date, and never a date after `today`. Unlabelled dates: the earliest
 * that is not after today. Expiry: "Valid till …", "valid from X to Y", else a later unlabelled
 * date. A printed period ("valid for 6 months") comes back as validityMonths; otherwise no expiry –
 * the caller fills the usual one year (plan.md 2.1b).
 */
export function parseCertificateText(text: string, today = new Date().toISOString().slice(0, 10)): CertificateDates {
  const ls = lines(text).map(cleanDigits);
  const issues: { iso: string; score: number; at: number }[] = [];
  let expiry: string | undefined;
  const loose: string[] = [];
  const labelled = (t: string) => EXPIRY_WORDS.test(t) || ISSUE_STRONG.test(t) || ISSUE_WEAK.test(t) || OTHER_DATES.test(t) || /valid\s*from/i.test(t);
  ls.forEach((l, i) => {
    const found = datesAt(l);
    if (!found.length) return;
    const ds = found.map((x) => x.iso);
    // a label may sit on the line above its date (when that line has no date of its own)
    const prev = ls[i - 1] ?? '';
    const ownLabel = labelled(l) || datesIn(prev).length > 0;
    const ctx = ownLabel ? l : `${prev} ${l}`;
    /** first date after the label, e.g. "Age 34 DOB 15/08/1990 Date of exam 12/03/2026" → 12/03/2026 */
    const after = (re: RegExp) => {
      const m = ownLabel ? re.exec(l) : null;
      return (m ? found.find((x) => x.at >= m.index) : undefined)?.iso ?? ds[ds.length - 1];
    };
    if (/passport|aadhaa?r/i.test(ctx)) return; // the passport's / Aadhaar's own dates (passport-office PCC)
    if (OTHER_DATES.test(ctx) && !ISSUE_STRONG.test(ctx)) return;
    if (/valid\s*from/i.test(ctx) && ds.length >= 2) {
      issues.push({ iso: ds[0], score: 4, at: i });
      expiry ??= ds[ds.length - 1];
    } else if (ISSUE_STRONG.test(ctx)) {
      issues.push({ iso: OTHER_DATES.test(ctx) ? after(ISSUE_STRONG) : ds[0], score: 3, at: i });
      // "Date of issue: 12/03/2026  Valid till: 11/03/2027" on one line
      if (ds.length > 1 && EXPIRY_WORDS.test(ctx)) expiry ??= ds[ds.length - 1];
    } else if (PERIOD.test(ctx) && /\bfrom\b/i.test(ctx)) {
      issues.push({ iso: ds[0], score: 3, at: i }); // "valid for one year from 12/03/2026"
    } else if (EXPIRY_WORDS.test(ctx)) expiry ??= ds[ds.length - 1];
    else if (ISSUE_WEAK.test(ctx)) issues.push({ iso: ds[0], score: 2, at: i });
    else loose.push(...ds);
  });
  const notFuture = (d: string) => d <= today;
  const best = issues.filter((x) => notFuture(x.iso)).sort((a, b) => b.score - a.score || a.at - b.at)[0];
  const sortedLoose = [...new Set(loose)].sort();
  const issue = best?.iso ?? sortedLoose.find(notFuture);
  if (!expiry) {
    const later = sortedLoose.filter((d) => issue && d > issue);
    if (later.length) expiry = later[later.length - 1];
  }
  if (issue && expiry && expiry <= issue) expiry = undefined;
  const p = PERIOD.exec(ls.join('\n'));
  const n = p ? NUMBER_WORDS[p[1].toLowerCase()] ?? Number(p[1]) : 0;
  const validityMonths = !expiry && n > 0 ? (/month/i.test(p![2]) ? n : n * 12) : undefined;
  return {
    ...(issue ? { issueDate: issue } : {}),
    ...(expiry ? { expiryDate: expiry } : {}),
    ...(validityMonths && validityMonths <= 60 ? { validityMonths } : {}),
  };
}

// ---------------- passport ----------------

/** MRZ check digit (ICAO 9303): weights 7, 3, 1; < = 0, A = 10 … Z = 35. */
export function mrzCheck(s: string): number {
  const val = (c: string) => (c === '<' ? 0 : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55);
  return [...s].reduce((sum, c, i) => sum + val(c) * [7, 3, 1][i % 3], 0) % 10;
}

const yymmdd = (s: string, future: boolean) => {
  const yy = Number(s.slice(0, 2));
  const now = new Date().getFullYear() % 100;
  const century = future ? 2000 : yy > now ? 1900 : 2000;
  return toIsoDate(`${s.slice(4, 6)}/${s.slice(2, 4)}/${century + yy}`);
};

/**
 * Indian passport: the two machine-readable lines at the bottom of the photo page
 *   P<INDKUMAR<<RAMESH<<<<<<<<<<<<<<<<<<<<<<<<<<<
 *   A1234567<4IND9001015M3401015<<<<<<<<<<<<<<<06
 * give number, name, date of birth and gender (check digits catch misreads); the printed
 * "Passport No." and, on the last page, "Name of Father / Legal Guardian" are used as well.
 */
export function parsePassportText(text: string): ReadFields & { passportExpiry?: string } {
  const out: ReadFields & { passportExpiry?: string } = {};
  const flat = text.toUpperCase().replace(/[«‹]/g, '<').replace(/ /g, '');
  const l2 = /([A-Z0-9<]{9})([0-9])([A-Z<]{3})([0-9O]{6})([0-9])([MF<])([0-9O]{6})([0-9])/.exec(flat);
  if (l2) {
    const no = l2[1].replace(/</g, '');
    const dob = l2[4].replace(/O/g, '0');
    const exp = l2[7].replace(/O/g, '0');
    const fixed = no.length === 8 ? toLetters(no[0]) + toDigits(no.slice(1)) : no;
    if (isValidPassport(fixed) && mrzCheck(l2[1].replace(no, fixed)) === Number(l2[2])) out.passportNumber = fixed;
    if (mrzCheck(dob) === Number(l2[5])) out.dob = yymmdd(dob, false) || undefined;
    if (mrzCheck(exp) === Number(l2[8])) out.passportExpiry = yymmdd(exp, true) || undefined;
    out.gender = l2[6] === 'M' ? 'MALE' : l2[6] === 'F' ? 'FEMALE' : undefined;
  }
  const l1 = /P[<A-Z]IND([A-Z<]{5,})/.exec(flat);
  if (l1) {
    const [surname, given] = l1[1].split('<<');
    const name = [given, surname].map((x) => (x ?? '').replace(/<+/g, ' ').trim()).filter(Boolean).join(' ');
    if (name && name.length <= 60) out.name = titleCase(name);
  }
  const ls = lines(text);
  if (!out.passportNumber) {
    for (const l of ls) {
      const m = /(?:passport\s*no|पासपोर्ट)[^A-Z0-9]*([A-Z0-9]{8})\b/i.exec(l) ?? /\b([A-Z][0-9OIlSB]{7})\b/.exec(l.toUpperCase());
      const p = m && toLetters(m[1][0].toUpperCase()) + toDigits(m[1].slice(1));
      if (p && isValidPassport(p)) {
        out.passportNumber = p;
        break;
      }
    }
  }
  const fatherAt = ls.findIndex((l) => /father|legal\s*guardian/i.test(l));
  if (fatherAt >= 0) {
    for (let j = fatherAt + 1; j < Math.min(ls.length, fatherAt + 3); j++) {
      const n = asName(ls[j]);
      if (n) {
        out.fatherOrSpouseName = n;
        break;
      }
    }
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v)) as ReadFields & { passportExpiry?: string };
}
