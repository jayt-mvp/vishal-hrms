import { COMPANY_CODE_RE, EMPLOYEE_CATEGORIES, SITE_TYPES, type CompanyCode, type EmployeeCategory, type SiteType } from './constants.ts';
import { isValidMobile, isValidPan, normalizeMobile, parseIsoDate } from './validators.ts';
import { SITE_CODE_RE } from './users.ts';

/**
 * Masters (plan.md Phase 2): the lists registration, attendance and payroll pick from.
 * Masters are never deleted once used – they are switched off (active: false) instead,
 * so old employees and reports keep pointing at them. Holidays can be deleted.
 */

export const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Gujarat minimum wage schedule categories. */
export const SKILL_LEVELS = ['UNSKILLED', 'SEMI_SKILLED', 'SKILLED', 'HIGHLY_SKILLED'] as const;
export type SkillLevel = (typeof SKILL_LEVELS)[number];
export const SKILL_LABELS: Record<SkillLevel, string> = {
  UNSKILLED: 'Unskilled',
  SEMI_SKILLED: 'Semi-skilled',
  SKILLED: 'Skilled',
  HIGHLY_SKILLED: 'Highly skilled',
};

export const SITE_TYPE_LABELS: Record<SiteType, string> = { HEAD_OFFICE: 'Head Office', WORKSHOP: 'Workshop', SITE: 'Project site' };

export const HOLIDAY_TYPES = ['NATIONAL', 'FESTIVAL', 'OPTIONAL'] as const;
export type HolidayType = (typeof HOLIDAY_TYPES)[number];

interface Audited {
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Site extends Audited {
  /** Primary key, e.g. SITE-A, HO, WORKSHOP. Used on users (custom:sites) and employees. */
  code: string;
  name: string;
  /** The site's main company: the first of `companies`, given to new employees at the site. */
  company: CompanyCode;
  /**
   * Every company working at the site, main one first (10 Dec 2026 – was one per site). Missing on
   * sites saved before = just `company`; read it through siteCompanies().
   */
  companies?: CompanyCode[];
  type: SiteType;
  state: string;
  city: string;
  address: string;
  /** Timings now live in shifts (shared/shifts.ts); kept only on sites saved before that. */
  shiftStart?: string;
  shiftEnd?: string;
  weeklyOff?: Weekday;
  /**
   * What this site's client asks for (04 Dec 2026). Registrations at the site ask for – and need
   * before submit – a medical fitness certificate (dates + document) and / or police verification
   * (dates) only when switched on. Missing on sites saved before = needed (the old rule).
   */
  needsMedical?: boolean;
  needsPolice?: boolean;
  /**
   * Statutory numbers this site's registrations need before submit (10 Dec 2026): PF number
   * (member ID), ESIC IP number, UAN. Missing = not needed.
   */
  needsPf?: boolean;
  needsEsic?: boolean;
  needsUan?: boolean;
}

/** The companies at a site, main one first; older sites have only `company`. */
export function siteCompanies(site: Pick<Site, 'company' | 'companies'> | null | undefined): CompanyCode[] {
  if (!site) return [];
  return site.companies?.length ? site.companies : site.company ? [site.company] : [];
}

/**
 * What a site's registrations need. Medical / police: unknown site or older record = needed.
 * PF number / ESIC IP / UAN: only when switched on.
 */
export function siteNeeds(
  site: Pick<Site, 'needsMedical' | 'needsPolice' | 'needsPf' | 'needsEsic' | 'needsUan'> | null | undefined,
): { medical: boolean; police: boolean; pf: boolean; esic: boolean; uan: boolean } {
  return {
    medical: site?.needsMedical !== false,
    police: site?.needsPolice !== false,
    pf: site?.needsPf === true,
    esic: site?.needsEsic === true,
    uan: site?.needsUan === true,
  };
}

export interface Contractor extends Audited {
  id: string;
  name: string;
  contactPerson: string;
  mobile: string;
  pan: string;
  gstin: string;
}

export interface Designation extends Audited {
  id: string;
  name: string;
  /** Category grade: Staff / Workmen / Management */
  category: EmployeeCategory;
  skill: SkillLevel;
  /** "Category" on the designation list – the trade or department, e.g. Welding, Piping, Quality. Empty on old rows. */
  group?: string;
}

export interface Holiday extends Audited {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  name: string;
  type: HolidayType;
  paid: boolean;
  /** Site codes; empty = all sites */
  sites: string[];
}

/** Biometric machine, linked to the site it is installed at (Phase 4 pulls punches by serial). */
export interface Device extends Audited {
  /** Machine serial number – primary key */
  serial: string;
  name: string;
  siteCode: string;
  vendor: string;
}

export type MasterKind = 'sites' | 'contractors' | 'designations' | 'holidays' | 'devices';
export interface MasterTypes {
  sites: Site;
  contractors: Contractor;
  designations: Designation;
  holidays: Holiday;
  devices: Device;
}
/** Field that identifies each record (also the URL id). */
export const MASTER_ID_FIELD = { sites: 'code', contractors: 'id', designations: 'id', holidays: 'id', devices: 'serial' } as const;

/** Text the list search looks in, per master (server and screens use the same). */
export const MASTER_SEARCH_TEXT: { [K in MasterKind]: (row: MasterTypes[K]) => string } = {
  sites: (s) => `${s.code} ${s.name} ${s.city} ${s.state} ${siteCompanies(s).join(' ')}`,
  contractors: (c) => `${c.name} ${c.contactPerson} ${c.mobile} ${c.pan} ${c.gstin}`,
  designations: (d) => `${d.name} ${d.category} ${d.skill} ${d.group ?? ''}`,
  holidays: (h) => `${h.name} ${h.date} ${h.sites.join(' ')}`,
  devices: (d) => `${d.serial} ${d.name} ${d.siteCode} ${d.vendor}`,
};

/** Distinct "Category" values (Welding, Piping, …) of the designation master, for filters and suggestions. */
export function designationGroups(list: readonly Designation[] | undefined): string[] {
  return [...new Set((list ?? []).map((d) => d.group?.trim() ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

export type MasterErrors = Record<string, string>;
type Raw = Record<string, unknown>;
type Result<T> = { value: Partial<T>; errors: MasterErrors };

// ---------------- tiny validation helpers ----------------

const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function make<T>(raw: Raw, partial: boolean) {
  const value: Raw = {};
  const errors: MasterErrors = {};
  const want = (k: string) => raw[k] !== undefined || !partial;
  const text = (k: string, label: string, o: { min?: number; max?: number; optional?: boolean; upper?: boolean; re?: RegExp; reMsg?: string } = {}) => {
    if (!want(k)) return;
    let v = typeof raw[k] === 'string' ? (raw[k] as string).trim().replace(/\s+/g, ' ') : '';
    if (o.upper) v = v.toUpperCase();
    if (!v && o.optional) return void (value[k] = '');
    if (v.length < (o.min ?? 1)) return void (errors[k] = `${label} is required`);
    if (v.length > (o.max ?? 120)) return void (errors[k] = `${label} is too long`);
    if (o.re && !o.re.test(v)) return void (errors[k] = o.reMsg ?? `${label} is not valid`);
    value[k] = v;
  };
  const oneOf = <E extends string>(k: string, label: string, opts: readonly E[]) => {
    if (!want(k)) return;
    const v = String(raw[k] ?? '');
    if (!(opts as readonly string[]).includes(v)) return void (errors[k] = `Choose a ${label.toLowerCase()}`);
    value[k] = v;
  };
  const bool = (k: string, dflt: boolean) => {
    if (raw[k] === undefined) {
      if (!partial) value[k] = dflt;
      return;
    }
    value[k] = Boolean(raw[k]);
  };
  const codes = (k: string, label: string) => {
    if (!want(k)) return;
    const arr = Array.isArray(raw[k]) ? (raw[k] as unknown[]).map((s) => String(s).trim().toUpperCase()).filter(Boolean) : [];
    const bad = arr.filter((s) => !SITE_CODE_RE.test(s));
    if (bad.length) return void (errors[k] = `${label}: invalid code ${bad.join(', ')}`);
    value[k] = [...new Set(arr)].sort();
  };
  return { value, errors, text, oneOf, bool, codes, want, done: (): Result<T> => ({ value: value as Partial<T>, errors }) };
}

// ---------------- validators (same rules in the form and the API) ----------------

export function validateSite(raw: Raw, partial = false): Result<Site> {
  const f = make<Site>(raw, partial);
  if (!partial) f.text('code', 'Site code', { upper: true, re: SITE_CODE_RE, reMsg: 'Site code: 2–20 capital letters, digits or dashes, e.g. SITE-A' });
  f.text('name', 'Site name', { min: 2, max: 80 });
  // one or more companies, main one first (`company` alone still works: imports, older screens);
  // that each is on the Companies list (and switched on) is checked by the API
  if (raw.companies !== undefined || raw.company !== undefined || !partial) {
    const many = Array.isArray(raw.companies);
    const list = many ? (raw.companies as unknown[]) : raw.company !== undefined && raw.company !== '' ? [raw.company] : [];
    const codes = [...new Set(list.map((c) => String(c ?? '').trim().toUpperCase()).filter(Boolean))];
    const bad = codes.filter((c) => !COMPANY_CODE_RE.test(c));
    const field = many ? 'companies' : 'company'; // the error goes on the field that was sent
    if (!codes.length) f.errors[field] = many ? 'Choose at least one company' : 'Choose a company';
    else if (bad.length) f.errors[field] = `Not a company code: ${bad.join(', ')}`;
    else {
      f.value.companies = codes;
      f.value.company = codes[0];
    }
  }
  f.oneOf('type', 'Site type', SITE_TYPES);
  f.text('state', 'State', { min: 2, max: 40 });
  f.text('city', 'City', { optional: true, max: 60 });
  f.text('address', 'Address', { optional: true, max: 300 });
  f.bool('needsMedical', true);
  f.bool('needsPolice', true);
  f.bool('needsPf', false);
  f.bool('needsEsic', false);
  f.bool('needsUan', false);
  f.bool('active', true);
  return f.done();
}

export function validateContractor(raw: Raw, partial = false): Result<Contractor> {
  const f = make<Contractor>(raw, partial);
  f.text('name', 'Contractor name', { min: 2, max: 100 });
  f.text('contactPerson', 'Contact person', { optional: true, max: 80 });
  if (f.want('mobile')) {
    const m = normalizeMobile(String(raw.mobile ?? ''));
    if (!m) f.value.mobile = '';
    else if (!isValidMobile(m)) f.errors.mobile = 'Enter a 10-digit Indian mobile number';
    else f.value.mobile = m;
  }
  f.text('pan', 'PAN', { optional: true, upper: true });
  if (f.value.pan && !isValidPan(String(f.value.pan))) f.errors.pan = 'PAN looks wrong (e.g. ABCDE1234F)';
  f.text('gstin', 'GSTIN', { optional: true, upper: true, re: GSTIN_RE, reMsg: 'GSTIN looks wrong (15 characters, e.g. 24ABCDE1234F1Z5)' });
  f.bool('active', true);
  return f.done();
}

export function validateDesignation(raw: Raw, partial = false): Result<Designation> {
  const f = make<Designation>(raw, partial);
  f.text('name', 'Designation', { min: 2, max: 80 });
  f.oneOf('category', 'Category', EMPLOYEE_CATEGORIES);
  f.oneOf('skill', 'Skill level', SKILL_LEVELS);
  f.text('group', 'Category', { optional: true, max: 60 });
  f.bool('active', true);
  return f.done();
}

export function validateHoliday(raw: Raw, partial = false): Result<Holiday> {
  const f = make<Holiday>(raw, partial);
  if (f.want('date')) {
    const d = String(raw.date ?? '');
    if (!parseIsoDate(d)) f.errors.date = 'Pick a date';
    else f.value.date = d;
  }
  f.text('name', 'Holiday name', { min: 2, max: 80 });
  f.oneOf('type', 'Holiday type', HOLIDAY_TYPES);
  f.bool('paid', true);
  f.codes('sites', 'Sites');
  f.bool('active', true);
  return f.done();
}

export function validateDevice(raw: Raw, partial = false): Result<Device> {
  const f = make<Device>(raw, partial);
  if (!partial) f.text('serial', 'Serial number', { upper: true, min: 3, max: 40, re: /^[A-Z0-9_-]+$/, reMsg: 'Serial number: letters, digits, - or _' });
  f.text('name', 'Device name', { min: 2, max: 60 });
  f.text('siteCode', 'Site', { upper: true, re: SITE_CODE_RE, reMsg: 'Choose a site' });
  f.text('vendor', 'Vendor / model', { optional: true, max: 60 });
  f.bool('active', true);
  return f.done();
}

export const MASTER_VALIDATORS: { [K in MasterKind]: (raw: Raw, partial?: boolean) => Result<MasterTypes[K]> } = {
  sites: validateSite,
  contractors: validateContractor,
  designations: validateDesignation,
  holidays: validateHoliday,
  devices: validateDevice,
};

/** Shown in error messages and the audit trail. */
export const MASTER_LABELS: Record<MasterKind, { one: string; many: string }> = {
  sites: { one: 'Site', many: 'Sites' },
  contractors: { one: 'Contractor', many: 'Contractors' },
  designations: { one: 'Designation', many: 'Designations' },
  holidays: { one: 'Holiday', many: 'Holidays' },
  devices: { one: 'Biometric device', many: 'Biometric devices' },
};

