/**
 * Group companies are a list Super Admin keeps on the Companies page (09 Dec 2026 – was this fixed
 * list). These two are only the starting rows, written the first time the list is read; each
 * company then has its own employee-number prefix and counter (companies.ts).
 */
export const BUILT_IN_COMPANIES = [
  { code: 'VE', name: 'Vishal Enterprise' },
  { code: 'VEPL', name: 'Vrishal Engineering Pvt. Ltd.' },
] as const;
/** A company's code as stored on sites and employees, e.g. VE. */
export type CompanyCode = string;
/** 2–10 capital letters or digits, starting with a letter. */
export const COMPANY_CODE_RE = /^[A-Z][A-Z0-9]{1,9}$/;

/** Employee lifecycle (plan.md 2.1). */
export const EMPLOYEE_STATUS = [
  'DRAFT',
  'PENDING_APPROVAL',
  'REJECTED',
  'APPROVED',
  'ACTIVE',
  'EXITED',
] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUS)[number];

/** "Category grade" on the designation list. LABOUR is shown as Workmen (the code stays for saved records). */
export const EMPLOYEE_CATEGORIES = ['STAFF', 'LABOUR', 'MANAGEMENT'] as const;
export type EmployeeCategory = (typeof EMPLOYEE_CATEGORIES)[number];
export const CATEGORY_LABELS: Record<EmployeeCategory, string> = { STAFF: 'Staff', LABOUR: 'Workmen', MANAGEMENT: 'Management' };

export const SITE_TYPES = ['HEAD_OFFICE', 'WORKSHOP', 'SITE'] as const;
export type SiteType = (typeof SITE_TYPES)[number];

/** Documents required for KYC (plan.md 2.3). PDF / JPEG only. */
export const DOC_TYPES = [
  { code: 'AADHAAR', label: 'Aadhaar card – front' }, // name, DOB, gender, number (or the whole e-Aadhaar PDF)
  { code: 'AADHAAR_BACK', label: 'Aadhaar card – back' }, // address (07 Dec 2026); not needed with an e-Aadhaar PDF
  { code: 'PAN', label: 'PAN card' },
  { code: 'PASSPORT', label: 'Passport' }, // optional, like the PAN card (04 Dec 2026)
  { code: 'BANK', label: 'Cancelled cheque / Bank passbook' },
  { code: 'MEDICAL', label: 'Medical certificate' },
  { code: 'POLICE', label: 'Police verification certificate' }, // where the site asks for it (04 Dec 2026)
  { code: 'PHOTO', label: 'Passport photograph' },
  { code: 'NOMINEE_AADHAAR', label: "Nominee's Aadhaar card" }, // optional (04 Dec 2026)
] as const;
export type DocType = (typeof DOC_TYPES)[number]['code'];

export const DOC_MIME_TYPES = ['application/pdf', 'image/jpeg'] as const;
export const DOC_MAX_BYTES = 5 * 1024 * 1024;

/** Minimum / maximum age at registration (VE/HR/01 §5 item 18). */
export const MIN_AGE = 18;
export const MAX_AGE = 60; // was 58 until 04 Dec 2026

/** Default serial number format (plan.md 2.1a). Editable by Super Admin. */
export const DEFAULT_UIN_PREFIX = 'GP';
export const DEFAULT_UIN_DIGITS = 6;
