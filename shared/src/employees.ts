import { COMPANY_CODE_RE, DOC_TYPES, EMPLOYEE_CATEGORIES, type CompanyCode, type DocType, type EmployeeCategory, type EmployeeStatus } from './constants.ts';
import { SKILL_LEVELS, type SkillLevel } from './masters.ts';
import {
  checkAgeAllowed,
  isValidAadhaar,
  isValidAccountNumber,
  isValidIfsc,
  isValidMobile,
  employeePanProblem,
  normalizePassport,
  passportProblem,
  normalizeDigits,
  normalizeIfsc,
  normalizeMobile,
  normalizePan,
  parseIsoDate,
} from './validators.ts';

/**
 * Employee registration (plan.md 2.1–2.4, Phase 3). The same rules run in the
 * registration form and the API. Drafts may be incomplete; submit needs everything.
 */

export const GENDERS = ['MALE', 'FEMALE', 'OTHER'] as const;
export type Gender = (typeof GENDERS)[number];
export const GENDER_LABELS: Record<Gender, string> = { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other' };

/** Nominee's relationship to the employee (04 Dec 2026) – as asked on the PF nomination (Form 2). */
export const NOMINEE_RELATIONS = ['SPOUSE', 'FATHER', 'MOTHER', 'SON', 'DAUGHTER', 'BROTHER', 'SISTER', 'OTHER'] as const;
export type NomineeRelation = (typeof NOMINEE_RELATIONS)[number];
export const NOMINEE_RELATION_LABELS: Record<NomineeRelation, string> = {
  SPOUSE: 'Wife / husband',
  FATHER: 'Father',
  MOTHER: 'Mother',
  SON: 'Son',
  DAUGHTER: 'Daughter',
  BROTHER: 'Brother',
  SISTER: 'Sister',
  OTHER: 'Other',
};

export const REGISTRATION_TYPES = ['NEW', 'EXISTING'] as const;
export type RegistrationType = (typeof REGISTRATION_TYPES)[number];

export const STATUS_LABELS: Record<EmployeeStatus, string> = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Pending approval',
  REJECTED: 'Rejected',
  APPROVED: 'Approved',
  ACTIVE: 'Active',
  EXITED: 'Exited',
};
export const STATUS_COLORS: Record<EmployeeStatus, string> = {
  DRAFT: 'gray',
  PENDING_APPROVAL: 'blue',
  REJECTED: 'red',
  APPROVED: 'teal',
  ACTIVE: 'green',
  EXITED: 'dark',
};
/** Statuses where Site HR may still change the record. */
export const EDITABLE_STATUSES: readonly EmployeeStatus[] = ['DRAFT', 'REJECTED'];
/** Approved employees whose details the Super Admin may still correct (permission employee.correct), with a reason. */
export const CORRECTABLE_STATUSES: readonly EmployeeStatus[] = ['APPROVED', 'ACTIVE'];
/** Never changed by a correction: how the GP number came about (new / existing number) – it is issued already. */
export const LOCKED_AFTER_APPROVAL = ['registrationType', 'existingUin'] as const;

/** What Site HR types. Aadhaar and bank account arrive in full and are stored encrypted + masked. */
export interface EmployeeInput {
  registrationType: RegistrationType;
  /** EXISTING only: the GP number the person already has */
  existingUin: string;
  // personal
  name: string;
  fatherOrSpouseName: string;
  gender: Gender | '';
  dob: string;
  mobile: string;
  // KYC
  aadhaar: string;
  pan: string;
  /** optional (03 Dec 2026) – Indian passport number, e.g. A1234567 */
  passportNumber: string;
  // bank
  bankAccount: string;
  ifsc: string;
  bankName: string;
  accountHolderName: string;
  // employment
  company: CompanyCode | '';
  siteCode: string;
  /** '' = directly employed */
  contractorId: string;
  /** Shift at the site; at sites with Male/Female shifts it is set from gender */
  shiftId: string;
  designationId: string;
  category: EmployeeCategory | '';
  skill: SkillLevel | '';
  doj: string;
  dailyWage: number | null;
  /** EPFO member ID, 22 characters, e.g. GJAHD00123450000012345 (10 Dec 2026) */
  pfNumber: string;
  uan: string;
  esicIp: string;
  // compliance
  medicalDate: string;
  medicalExpiry: string;
  policeDate: string;
  policeExpiry: string;
  // address & emergency
  currentAddress: string;
  permanentAddress: string;
  emergencyName: string;
  emergencyMobile: string;
  // nominee (04 Dec 2026) – the Aadhaar number is stored encrypted + masked like the employee's
  nomineeName: string;
  nomineeRelation: NomineeRelation | '';
  nomineeMobile: string;
  nomineeAadhaar: string;
}

export type EmployeeField = keyof EmployeeInput;

export const FIELD_LABELS: Record<EmployeeField, string> = {
  registrationType: 'Registration type',
  existingUin: 'Existing employee number',
  name: 'Full name (as on Aadhaar)',
  fatherOrSpouseName: "Father's / spouse's name",
  gender: 'Gender',
  dob: 'Date of birth',
  mobile: 'Mobile',
  aadhaar: 'Aadhaar number',
  pan: 'PAN',
  passportNumber: 'Passport number',
  bankAccount: 'Bank account number',
  ifsc: 'IFSC',
  bankName: 'Bank name',
  accountHolderName: 'Account holder name',
  company: 'Company',
  siteCode: 'Site',
  contractorId: 'Contractor',
  shiftId: 'Shift',
  designationId: 'Designation',
  category: 'Category',
  skill: 'Skill level',
  doj: 'Date of joining',
  dailyWage: 'Daily wage (₹)',
  pfNumber: 'PF number (member ID)',
  uan: 'UAN (PF)',
  esicIp: 'ESIC IP number',
  medicalDate: 'Medical certificate date',
  medicalExpiry: 'Medical certificate expiry',
  policeDate: 'Police verification date',
  policeExpiry: 'Police verification expiry',
  currentAddress: 'Current address',
  permanentAddress: 'Permanent address',
  emergencyName: 'Emergency contact name',
  emergencyMobile: 'Emergency contact mobile',
  nomineeName: 'Nominee name',
  nomineeRelation: 'Relationship to the employee',
  nomineeMobile: 'Nominee mobile',
  nomineeAadhaar: "Nominee's Aadhaar number",
};

/** Required to submit (VE/HR/01 §5 data upload list). The rest are optional compliance fields. */
export const REQUIRED_FIELDS: readonly EmployeeField[] = [
  'name',
  'gender',
  'dob',
  'mobile',
  'aadhaar',
  // PAN is optional (04 Dec 2026) – when given it is checked and its card is needed
  'bankAccount',
  'ifsc',
  'bankName',
  'accountHolderName',
  'company',
  'siteCode',
  'shiftId',
  'designationId',
  'category',
  'skill',
  'doj',
  'dailyWage',
  // PF number, UAN and ESIC IP: only where the site asks for them (requiredFieldsFor, 10 Dec 2026 –
  // UAN was required everywhere from 03 Dec 2026)
  'medicalDate',
  'medicalExpiry',
  'policeDate',
  'policeExpiry',
  'currentAddress',
  'permanentAddress',
  'emergencyName',
  'emergencyMobile',
  'nomineeName', // nominee – required before submit (04 Dec 2026)
  'nomineeRelation',
  'nomineeMobile',
  'nomineeAadhaar',
];

/**
 * Documents always needed before submit (plan.md 2.3). The PAN card, passport and nominee's Aadhaar
 * card are optional (07 Dec 2026) – even when a PAN or passport number is entered.
 */
export const OPTIONAL_DOCS: readonly DocType[] = ['PAN', 'PASSPORT', 'NOMINEE_AADHAAR'];
export const REQUIRED_DOCS: readonly DocType[] = DOC_TYPES.map((d) => d.code).filter((d) => !OPTIONAL_DOCS.includes(d));

/**
 * The back of the Aadhaar card (address) is a separate upload (07 Dec 2026) – not needed when the
 * front is the e-Aadhaar PDF (both sides on one page) or on a rejoin (documents kept from before).
 */
export const aadhaarBackNeeded = (e: { docs?: Partial<Record<DocType, { contentType?: string }>>; rejoin?: unknown }): boolean =>
  !e.rejoin && e.docs?.AADHAAR?.contentType !== 'application/pdf';

/**
 * Documents this registration needs: the medical and police verification certificates only where
 * the site asks for them; the back of the Aadhaar card unless the front is the e-Aadhaar PDF.
 * Never the optional ones (OPTIONAL_DOCS).
 */
export const requiredDocsFor = (e: { docs?: Partial<Record<DocType, { contentType?: string }>>; rejoin?: unknown }, needs?: SiteNeeds): DocType[] =>
  REQUIRED_DOCS.filter((d) => (d !== 'MEDICAL' || !needs || needs.medical) && (d !== 'POLICE' || !needs || needs.police) && (d !== 'AADHAAR_BACK' || aadhaarBackNeeded(e)));

/**
 * HO manual verification (Phase 3, before OCR in 3B): each field is ticked as matching the
 * document shown beside it. Keys are "<DOC>.<field>".
 */
export type ChecklistGroup = 'AADHAAR' | 'PAN' | 'BANK' | 'MEDICAL' | 'POLICE';
export const CHECKLIST: Record<ChecklistGroup, { field: string; label: string }[]> = {
  AADHAAR: [
    { field: 'aadhaar', label: 'Aadhaar number' },
    { field: 'name', label: 'Name' },
    { field: 'dob', label: 'Date of birth' },
    { field: 'gender', label: 'Gender' },
  ],
  PAN: [
    { field: 'pan', label: 'PAN' },
    { field: 'name', label: 'Name' },
    { field: 'fatherOrSpouseName', label: "Father's name" },
    { field: 'dob', label: 'Date of birth' },
  ],
  BANK: [
    { field: 'bankAccount', label: 'Account number' },
    { field: 'ifsc', label: 'IFSC' },
    { field: 'bankName', label: 'Bank name' },
    { field: 'accountHolderName', label: 'Account holder name' },
  ],
  // only for a rejoin (05 Dec 2026): the new certificates are the one thing HO always checks
  MEDICAL: [
    { field: 'name', label: 'Name' },
    { field: 'medicalDate', label: 'Issue date' },
    { field: 'medicalExpiry', label: 'Valid until' },
  ],
  POLICE: [
    { field: 'name', label: 'Name' },
    { field: 'policeDate', label: 'Issue date' },
    { field: 'policeExpiry', label: 'Valid until' },
  ],
};
export const CHECKLIST_KEYS = Object.entries(CHECKLIST).flatMap(([doc, items]) => items.map((i) => `${doc}.${i.field}`));
const KYC_GROUPS = ['AADHAAR', 'PAN', 'BANK'] as const;
/** A KYC group is checked again on a rejoin when Site HR changed one of its fields or its document. */
const touches = (g: (typeof KYC_GROUPS)[number], changed: readonly string[]) =>
  changed.includes(`doc:${g}`) || CHECKLIST[g].some((i) => changed.includes(i.field));
type ChecklistSubject = { pan?: string; docs?: Partial<Record<DocType, unknown>>; medicalDate?: string; policeDate?: string; rejoin?: Pick<RejoinInfo, 'changed'> | null };
/**
 * The checklist groups HO ticks. A new registration: Aadhaar, PAN (only when a PAN was given and its
 * card uploaded – the card is optional, so there may be nothing to check it against) and
 * bank. A rejoin: the new medical and police certificates (those entered – the ones the site asks
 * for), plus any KYC group whose details or document Site HR changed – the rest was checked when
 * the person first joined.
 */
export const checklistGroupsFor = (e: ChecklistSubject): ChecklistGroup[] => {
  const kyc = KYC_GROUPS.filter((g) => g !== 'PAN' || Boolean(e.pan && e.docs?.PAN));
  if (!e.rejoin) return kyc;
  const certs = REJOIN_DOCS.filter((g) => (g === 'MEDICAL' ? e.medicalDate : e.policeDate));
  return [...certs, ...kyc.filter((g) => touches(g, e.rejoin!.changed))];
};
export const checklistKeysFor = (e: ChecklistSubject) =>
  checklistGroupsFor(e).flatMap((g) => CHECKLIST[g].map((i) => `${g}.${i.field}`));

export interface StoredDocument {
  key: string;
  contentType: string;
  size: number;
  fileName: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface Employee extends Omit<EmployeeInput, 'aadhaar' | 'bankAccount' | 'nomineeAadhaar'> {
  id: string;
  status: EmployeeStatus;
  /** GP number, set on approval (or carried over for EXISTING) */
  uin: string;
  aadhaarMasked: string;
  bankAccountMasked: string;
  /** absent on records made before 04 Dec 2026 */
  nomineeAadhaarMasked?: string;
  /** earlier periods of work with the group, oldest first (05 Dec 2026 – filled by the planned rejoin) */
  previousService?: ServicePeriod[];
  /** set while an exited employee is rejoining (DRAFT → PENDING_APPROVAL), cleared on approval */
  rejoin?: RejoinInfo | null;
  docs: Partial<Record<DocType, StoredDocument>>;
  /** byDefault: ticked automatically when the registration was started (not yet confirmed by a click) */
  consent: { at: string; by: string; byName: string; byDefault?: boolean } | null;
  /** Last rejection, shown to Site HR until resubmitted */
  rejection: { remarks: string; fields: string[]; by: string; at: string } | null;
  approval: { by: string; at: string; override: boolean; remarks: string } | null;
  exit: { date: string; reason: string; by: string; at: string } | null;
  /** exited employee removed from every list by the Super Admin – the record is kept (statutory retention) */
  removed?: { at: string; by: string; reason: string } | null;
  submitCount: number;
  rejectCount: number;
  /** Shift changes after approval, oldest first; attendance uses the one in force on each date */
  shiftHistory: { shiftId: string; from: string; by: string; at: string }[];
  /** Site HR's request to change an approved employee (one at a time); null / absent when none */
  changeRequest?: ChangeRequest | null;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  submittedAt: string;
}

/**
 * Change to an approved / active employee asked for by Site HR and decided by HO (03 Dec 2026).
 * DRAFT (being prepared) → PENDING (with HO) → applied (then removed, kept in history) or REJECTED
 * (kept with HO's remarks until the next request). New Aadhaar / account numbers are stored
 * encrypted on the employee record and appear here only masked.
 */
export const CHANGE_REQUEST_STATUSES = ['DRAFT', 'PENDING', 'REJECTED'] as const;
export type ChangeRequestStatus = (typeof CHANGE_REQUEST_STATUSES)[number];
export type ChangeRequestFields = Partial<Omit<EmployeeInput, 'aadhaar' | 'bankAccount' | 'nomineeAadhaar'>> & { aadhaarMasked?: string; bankAccountMasked?: string; nomineeAadhaarMasked?: string };

export interface ChangeRequest {
  id: string;
  status: ChangeRequestStatus;
  /** Only the values that differ from the employee record when they were saved */
  fields: ChangeRequestFields;
  /** Replacement documents (current ones stay until approval) */
  docs: Partial<Record<DocType, StoredDocument>>;
  reason: string;
  requestedBy: string;
  requestedByName: string;
  createdAt: string;
  updatedAt: string;
  submittedAt: string;
  decision: { by: string; byName: string; at: string; remarks: string } | null;
}

/** Field names a change request touches, in form order ("aadhaarMasked" → "aadhaar"). */
export function requestedFieldNames(cr: Pick<ChangeRequest, 'fields'>): EmployeeField[] {
  const keys = Object.keys(cr.fields).map((k) => (k === 'aadhaarMasked' ? 'aadhaar' : k === 'bankAccountMasked' ? 'bankAccount' : k === 'nomineeAadhaarMasked' ? 'nomineeAadhaar' : k));
  return (Object.keys(FIELD_LABELS) as EmployeeField[]).filter((k) => keys.includes(k));
}

/**
 * What a registration needs before it is kept as a draft (10 Dec 2026): name, date of birth, the
 * Aadhaar number and card, the passport photograph and the bank account (number + IFSC). Until then
 * it is not listed or counted anywhere, and going back or leaving deletes it at once – nothing is
 * stored. The nightly job (00:05 IST, lib/drafts.ts) removes any that slipped through (untouched for
 * INCOMPLETE_DRAFT_HOURS), and drafts not sent to HO within DRAFT_EXPIRY_HOURS of their last change.
 * A rejoin is a returning employee's record and is never removed this way (Cancel rejoin instead).
 */
export const INCOMPLETE_DRAFT_HOURS = 2;
export const DRAFT_EXPIRY_HOURS = 48;
type DraftSubject = Pick<Employee, 'status' | 'name' | 'dob' | 'aadhaarMasked' | 'bankAccountMasked' | 'ifsc' | 'docs'> & { rejoin?: unknown };

/** What is still missing before the registration is kept as a draft; empty = kept. */
export function draftMissing(e: DraftSubject): string[] {
  if (e.status !== 'DRAFT' || e.rejoin) return [];
  const missing: string[] = [];
  if (!e.name?.trim()) missing.push('name');
  if (!e.dob) missing.push('date of birth');
  if (!e.aadhaarMasked) missing.push('Aadhaar number');
  if (!e.docs?.AADHAAR) missing.push('Aadhaar card');
  if (!e.docs?.PHOTO) missing.push('passport photograph');
  if (!e.bankAccountMasked || !e.ifsc) missing.push('bank account number and IFSC');
  return missing;
}

/** A draft without the basics (draftMissing) – not listed, discarded when left. */
export const isIncompleteDraft = (e: DraftSubject) => draftMissing(e).length > 0;

/** List row (no PII beyond masked numbers). */
export type EmployeeSummary = Pick<
  Employee,
  'id' | 'status' | 'uin' | 'name' | 'company' | 'siteCode' | 'contractorId' | 'designationId' | 'category' | 'mobile' | 'doj' | 'medicalExpiry' | 'policeExpiry' | 'updatedAt' | 'submittedAt' | 'submitCount' | 'rejectCount' | 'registrationType' | 'shiftId' | 'gender'
> & {
  /** date of exit – for Approved / Active employees this is a scheduled exit (they leave on that day) */
  exitDate: string;
  /** coming back after an exit (a rejoin in progress) */
  rejoining?: boolean;
  /** when the passport photograph was uploaded – set only for a photo (not a PDF), shown as the avatar */
  photo?: string;
};

/**
 * Upload time of the passport photograph when it is a picture, else '' – shown as the employee's
 * profile picture everywhere (a PDF cannot be shown that way). Lists carry it as `photo`.
 */
export const employeePhoto = (e: { docs?: Employee['docs']; photo?: string }): string => {
  if (e.photo !== undefined) return e.photo;
  const p = e.docs?.PHOTO;
  return p && p.contentType !== 'application/pdf' ? p.uploadedAt : '';
};

export const EMPTY_EMPLOYEE: EmployeeInput = {
  registrationType: 'NEW',
  existingUin: '',
  name: '',
  fatherOrSpouseName: '',
  gender: '',
  dob: '',
  mobile: '',
  aadhaar: '',
  pan: '',
  passportNumber: '',
  bankAccount: '',
  ifsc: '',
  bankName: '',
  accountHolderName: '',
  company: '',
  siteCode: '',
  contractorId: '',
  shiftId: '',
  designationId: '',
  category: '',
  skill: '',
  doj: '',
  dailyWage: null,
  pfNumber: '',
  uan: '',
  esicIp: '',
  medicalDate: '',
  medicalExpiry: '',
  policeDate: '',
  policeExpiry: '',
  currentAddress: '',
  permanentAddress: '',
  emergencyName: '',
  emergencyMobile: '',
  nomineeName: '',
  nomineeRelation: '',
  nomineeMobile: '',
  nomineeAadhaar: '',
};

const NAME_RE = /^[A-Za-z][A-Za-z .'-]*$/;

export type EmployeeErrors = Partial<Record<EmployeeField | 'form', string>>;

/** What the employee's site asks for (masters.siteNeeds). Omitted = everything (the old rule). */
export interface SiteNeeds {
  medical: boolean;
  police: boolean;
  /** PF number (member ID), ESIC IP number and UAN: required before submit only when on (10 Dec 2026) */
  pf: boolean;
  esic: boolean;
  uan: boolean;
}
/** Medical and police verification certificates are normally valid for one year from their issue date (plan.md 2.1b). */
export const CERTIFICATE_VALIDITY_MONTHS = 12;

/**
 * Expiry of a certificate issued on `issue` (YYYY-MM-DD) that is valid for `months`: the day before
 * the same date `months` later – 12 Mar 2026 → 11 Mar 2027. A 29 Feb issue ends on 28 Feb.
 */
export function certificateExpiry(issue: string, months = CERTIFICATE_VALIDITY_MONTHS): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(issue);
  if (!m || months < 1) return '';
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const target = new Date(Date.UTC(y, mo + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  // no such day in that month (29 Feb → 2027): the period ends on its last day
  target.setUTCDate(d > lastDay ? lastDay : d - 1); // day 0 = last day of the month before
  return target.toISOString().slice(0, 10);
}

const MEDICAL_FIELDS: readonly EmployeeField[] = ['medicalDate', 'medicalExpiry'];
const POLICE_FIELDS: readonly EmployeeField[] = ['policeDate', 'policeExpiry'];

/**
 * Required fields at this site: medical / police dates only where the site needs them (04 Dec 2026),
 * PF number / ESIC IP / UAN only where it asks for them (10 Dec 2026). No `needs` = medical and police
 * needed, the statutory numbers not.
 */
export function requiredFieldsFor(needs?: Partial<SiteNeeds>): readonly EmployeeField[] {
  if (!needs) return REQUIRED_FIELDS;
  const base = REQUIRED_FIELDS.filter((k) => (needs.medical !== false || !MEDICAL_FIELDS.includes(k)) && (needs.police !== false || !POLICE_FIELDS.includes(k)));
  const extra: EmployeeField[] = [];
  if (needs.pf) extra.push('pfNumber');
  if (needs.uan) extra.push('uan');
  if (needs.esic) extra.push('esicIp');
  return extra.length ? [...base, ...extra] : base;
}

/** PF member ID: region (2 letters), office (3), establishment (7 digits), extension (3), member (7 digits). */
export const PF_NUMBER_RE = /^[A-Z]{5}\d{7}[A-Z0-9]{3}\d{7}$/;
/** As typed ("GJ/AHD/0012345/000/0012345", lower case, spaces) → GJAHD00123450000012345. */
export const normalizePfNumber = (s: string) => s.toUpperCase().replace(/[\s/-]/g, '');

/**
 * mode 'draft': only fields sent are checked, blanks allowed.
 * mode 'submit': everything required (at this site, see `needs`) must be present and valid.
 * `today` (YYYY-MM-DD, IST) is passed in so client and server agree.
 */
export function validateEmployee(
  raw: Partial<Record<EmployeeField, unknown>>,
  mode: 'draft' | 'submit',
  today: string,
  needs?: Partial<SiteNeeds>,
  /** certificateLimit: latest allowed medical / police issue date – today, or a rejoin's new joining date (rejoinCertificateLimit) */
  o: { certificateLimit?: string } = {},
): { value: Partial<EmployeeInput>; errors: EmployeeErrors } {
  const required = requiredFieldsFor(needs);
  const errors: EmployeeErrors = {};
  const v: Record<string, unknown> = {};
  const has = (k: EmployeeField) => raw[k] !== undefined;
  const str = (k: EmployeeField) => (typeof raw[k] === 'string' ? (raw[k] as string).trim().replace(/\s+/g, ' ') : raw[k] == null ? '' : String(raw[k]));
  const need = (k: EmployeeField) => mode === 'submit' && required.includes(k);

  const field = (k: EmployeeField, check: (s: string) => string | null | undefined, norm: (s: string) => unknown = (s) => s) => {
    if (!has(k) && mode === 'draft') return;
    const s = str(k);
    if (!s) {
      if (need(k)) errors[k] = `${FIELD_LABELS[k]} is required`;
      v[k] = k === 'dailyWage' ? null : '';
      return;
    }
    const problem = check(s);
    if (problem) errors[k] = problem;
    else v[k] = norm(s);
  };
  const text = (k: EmployeeField, max = 100, re?: RegExp, msg?: string) =>
    field(k, (s) => (s.length > max ? `${FIELD_LABELS[k]} is too long` : re && !re.test(s) ? msg ?? `${FIELD_LABELS[k]} is not valid` : null));
  const oneOf = (k: EmployeeField, opts: readonly string[]) => field(k, (s) => (opts.includes(s) ? null : `Choose a ${FIELD_LABELS[k].toLowerCase()}`));
  const date = (k: EmployeeField) => field(k, (s) => (parseIsoDate(s) ? null : 'Pick a date'));

  oneOf('registrationType', REGISTRATION_TYPES);
  if (!has('registrationType') && mode === 'submit') v.registrationType = 'NEW';
  text('existingUin', 20, /^[A-Za-z]{1,5}\d{3,10}$/, 'Employee number looks wrong, e.g. GP004512');
  if (v.existingUin) v.existingUin = String(v.existingUin).toUpperCase();

  text('name', 80, NAME_RE, 'Name: letters, spaces, dot, apostrophe or hyphen only');
  text('fatherOrSpouseName', 80, NAME_RE, 'Name: letters, spaces, dot, apostrophe or hyphen only');
  oneOf('gender', GENDERS);
  date('dob');
  field('mobile', (s) => (isValidMobile(s) ? null : 'Enter a 10-digit mobile number starting 6–9'), normalizeMobile);

  field('aadhaar', (s) => (isValidAadhaar(s) ? null : 'Aadhaar must be 12 digits and pass the checksum'), normalizeDigits);
  // optional; Indian passports are one letter and seven digits (A1234567) – the error names the character at fault
  field('passportNumber', (s) => passportProblem(s), normalizePassport);
  // always the employee's own PAN: 4th letter P (Individual); a company / firm / trust … PAN is refused by name
  field('pan', (s) => employeePanProblem(s), (s) => normalizePan(s).replace(/\s/g, ''));

  field('bankAccount', (s) => (isValidAccountNumber(s) ? null : 'Account number: 9–18 digits'), normalizeDigits);
  field('ifsc', (s) => (isValidIfsc(s) ? null : 'IFSC format is AAAA0XXXXXX'), normalizeIfsc);
  text('bankName', 80);
  text('accountHolderName', 80, NAME_RE, 'Name: letters, spaces, dot, apostrophe or hyphen only');

  // on the Companies list and switched on: checked by the API (checkLinks)
  field('company', (s) => (COMPANY_CODE_RE.test(s.toUpperCase()) ? null : 'Choose a company'), (s) => s.toUpperCase());
  field('siteCode', (s) => (/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(s.toUpperCase()) ? null : 'Choose a site'), (s) => s.toUpperCase());
  text('contractorId', 40);
  text('shiftId', 40);
  if (has('contractorId') && !v.contractorId) v.contractorId = '';
  text('designationId', 40);
  oneOf('category', EMPLOYEE_CATEGORIES);
  oneOf('skill', SKILL_LEVELS);
  date('doj');
  field(
    'dailyWage',
    (s) => {
      const n = Number(s);
      return Number.isFinite(n) && n > 0 && n <= 100000 ? null : 'Enter the daily wage in ₹';
    },
    (s) => Math.round(Number(s) * 100) / 100,
  );
  field('pfNumber', (s) => (PF_NUMBER_RE.test(normalizePfNumber(s)) ? null : 'PF number is 22 characters, e.g. GJAHD00123450000012345'), normalizePfNumber);
  text('uan', 12, /^\d{12}$/, 'UAN is 12 digits');
  text('esicIp', 10, /^\d{10}$/, 'ESIC IP number is 10 digits'); // 10 digits (04 Dec 2026; was 10–17)

  date('medicalDate');
  date('medicalExpiry');
  date('policeDate');
  date('policeExpiry');

  text('currentAddress', 300);
  text('permanentAddress', 300);
  text('emergencyName', 80, NAME_RE, 'Name: letters, spaces, dot, apostrophe or hyphen only');
  field('emergencyMobile', (s) => (isValidMobile(s) ? null : 'Enter a 10-digit mobile number starting 6–9'), normalizeMobile);
  text('nomineeName', 80, NAME_RE, 'Name: letters, spaces, dot, apostrophe or hyphen only');
  oneOf('nomineeRelation', NOMINEE_RELATIONS);
  field('nomineeMobile', (s) => (isValidMobile(s) ? null : 'Enter a 10-digit mobile number starting 6–9'), normalizeMobile);
  field('nomineeAadhaar', (s) => (isValidAadhaar(s) ? null : 'Aadhaar must be 12 digits and pass the checksum'), normalizeDigits);

  // ---- rules across fields ----
  const val = (k: EmployeeField) => (v[k] !== undefined ? v[k] : raw[k]) as string | undefined;
  const dob = val('dob');
  const doj = val('doj');
  if (dob && !errors.dob && parseIsoDate(dob)) {
    const onDate = doj && parseIsoDate(doj) ? doj : today;
    const age = checkAgeAllowed(dob, onDate);
    if (!age.ok) errors.dob = age.reason;
  }
  if (doj && dob && !errors.doj && doj <= dob) errors.doj = 'Joining date must be after date of birth';
  // emergency contact must be someone else's phone (HR, 03 Dec 2026)
  const own = val('mobile');
  const emergency = val('emergencyMobile');
  if (own && emergency && !errors.mobile && !errors.emergencyMobile && normalizeMobile(own) === normalizeMobile(emergency)) {
    errors.emergencyMobile = EMERGENCY_SAME_AS_OWN;
  }
  // the nominee is someone else: not the employee's own mobile or Aadhaar (04 Dec 2026)
  const nomineeMobile = val('nomineeMobile');
  if (own && nomineeMobile && !errors.mobile && !errors.nomineeMobile && normalizeMobile(own) === normalizeMobile(nomineeMobile)) {
    errors.nomineeMobile = NOMINEE_SAME_AS_OWN_MOBILE;
  }
  const ownAadhaar = val('aadhaar');
  const nomineeAadhaar = val('nomineeAadhaar');
  if (ownAadhaar && nomineeAadhaar && !errors.aadhaar && !errors.nomineeAadhaar && normalizeDigits(ownAadhaar) === normalizeDigits(nomineeAadhaar)) {
    errors.nomineeAadhaar = NOMINEE_SAME_AS_OWN_AADHAAR;
  }
  for (const [from, to] of [
    ['medicalDate', 'medicalExpiry'],
    ['policeDate', 'policeExpiry'],
  ] as const) {
    const a = val(from);
    const b = val(to);
    if (a && b && !errors[to] && b <= a) errors[to] = 'Expiry must be after the issue date';
    const limit = o.certificateLimit || today;
    if (a && !errors[from] && a > limit) errors[from] = limit === today ? 'Cannot be in the future' : `Cannot be after the new joining date (${ddmmyyyy(limit)})`;
    if (mode === 'submit' && b && !errors[to] && b < today) errors[to] = 'Has expired – get a fresh certificate';
  }
  if (mode === 'submit') {
    const type = (v.registrationType ?? raw.registrationType ?? 'NEW') as string;
    if (type === 'EXISTING' && !val('existingUin')) errors.existingUin = 'Enter the number this employee already has';
  }

  return { value: v as Partial<EmployeeInput>, errors };
}

export const EMERGENCY_SAME_AS_OWN = "Must be different from the employee's own mobile";
export const NOMINEE_SAME_AS_OWN_MOBILE = "Must be the nominee's number, not the employee's own mobile";
export const NOMINEE_SAME_AS_OWN_AADHAAR = "This is the employee's own Aadhaar – enter the nominee's";
export const EMERGENCY_IS_EMPLOYEE = "This is another employee's own mobile number – use a family member's or friend's number";

export const docLabel = (d: DocType) => DOC_TYPES.find((x) => x.code === d)?.label ?? d;

// ---------------- earlier periods of work (05 Dec 2026) ----------------

/**
 * A finished period of work with the group, written when the employee is marked Exited (05 Dec
 * 2026 – both "Mark exit" and the daily scheduled-exit job): GP number, joining and exit dates,
 * company, site, designation and contractor as they were then, and the reason for leaving.
 * Oldest first; shown as the Service history. A period still running is the record's own
 * joining date (no entry yet). Entries written before 05 Dec 2026 (at rejoin) have only the
 * dates, site and reason.
 */
export interface ServicePeriod {
  doj: string;
  exitDate: string;
  /** site code at the time – may be a site that no longer exists */
  siteCode: string;
  reason: string;
  /** GP number during this period */
  uin?: string;
  company?: string;
  designationId?: string;
  /** designation name at the time (the master may be renamed later) */
  designation?: string;
  contractorId?: string;
  /** contractor name at the time; '' = direct (no contractor) */
  contractor?: string;
}

/** True when the record's own (ended) period is already in its service history. */
export const periodRecorded = (e: { doj: string; exit?: { date: string } | null; previousService?: readonly ServicePeriod[] }) =>
  Boolean(e.exit && (e.previousService ?? []).some((p) => p.doj === e.doj && p.exitDate === e.exit!.date));
export const MAX_SERVICE_PERIODS = 20;
const ddmmyyyy = (d: string) => d.split('-').reverse().join('/');

/**
 * Rejoin (05 Dec 2026): an exited employee called back – typically part of a shutdown crew – keeps
 * the same record, documents and GP number. Only new medical and police certificates are needed
 * (where the site asks for them);
 * everything else is shown filled in and may be corrected. HO approves every rejoin.
 */
export const REJOIN_DOCS = ['MEDICAL', 'POLICE'] as const satisfies readonly DocType[];
export const REJOIN_FIELDS = ['medicalDate', 'medicalExpiry', 'policeDate', 'policeExpiry'] as const satisfies readonly EmployeeField[];
/** most people one "Start rejoin" takes (a shutdown crew is 100–300) */
export const MAX_REJOIN_BATCH = 300;

export interface RejoinInfo {
  startedAt: string;
  by: string;
  byName: string;
  /** the period that ended – now also the last entry of previousService */
  lastExit: { date: string; reason: string };
  /** site before the rejoin (the record held then is kept on the server and put back by "Cancel rejoin") */
  fromSite: string;
  /** field names and "doc:<TYPE>" Site HR changed since the rejoin started; HO checks the KYC groups these touch */
  changed: string[];
}

/**
 * Rejoin rules for the new certificates (those the site asks for – Sites → site settings): each
 * must be issued after the last exit. Returns errors by field (only for dates already filled).
 */
export function rejoinCertificateProblems(e: Partial<Record<(typeof REJOIN_FIELDS)[number], string>>, lastExit: string): Partial<Record<EmployeeField, string>> {
  const errors: Partial<Record<EmployeeField, string>> = {};
  for (const f of ['medicalDate', 'policeDate'] as const) {
    if (e[f] && lastExit && e[f]! <= lastExit) errors[f] = `Must be a new certificate – issued after the exit on ${ddmmyyyy(lastExit)}`;
  }
  return errors;
}

/**
 * Latest issue date allowed for a rejoin's new certificates (05 Dec 2026): the new joining date,
 * which may be later than today (someone leaving on 31 Dec gets certificates in February to come
 * back in March). Undefined (= today) for everything else.
 */
export const rejoinCertificateLimit = (e: { rejoin?: unknown; doj?: string } | null | undefined): string | undefined => (e?.rejoin && e.doj ? e.doj : undefined);

/** Joining date for a rejoin: after the last exit, at most a year ahead. '' when fine. */
export function rejoinDojProblem(doj: string, lastExit: string, today: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(doj)) return 'Enter the new date of joining';
  if (lastExit && doj <= lastExit) return `Must be after the exit on ${ddmmyyyy(lastExit)}`;
  const limit = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  if (doj > limit) return 'Cannot be more than a year ahead';
  return '';
}

/** Last exit date among the earlier periods ('' when none). */
export const lastExitOf = (periods: readonly ServicePeriod[] | undefined) => (periods ?? []).reduce((m, p) => (p.exitDate > m ? p.exitDate : m), '');

/**
 * Checks the list Site HR entered. Errors are keyed "periods" (the list) or "<index>.<field>" (the
 * index in the returned, oldest-first list). `doj`: the new date of joining, when entered – every
 * earlier period must have ended before it.
 */
export function validateServicePeriods(raw: unknown, o: { doj?: string; today: string }): { value: ServicePeriod[]; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!Array.isArray(raw)) return { value: [], errors: { periods: 'Send the list of earlier periods' } };
  if (raw.length > MAX_SERVICE_PERIODS) return { value: [], errors: { periods: `At most ${MAX_SERVICE_PERIODS} earlier periods` } };
  const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
  const value: ServicePeriod[] = raw
    .map((r) => (r && typeof r === 'object' ? (r as Record<string, unknown>) : {}))
    .map((r) => ({ doj: str(r.doj), exitDate: str(r.exitDate), siteCode: str(r.siteCode).toUpperCase(), reason: str(r.reason) }))
    .sort((a, b) => a.doj.localeCompare(b.doj));
  value.forEach((p, i) => {
    if (!parseIsoDate(p.doj)) errors[`${i}.doj`] = 'Pick the joining date';
    else if (p.doj > o.today) errors[`${i}.doj`] = 'Cannot be in the future';
    if (!parseIsoDate(p.exitDate)) errors[`${i}.exitDate`] = 'Pick the exit date';
    else if (p.exitDate > o.today) errors[`${i}.exitDate`] = 'Cannot be in the future';
    else if (!errors[`${i}.doj`] && p.exitDate < p.doj) errors[`${i}.exitDate`] = 'Exit must be on or after joining';
    if (p.siteCode.length > 20) errors[`${i}.siteCode`] = 'Site code is too long';
    if (p.reason.length > 100) errors[`${i}.reason`] = 'Reason is too long (100 characters at most)';
    const prev = value[i - 1];
    if (prev && !errors[`${i}.doj`] && parseIsoDate(prev.exitDate) && p.doj <= prev.exitDate) errors[`${i}.doj`] = `Overlaps the period that ended ${ddmmyyyy(prev.exitDate)}`;
  });
  const last = lastExitOf(value);
  if (o.doj && last && last >= o.doj) {
    const i = value.findIndex((p) => p.exitDate === last);
    errors[`${i}.exitDate`] ??= `Must be before the new joining date (${ddmmyyyy(o.doj)})`;
  }
  return { value, errors };
}

/** One line per period, for the history timeline: "01/04/2019 – 31/03/2022 (SITE-A)". */
export const describePeriods = (periods: readonly ServicePeriod[] | undefined) =>
  (periods ?? []).map((p) => `${ddmmyyyy(p.doj)} – ${ddmmyyyy(p.exitDate)}${p.siteCode ? ` (${p.siteCode})` : ''}`).join('; ');

