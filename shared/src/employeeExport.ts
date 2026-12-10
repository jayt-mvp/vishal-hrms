import { CATEGORY_LABELS, type EmployeeCategory } from './constants.ts';
import { GENDER_LABELS, NOMINEE_RELATION_LABELS, STATUS_LABELS, type Employee, type Gender, type NomineeRelation } from './employees.ts';
import { SKILL_LABELS, type SkillLevel } from './masters.ts';

/**
 * Employees export (09 Dec 2026): one row per employee, every registration field plus status, names
 * instead of ids and the key dates. Aadhaar, bank account and nominee Aadhaar are exported masked only
 * (full numbers stay behind "reveal", one employee at a time, audited).
 */
export const EMPLOYEE_EXPORT_COLUMNS = [
  ['GP number', 14],
  ['Status', 14],
  ['Full name', 26],
  ["Father's / spouse's name", 24],
  ['Gender', 9],
  ['Date of birth', 12],
  ['Mobile', 13],
  ['Company', 10],
  ['Company name', 28],
  ['Site code', 10],
  ['Site', 24],
  ['Contractor', 24],
  ['Designation', 22],
  ['Category', 18],
  ['Grade', 12],
  ['Skill level', 13],
  ['Shift', 16],
  ['Date of joining', 13],
  ['Daily wage (₹)', 11],
  ['PF number', 24],
  ['UAN (PF)', 14],
  ['ESIC IP number', 14],
  ['Aadhaar (masked)', 16],
  ['PAN', 12],
  ['Passport number', 13],
  ['Bank account (masked)', 18],
  ['IFSC', 13],
  ['Bank name', 22],
  ['Account holder name', 24],
  ['Medical certificate date', 13],
  ['Medical certificate expiry', 13],
  ['Police verification date', 13],
  ['Police verification expiry', 13],
  ['Current address', 40],
  ['Permanent address', 40],
  ['Emergency contact name', 22],
  ['Emergency contact mobile', 13],
  ['Nominee name', 22],
  ['Nominee relationship', 14],
  ['Nominee mobile', 13],
  ['Nominee Aadhaar (masked)', 16],
  ['Exit date', 12],
  ['Reason for leaving', 24],
  ['Registered on', 12],
  ['Approved on', 12],
  ['Last changed', 12],
] as const;

export const EMPLOYEE_EXPORT_HEADER: readonly string[] = EMPLOYEE_EXPORT_COLUMNS.map(([h]) => h);
export const EMPLOYEE_EXPORT_WIDTHS: readonly number[] = EMPLOYEE_EXPORT_COLUMNS.map(([, w]) => w);

export type ExportCell = string | number | null;

/** Names for the ids stored on employees; a missing one falls back to the id. */
export interface ExportNames {
  company: (code: string) => string;
  site: (code: string) => string;
  contractor: (id: string) => string;
  designation: (id: string) => { name: string; group: string } | undefined;
  shift: (id: string) => string;
}

/** YYYY-MM-DD (or an ISO time) → DD-MM-YYYY, as people type dates in India; '' stays ''. */
export const exportDate = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('-') : '');

export function employeeExportRow(e: Employee, n: ExportNames): ExportCell[] {
  const d = e.designationId ? n.designation(e.designationId) : undefined;
  const row: ExportCell[] = [
    e.uin,
    e.rejoin ? `${STATUS_LABELS[e.status]} (rejoining)` : STATUS_LABELS[e.status],
    e.name,
    e.fatherOrSpouseName,
    GENDER_LABELS[e.gender as Gender] ?? e.gender,
    exportDate(e.dob),
    e.mobile,
    e.company,
    e.company ? n.company(e.company) : '',
    e.siteCode,
    e.siteCode ? n.site(e.siteCode) : '',
    e.contractorId ? n.contractor(e.contractorId) : 'Direct (no contractor)',
    d?.name ?? e.designationId,
    d?.group ?? '',
    CATEGORY_LABELS[e.category as EmployeeCategory] ?? e.category,
    SKILL_LABELS[e.skill as SkillLevel] ?? e.skill,
    e.shiftId ? n.shift(e.shiftId) : '',
    exportDate(e.doj),
    e.dailyWage ?? null,
    e.pfNumber ?? '',
    e.uan,
    e.esicIp,
    e.aadhaarMasked,
    e.pan,
    e.passportNumber,
    e.bankAccountMasked,
    e.ifsc,
    e.bankName,
    e.accountHolderName,
    exportDate(e.medicalDate),
    exportDate(e.medicalExpiry),
    exportDate(e.policeDate),
    exportDate(e.policeExpiry),
    e.currentAddress,
    e.permanentAddress,
    e.emergencyName,
    e.emergencyMobile,
    e.nomineeName,
    NOMINEE_RELATION_LABELS[e.nomineeRelation as NomineeRelation] ?? e.nomineeRelation,
    e.nomineeMobile,
    e.nomineeAadhaarMasked ?? '',
    exportDate(e.exit?.date),
    e.exit?.reason ?? '',
    exportDate(e.createdAt),
    exportDate(e.approval?.at),
    exportDate(e.updatedAt),
  ];
  return row.map((v) => (v === undefined ? '' : v));
}
