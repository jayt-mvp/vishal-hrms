import { parseIsoDate } from './validators.ts';

/** A site's own paperwork (work orders, client agreements, licences …), kept on the site page. */
export const SITE_DOC_TYPES = [
  { code: 'WORK_ORDER', label: 'Work order / PO' },
  { code: 'AGREEMENT', label: 'Client agreement / contract' },
  { code: 'CLRA_LICENCE', label: 'CLRA labour licence' },
  { code: 'INSURANCE', label: 'Insurance (WC / group)' },
  { code: 'SAFETY', label: 'Safety / work permit' },
  { code: 'GATE_PASS', label: 'Gate pass / entry list' },
  { code: 'OTHER', label: 'Other' },
] as const;
export type SiteDocType = (typeof SITE_DOC_TYPES)[number]['code'];
export const siteDocLabel = (t: string) => SITE_DOC_TYPES.find((d) => d.code === t)?.label ?? t;

export const SITE_DOC_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const SITE_DOC_MAX_BYTES = 10 * 1024 * 1024;
/** Documents expiring within this many days are highlighted. */
export const SITE_DOC_EXPIRY_WARN_DAYS = 30;

export interface SiteDocument {
  id: string;
  siteCode: string;
  docType: SiteDocType;
  title: string;
  /** Licence / PO / policy number */
  number: string;
  issueDate: string;
  expiryDate: string;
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

/** The details every stored paper has (site documents, an employee's other documents). */
export interface DocumentDetails {
  docType: string;
  title: string;
  number: string;
  issueDate: string;
  expiryDate: string;
}

export function validateSiteDocument(raw: Record<string, unknown>): { value: Partial<SiteDocument>; errors: Record<string, string> } {
  return validateDocumentDetails(raw, SITE_DOC_TYPES) as { value: Partial<SiteDocument>; errors: Record<string, string> };
}

/** Type from the given list, title 2–120 characters, optional number and issue / expiry dates. */
export function validateDocumentDetails(raw: Record<string, unknown>, types: readonly { code: string }[]): { value: Partial<DocumentDetails>; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const value: Partial<DocumentDetails> = {};
  const docType = String(raw.docType ?? '');
  if (!types.some((d) => d.code === docType)) errors.docType = 'Choose a document type';
  else value.docType = docType;
  const title = String(raw.title ?? '').trim().replace(/\s+/g, ' ');
  if (title.length < 2 || title.length > 120) errors.title = 'Title: 2–120 characters';
  else value.title = title;
  const number = String(raw.number ?? '').trim();
  if (number.length > 60) errors.number = 'Number is too long';
  else value.number = number;
  for (const k of ['issueDate', 'expiryDate'] as const) {
    const d = String(raw[k] ?? '');
    if (d && !parseIsoDate(d)) errors[k] = 'Pick a date';
    else value[k] = d;
  }
  if (value.issueDate && value.expiryDate && value.expiryDate <= value.issueDate) errors.expiryDate = 'Expiry must be after the issue date';
  return { value, errors };
}

/** 'expired' | 'expiring' (within the warning window) | 'ok' | 'none' (no expiry date). */
export function expiryState(expiryDate: string, today: string): 'expired' | 'expiring' | 'ok' | 'none' {
  if (!expiryDate) return 'none';
  if (expiryDate < today) return 'expired';
  const days = Math.round((Date.parse(expiryDate) - Date.parse(today)) / 86400000);
  return days <= SITE_DOC_EXPIRY_WARN_DAYS ? 'expiring' : 'ok';
}
