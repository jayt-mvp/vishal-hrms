import { COMPANY_CODE_RE } from './constants.ts';
import { validateSerialChange, type SerialState, type SettingErrors } from './settings.ts';

/**
 * A group company with its own employee-number series (09 Dec 2026 – was one series for all).
 * HO approval gives the employee the next number of *their* company: VE → GP000123, VEPL → VP000001.
 * Prefixes differ between companies, so two companies can never issue the same number. The prefix
 * may be the company's own code (VEPL → VEPL000001) as long as it is letters only, 1–5 long.
 */
export interface Company extends SerialState {
  /** Stored on sites and employees; fixed once created. */
  code: string;
  name: string;
  /** Switched off: not offered for new sites or employees; numbers already issued stay. */
  active: boolean;
  createdAt: string;
}

/** As the API returns it: plus the next number and whether the format is fixed. */
export type CompanyView = Company & { next: string; formatLocked: boolean };

export interface CompanyInput {
  code?: string;
  name?: string;
  active?: boolean;
  prefix?: string;
  digits?: number;
  last?: number;
}

type Raw = Record<string, unknown>;

/**
 * New company (cur = null) or a change to one. The series follows the serial rules (forward only,
 * format fixed once a number is issued); the prefix must not be another company's.
 */
export function validateCompany(
  raw: Raw,
  cur: Company | null,
  others: readonly Pick<Company, 'code' | 'prefix' | 'name'>[],
): { value: CompanyInput; errors: SettingErrors } {
  const errors: SettingErrors = {};
  const value: CompanyInput = {};
  const lower = (s: string) => s.trim().toLowerCase();

  if (!cur) {
    const code = String(raw.code ?? '').trim().toUpperCase();
    if (!COMPANY_CODE_RE.test(code)) errors.code = 'Code: 2–10 capital letters or digits, starting with a letter, e.g. VEPL';
    else if (others.some((o) => o.code === code)) errors.code = `${code} already exists`;
    else value.code = code;
  }
  if (!cur || raw.name !== undefined) {
    const name = String(raw.name ?? '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 100) errors.name = 'Company name: 2–100 characters';
    else if (others.some((o) => lower(o.name) === lower(name))) errors.name = 'Another company has this name';
    else if (!cur || name !== cur.name) value.name = name;
  }
  if (raw.active !== undefined) {
    if (typeof raw.active !== 'boolean') errors.active = 'Choose on or off';
    else if (!cur || raw.active !== cur.active) value.active = raw.active;
  }

  // the number series: a new company starts from an empty one with the default digits
  const base: SerialState = cur ?? { prefix: '', digits: 6, last: 0, issuedCount: 0, version: 0, updatedAt: '', updatedBy: '' };
  const serialRaw: Raw = { reason: 'company' }; // the serial rules want one; companies don't ask for it
  for (const k of ['prefix', 'digits', 'last'] as const) if (raw[k] !== undefined) serialRaw[k] = raw[k];
  // a new company's prefix may simply be its code (VEPL → VEPL000001); left empty, the code is used
  if (!cur && !String(serialRaw.prefix ?? '').trim()) serialRaw.prefix = value.code ?? '';
  const serial = validateSerialChange(base, serialRaw);
  for (const k of ['prefix', 'digits', 'last'] as const) {
    if (serial.errors[k]) errors[k] = serial.errors[k];
    else if (serial.value[k] !== undefined && serial.value[k] !== base[k]) (value as unknown as Raw)[k] = serial.value[k];
  }
  const prefix = value.prefix ?? cur?.prefix;
  if (!errors.prefix && prefix && others.some((o) => o.prefix === prefix)) {
    errors.prefix = `${others.find((o) => o.prefix === prefix)!.code} already uses ${prefix} – each company needs its own prefix`;
  }

  const changed = (['code', 'name', 'active', 'prefix', 'digits', 'last'] as const).some((k) => value[k] !== undefined);
  if (cur && !changed && !Object.keys(errors).length) errors.form = 'Nothing to change';
  return { value, errors };
}

/** Badge colour for a company: the two built-in ones keep theirs (05 Dec 2026), the rest take the next free one. */
export function companyColor(code: string, all: readonly { code: string }[]): string {
  const fixed: Record<string, string> = { VE: 'indigo', VEPL: 'teal' };
  if (fixed[code]) return fixed[code];
  const palette = ['grape', 'orange', 'cyan', 'pink', 'lime', 'violet', 'yellow', 'red'];
  const rest = all.map((c) => c.code).filter((c) => !fixed[c]);
  const i = rest.indexOf(code);
  return i < 0 ? 'gray' : palette[i % palette.length];
}
