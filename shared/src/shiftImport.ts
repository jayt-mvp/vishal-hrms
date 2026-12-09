import { SITE_TYPE_LABELS, WEEKDAYS, type Weekday } from './masters.ts';
import { DEFAULT_BREAK_MINUTES, excelTime, normalizeTag, WEEKDAY_SHORT } from './shifts.ts';
import { parseIsoDate } from './validators.ts';
import { SITE_CODE_RE } from './users.ts';

/**
 * The fixed Excel format for importing site timings (Sites → Shifts → Import).
 * One row = one shift timing. Rows with the same Site Code + Shift Name + Effective From are one
 * revision; give a shift two rows when days differ (e.g. Mon-Fri 08:30–19:30 and Sat 08:30–14:00).
 */
export interface TemplateColumn {
  key: keyof TimingImportRow;
  header: string;
  required: boolean;
  example: string;
  help: string;
}

export const TIMING_TEMPLATE: TemplateColumn[] = [
  { key: 'siteCode', header: 'Site Code', required: true, example: 'HPCL-MITTAL', help: '2–20 capital letters, digits or dashes. An existing code adds the shift to that site.' },
  { key: 'siteName', header: 'Site Name', required: false, example: 'HPCL-Mittal Energy Limited', help: 'Needed only when the site is new.' },
  { key: 'company', header: 'Company', required: false, example: 'VE', help: 'A company code from the Companies list, e.g. VE. Needed only when the site is new.' },
  { key: 'siteType', header: 'Site Type', required: false, example: 'Project site', help: 'Head Office, Workshop or Project site. Blank = Project site.' },
  { key: 'state', header: 'State', required: false, example: 'Gujarat', help: 'Blank = Gujarat.' },
  { key: 'shiftName', header: 'Shift Name', required: true, example: 'Night', help: 'Unique within the site, e.g. General, Night, Male, Female.' },
  { key: 'tags', header: 'Tags', required: false, example: 'Night', help: 'Comma separated: Day, Night, General, Male, Female or your own. Male / Female shifts are assigned by gender.' },
  { key: 'days', header: 'Working Days', required: false, example: 'Mon-Sat', help: 'e.g. Mon-Sat, Mon-Fri, Sat, Mon,Wed,Fri. Days not listed are weekly off. Blank = Mon-Sat.' },
  { key: 'in', header: 'In Time', required: true, example: '20:30', help: '24-hour HH:MM.' },
  { key: 'out', header: 'Out Time', required: true, example: '06:00', help: '24-hour HH:MM. Earlier than In Time = next morning (night shift).' },
  { key: 'breakMinutes', header: 'Break (min)', required: false, example: '30', help: 'Break inside the shift, not deducted – working hours are the full In to Out. Blank = 30.' },
  { key: 'effectiveFrom', header: 'Effective From', required: true, example: '30-11-2026', help: 'DD-MM-YYYY. The timings apply from this date.' },
];

export interface TimingImportRow {
  /** Row number in the sheet (for messages) */
  line: number;
  siteCode: string;
  siteName: string;
  company: string;
  siteType: string;
  state: string;
  shiftName: string;
  tags: string[];
  days: Weekday[];
  in: string;
  out: string;
  breakMinutes: number;
  effectiveFrom: string;
}

const DAY_BY_NAME: Record<string, Weekday> = {
  sun: 'SUN', sunday: 'SUN', mon: 'MON', monday: 'MON', tue: 'TUE', tues: 'TUE', tuesday: 'TUE', wed: 'WED', wednesday: 'WED',
  thu: 'THU', thur: 'THU', thurs: 'THU', thursday: 'THU', fri: 'FRI', friday: 'FRI', sat: 'SAT', saturday: 'SAT',
};
const WEEK: Weekday[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
export const DEFAULT_WORKING_DAYS: Weekday[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

/** "Mon-Sat", "Mon-Fri, Sat", "Mon,Wed,Fri", "All" → weekdays; null if not understood. */
export function parseDays(text: string): Weekday[] | null {
  const t = text.trim().toLowerCase();
  if (!t) return [...DEFAULT_WORKING_DAYS];
  if (['all', 'all days', 'daily', 'mon-sun'].includes(t)) return [...WEEK];
  const out = new Set<Weekday>();
  for (const part of t.split(/[,;/]+|\band\b/).map((p) => p.trim()).filter(Boolean)) {
    const range = part.split(/\s*(?:-|–|to)\s*/);
    if (range.length === 2) {
      const a = DAY_BY_NAME[range[0]];
      const b = DAY_BY_NAME[range[1]];
      if (!a || !b) return null;
      let i = WEEK.indexOf(a);
      for (let n = 0; n < 7; n++) {
        out.add(WEEK[i]);
        if (WEEK[i] === b) break;
        i = (i + 1) % 7;
      }
    } else {
      const d = DAY_BY_NAME[part];
      if (!d) return null;
      out.add(d);
    }
  }
  return WEEKDAYS.filter((d) => out.has(d));
}

/** "Mon-Sat" style text for a set of days (used when exporting). */
export function formatDays(days: readonly Weekday[]): string {
  const idx = WEEK.filter((d) => days.includes(d)).map((d) => WEEK.indexOf(d));
  if (idx.length === 7) return 'All';
  const parts: string[] = [];
  for (let i = 0; i < idx.length; i++) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++;
    parts.push(i === j ? WEEKDAY_SHORT[WEEK[idx[i]]] : j === i + 1 ? `${WEEKDAY_SHORT[WEEK[idx[i]]]},${WEEKDAY_SHORT[WEEK[idx[j]]]}` : `${WEEKDAY_SHORT[WEEK[idx[i]]]}-${WEEKDAY_SHORT[WEEK[idx[j]]]}`);
    i = j;
  }
  return parts.join(',');
}

/** DD-MM-YYYY, DD.MM.YYYY, DD/MM/YYYY, YYYY-MM-DD or an Excel date number → YYYY-MM-DD. */
export function parseSheetDate(v: unknown): string | null {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
  }
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  const iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : (m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/)) ? s : '';
  return iso && parseIsoDate(iso) ? iso : null;
}
export const formatSheetDate = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

const SITE_TYPE_BY_LABEL: Record<string, string> = {
  'head office': 'HEAD_OFFICE', ho: 'HEAD_OFFICE', workshop: 'WORKSHOP', 'project site': 'SITE', site: 'SITE', '': 'SITE',
  ...Object.fromEntries(Object.entries(SITE_TYPE_LABELS).map(([code, label]) => [label.toLowerCase(), code])),
};
const clean = (h: unknown) => String(h ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Reads the template sheet. The header row must contain the template's column names (any order).
 * Returns the rows plus every problem found, each with its row number.
 */
/** `companies`: the codes on the Companies list (switched on), for the Company column. */
export function parseTimingTemplate(sheet: (string | number | null)[][], companies: readonly string[]): { rows: TimingImportRow[]; errors: string[] } {
  const hi = sheet.findIndex((r) => r.some((c) => clean(c) === 'site code') && r.some((c) => clean(c) === 'shift name'));
  if (hi < 0) {
    return { rows: [], errors: [`This is not the timing template – the header row must have: ${TIMING_TEMPLATE.map((c) => c.header).join(', ')}. Download the template and copy your data into it.`] };
  }
  const header = sheet[hi].map(clean);
  const col = Object.fromEntries(TIMING_TEMPLATE.map((c) => [c.key, header.indexOf(c.header.toLowerCase())])) as Record<keyof TimingImportRow, number>;
  const missing = TIMING_TEMPLATE.filter((c) => c.required && col[c.key] < 0).map((c) => c.header);
  if (missing.length) return { rows: [], errors: [`Missing columns: ${missing.join(', ')}. Use the template's column names.`] };

  const rows: TimingImportRow[] = [];
  const errors: string[] = [];
  sheet.slice(hi + 1).forEach((r, i) => {
    const line = hi + i + 2;
    const get = (k: keyof TimingImportRow) => (col[k] >= 0 ? r[col[k]] : null);
    const text = (k: keyof TimingImportRow) => String(get(k) ?? '').trim();
    if (TIMING_TEMPLATE.every((c) => !text(c.key))) return; // blank row
    const problems: string[] = [];
    const siteCode = text('siteCode').toUpperCase();
    if (!SITE_CODE_RE.test(siteCode)) problems.push('Site Code must be 2–20 capital letters, digits or dashes');
    const shiftName = text('shiftName').replace(/\s+/g, ' ');
    if (shiftName.length < 2 || shiftName.length > 40) problems.push('Shift Name is required (2–40 characters)');
    const company = text('company').toUpperCase();
    if (company && !companies.includes(company)) problems.push(`Company must be one of ${companies.join(', ')}`);
    const siteType = SITE_TYPE_BY_LABEL[text('siteType').toLowerCase()];
    if (!siteType) problems.push('Site Type must be Head Office, Workshop or Project site');
    const tin = excelTime(get('in'));
    const tout = excelTime(get('out'));
    if (!tin) problems.push('In Time must be HH:MM');
    if (!tout) problems.push('Out Time must be HH:MM');
    if (tin && tin === tout) problems.push('In and Out Time cannot be the same');
    const days = parseDays(text('days'));
    if (!days) problems.push(`Working Days not understood: “${text('days')}” (e.g. Mon-Sat)`);
    else if (!days.length) problems.push('Working Days is empty');
    const br = text('breakMinutes');
    const breakMinutes = br === '' ? DEFAULT_BREAK_MINUTES : Number(br);
    if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 180) problems.push('Break (min) must be 0–180');
    const effectiveFrom = parseSheetDate(get('effectiveFrom'));
    if (!effectiveFrom) problems.push('Effective From must be a date like 30-11-2026');
    if (problems.length) {
      errors.push(`Row ${line}: ${problems.join('; ')}`);
      return;
    }
    rows.push({
      line,
      siteCode,
      siteName: text('siteName').replace(/\s+/g, ' '),
      company,
      siteType,
      state: text('state') || 'Gujarat',
      shiftName,
      tags: [...new Set(text('tags').split(/[,;]+/).map(normalizeTag).filter(Boolean))],
      days: days!,
      in: tin!,
      out: tout!,
      breakMinutes,
      effectiveFrom: effectiveFrom!,
    });
  });
  if (!rows.length && !errors.length) errors.push('The template has no timing rows yet');
  return { rows, errors };
}
