import { validateDocumentDetails, type DocumentDetails } from './siteDocs.ts';

/**
 * An employee's other papers (03 Dec 2026) – bond, salary agreement, appointment letter and
 * anything else – kept with the employee next to the KYC documents. Any number of them, at any
 * status; none is needed for approval.
 */
export const EMPLOYEE_DOC_TYPES = [
  { code: 'APPOINTMENT', label: 'Appointment / offer letter' },
  { code: 'SALARY_AGREEMENT', label: 'Salary agreement' },
  { code: 'BOND', label: 'Bond' },
  { code: 'EDUCATION', label: 'Education certificate' },
  { code: 'EXPERIENCE', label: 'Experience / relieving letter' },
  { code: 'NOMINATION', label: 'PF / ESIC nomination' },
  { code: 'OTHER', label: 'Other' },
] as const;
export type EmployeeDocType = (typeof EMPLOYEE_DOC_TYPES)[number]['code'];
export const employeeDocLabel = (t: string) => EMPLOYEE_DOC_TYPES.find((d) => d.code === t)?.label ?? t;

export const EMPLOYEE_DOC_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const EMPLOYEE_DOC_MAX_BYTES = 10 * 1024 * 1024;

export interface EmployeeDocument extends DocumentDetails {
  id: string;
  employeeId: string;
  docType: EmployeeDocType;
  key: string;
  contentType: string;
  size: number;
  fileName: string;
  /** UPLOADING until the file has arrived */
  status: 'UPLOADING' | 'READY';
  uploadedAt: string;
  uploadedBy: string;
  updatedAt: string;
}

export function validateEmployeeDocument(raw: Record<string, unknown>) {
  return validateDocumentDetails(raw, EMPLOYEE_DOC_TYPES) as { value: Partial<EmployeeDocument>; errors: Record<string, string> };
}
