import {
  SITE_TYPE_LABELS,
  TIMING_TEMPLATE,
  WEEKDAYS,
  formatDays,
  formatSheetDate,
  type Shift,
  type Site,
  type Weekday,
} from '@hrms/shared';
import { writeXlsx, type SheetSpec } from './xlsxWrite.ts';

/** Column widths for the Timings sheet, in template order. */
const WIDTHS = [16, 30, 10, 14, 12, 14, 18, 16, 10, 10, 11, 15];

function instructions(companies: readonly { code: string; name: string }[]): SheetSpec {
  return {
    name: 'Instructions',
    headerRow: 1,
    widths: [18, 11, 80, 22],
    rows: [
      ['Column', 'Required', 'What to enter', 'Example'],
      ...TIMING_TEMPLATE.map((c) => [c.header, c.required ? 'Yes' : 'No', c.help, c.example]),
      [],
      ['How it works', '', 'One row = one shift timing. Keep the column names in row 1 of the Timings sheet exactly as they are.', ''],
      ['', '', 'A site with two shifts (e.g. General and Night, or Male and Female) has one row per shift with the same Site Code.', ''],
      ['', '', 'Different hours on some days: add another row for the same Site Code, Shift Name and Effective From, with those days in Working Days.', ''],
      ['', '', 'Working hours = In Time to Out Time, break included (not deducted). A night shift (Out Time earlier than In Time) ends the next morning.', ''],
      ['', '', 'To change timings later, use a later Effective From. Timings already in force are never changed, so past attendance keeps its timings.', ''],
      ['', '', `Company is one of ${companies.map((c) => `${c.code} (${c.name})`).join(', ')} – the codes on the Companies page. Site Type is ${Object.values(SITE_TYPE_LABELS).join(', ')}.`, ''],
    ],
  };
}

export type TemplateRow = (string | number)[];

/** Workbook: Timings sheet (header + rows) and an Instructions sheet. */
export function buildTemplate(rows: TemplateRow[], companies: readonly { code: string; name: string }[]): Uint8Array {
  return writeXlsx([
    { name: 'Timings', headerRow: 1, widths: WIDTHS, rows: [TIMING_TEMPLATE.map((c) => `${c.header}${c.required ? ' *' : ''}`), ...rows] },
    instructions(companies),
  ]);
}

export const EXAMPLE_ROWS: TemplateRow[] = [
  ['HPCL-MITTAL', 'HPCL-Mittal Energy Limited', 'VE', 'Project site', 'Gujarat', 'General', 'General, Day', 'Mon-Sat', '08:30', '18:00', 30, '30-11-2026'],
  ['HPCL-MITTAL', '', '', '', '', 'Night', 'Night', 'Mon-Sat', '20:30', '06:00', 30, '30-11-2026'],
  ['HO', 'Head Office', 'VE', 'Head Office', 'Gujarat', 'Male', 'Male', 'Mon-Fri', '10:00', '19:00', 30, '30-11-2026'],
  ['HO', '', '', '', '', 'Male', 'Male', 'Sat', '10:00', '15:00', 30, '30-11-2026'],
  ['HO', '', '', '', '', 'Female', 'Female', 'Mon-Sat', '09:00', '18:00', 30, '30-11-2026'],
];

/** Every shift revision in force or upcoming, in template rows (edit and re-import for the next revision). */
export function currentRows(shifts: Shift[], sites: Site[], today: string): TemplateRow[] {
  const out: TemplateRow[] = [];
  const siteOf = new Map(sites.map((s) => [s.code, s]));
  const named = new Set<string>();
  for (const s of [...shifts].sort((a, b) => a.siteCode.localeCompare(b.siteCode) || a.name.localeCompare(b.name))) {
    if (!s.active) continue;
    const sorted = [...s.versions].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    const inForce = sorted.filter((v) => v.effectiveFrom <= today).pop();
    for (const v of sorted.filter((x) => x === inForce || x.effectiveFrom > today)) {
      // one row per distinct In/Out timing
      const byTiming = new Map<string, Weekday[]>();
      for (const d of WEEKDAYS) {
        const t = v.days[d];
        if (t) byTiming.set(`${t.in}|${t.out}`, [...(byTiming.get(`${t.in}|${t.out}`) ?? []), d]);
      }
      for (const [timing, days] of byTiming) {
        const [tin, tout] = timing.split('|');
        const site = siteOf.get(s.siteCode);
        const first = !named.has(s.siteCode);
        named.add(s.siteCode);
        out.push([
          s.siteCode,
          first ? site?.name ?? '' : '',
          first ? site?.company ?? '' : '',
          first && site ? SITE_TYPE_LABELS[site.type] : '',
          first ? site?.state ?? '' : '',
          s.name,
          s.tags.map((t) => t.charAt(0) + t.slice(1).toLowerCase()).join(', '),
          formatDays(days),
          tin,
          tout,
          v.breakMinutes ?? 0,
          formatSheetDate(v.effectiveFrom),
        ]);
      }
    }
  }
  return out;
}
