import { CERTIFICATE_VALIDITY_MONTHS, certificateExpiry, isIndividualPan, PAN_HOLDER_TYPES } from '@hrms/shared';
import { readText } from './ocr.ts';
import { parseAadhaarText, parseBankText, parseCertificateText, parsePanText, parsePassportText, type ReadFields } from './parseText.ts';

/** Documents whose details can be read into the registration form. */
export const READABLE_DOCS = ['AADHAAR', 'AADHAAR_BACK', 'PAN', 'PASSPORT', 'BANK', 'MEDICAL', 'POLICE', 'NOMINEE_AADHAAR'] as const;
export type ReadableDoc = (typeof READABLE_DOCS)[number];

export interface DocReading {
  doc: ReadableDoc;
  fields: ReadFields;
  /** How it was read – shown to Site HR: a PDF's own text is exact, text read from a picture ("text") needs a closer look. */
  method: 'text' | 'pdf';
  notes: string[];
  /** reading was stopped at the time limit – nothing read, the details are typed instead */
  timedOut?: boolean;
}

/** A read that takes longer than this is stopped and the details are typed instead (05 Dec 2026: 10 s; 07 Dec 2026: 15 s). */
export const READ_LIMIT_SECONDS = 15;

export { PdfPasswordError } from './pdfPassword.ts';

/** Text of the document; `exact` when it came from inside a PDF rather than from a picture. */
type TextSource = (good: (text: string) => boolean) => Promise<{ text: string; exact: boolean }>;

/**
 * Reads one KYC document on this device (decided 03 Dec 2026: no cloud or paid service).
 * Only the text is read (07 Dec 2026 – no QR codes, no turning the photo):
 * PDFs (pdf.js): the PDF's own text (exact – e-Aadhaar, e-PAN, bank PDFs); only a scanned PDF,
 * which has no text inside, has its first two pages drawn and read with Tesseract.
 * Photos: the printed text with Tesseract, read once as the photo stands.
 * `password` opens a protected PDF (e-Aadhaar) – a PdfPasswordError says one is needed.
 */
export async function readDocument(
  doc: ReadableDoc,
  file: Blob,
  onProgress?: (msg: string) => void,
  /** certificateLimit: latest certificate issue date to accept (a rejoin: its new joining date; default today) */
  o: { password?: string; certificateLimit?: string } = {},
): Promise<DocReading> {
  if (doc === 'NOMINEE_AADHAAR') {
    // read like the employee's Aadhaar; only the name and number are kept, as the nominee's
    const r = await readDocument('AADHAAR', file, onProgress, o);
    const fields: ReadFields = {};
    if (r.fields.name) fields.nomineeName = r.fields.name;
    if (r.fields.aadhaar) fields.nomineeAadhaar = r.fields.aadhaar;
    if (!fields.nomineeName) r.notes.push("The nominee's name could not be read – type it from the card.");
    const notes = r.notes.filter((n) => !/^(Date of birth|Gender|Only the year of birth)/.test(n)).map((n) => n.replace('type the full 12-digit number from the card', "type the nominee's full 12-digit number from the card"));
    return { doc, fields, method: r.method, notes };
  }
  let text: TextSource;
  if (file.type === 'application/pdf') {
    onProgress?.('Opening the PDF…');
    const { pdfPages } = await import('./pdf.ts');
    const inside = (await pdfPages(file, { password: o.password })).map((p) => p.text).join('\n');
    text = async (good) => {
      if (inside.replace(/\s/g, '').length > 20 && good(inside)) return { text: inside, exact: true };
      // a scan inside a PDF: draw the pages and read them like photos
      onProgress?.('Drawing the scanned pages…');
      const images = (await pdfPages(file, { password: o.password, images: true })).map((p) => p.image!);
      let best = inside;
      for (const [i, img] of images.entries()) {
        const t = await readText(img, (m) => onProgress?.(images.length > 1 ? `Page ${i + 1}: ${m}` : m));
        if (good(t)) return { text: t, exact: false };
        if (t.length > best.length) best = t;
      }
      return { text: best, exact: false };
    };
  } else if (/^image\/(jpeg|png|webp)$/.test(file.type)) {
    text = async () => ({ text: await readText(file, onProgress), exact: false });
  } else {
    throw new Error('Only photos (JPEG / PNG) and PDFs can be read.');
  }

  const notes: string[] = [];

  if (doc === 'AADHAAR_BACK') {
    // back of the card (07 Dec 2026): the address (and the S/O, D/O, W/O line above it)
    const r = await text((t) => Boolean(parseAadhaarText(t).permanentAddress));
    const t = parseAadhaarText(r.text);
    const fields = stripEmpty({ permanentAddress: t.permanentAddress, fatherOrSpouseName: t.fatherOrSpouseName });
    if (!fields.permanentAddress) notes.push('Address not found – type it from the back of the card, or upload a sharper photo of the back.');
    return { doc, fields, method: r.exact ? 'pdf' : 'text', notes };
  }

  if (doc === 'AADHAAR') {
    const r = await text((t) => Boolean(parseAadhaarText(t).aadhaar));
    const fields: ReadFields = stripEmpty(parseAadhaarText(r.text));
    const last4 = fields.aadhaarLast4;
    if (!fields.aadhaar) {
      notes.push(
        last4
          ? `Only the last 4 digits (${last4}) could be read – type the full 12-digit number from the card (a masked Aadhaar shows only these).`
          : 'The Aadhaar number could not be read – type it from the card.',
      );
    }
    // date of birth and gender are printed on the front – say what to do when missing
    if (!fields.dob) {
      notes.push(
        fields.yearOfBirth
          ? `Only the year of birth (${fields.yearOfBirth}) is printed on this card – enter the full date of birth.`
          : 'Date of birth not found – type it, or upload a sharper photo of the front.',
      );
    }
    if (!fields.gender) notes.push('Gender not found – type it, or upload a sharper photo of the front.');
    delete fields.yearOfBirth;
    return { doc, fields, method: r.exact ? 'pdf' : 'text', notes };
  }

  if (doc === 'PAN') {
    const r = await text((t) => Boolean(parsePanText(t).pan));
    const fields = parsePanText(r.text);
    if (!fields.pan) notes.push('The PAN could not be read – type it from the card.');
    else if (!isIndividualPan(fields.pan)) notes.push(`${fields.pan} is a ${PAN_HOLDER_TYPES[fields.pan[3]] ?? 'non-individual'} PAN (4th letter ${fields.pan[3]}, not P) – upload the employee's own personal PAN card.`);
    return { doc, fields, method: r.exact ? 'pdf' : 'text', notes };
  }

  if (doc === 'PASSPORT') {
    const r = await text((t) => Boolean(parsePassportText(t).passportNumber));
    const { passportExpiry, ...fields } = parsePassportText(r.text);
    if (!fields.passportNumber) notes.push('The passport number could not be read – type it from the passport.');
    if (passportExpiry && passportExpiry < new Date().toISOString().slice(0, 10)) notes.push(`This passport expired on ${passportExpiry.split('-').reverse().join('/')}.`);
    return { doc, fields, method: r.exact ? 'pdf' : 'text', notes };
  }

  if (doc === 'MEDICAL' || doc === 'POLICE') {
    // the certificate's issue date; expiry = the printed one, else "valid for N months" when printed,
    // else the usual one year from the issue date (plan.md 2.1b) – Site HR sees which and can change it
    const upTo = o.certificateLimit && o.certificateLimit > new Date().toISOString().slice(0, 10) ? o.certificateLimit : undefined;
    const r = await text((t) => Boolean(parseCertificateText(t, upTo).issueDate));
    const c = parseCertificateText(r.text, upTo);
    const what = doc === 'MEDICAL' ? 'medical certificate' : 'police verification certificate';
    let expiry = c.expiryDate;
    if (c.issueDate && !expiry) {
      const months = c.validityMonths ?? CERTIFICATE_VALIDITY_MONTHS;
      expiry = certificateExpiry(c.issueDate, months);
      notes.push(
        c.validityMonths
          ? `No expiry date is printed; the certificate says it is valid for ${months % 12 ? `${months} months` : `${months / 12} year${months > 12 ? 's' : ''}`}, so the expiry is set to ${dmy(expiry)}.`
          : `No expiry date is printed, so the expiry is set to one year from the issue date: ${dmy(expiry)}. Change it if the certificate says otherwise.`,
      );
    }
    const fields: ReadFields = doc === 'MEDICAL' ? { medicalDate: c.issueDate, medicalExpiry: expiry } : { policeDate: c.issueDate, policeExpiry: expiry };
    if (!c.issueDate) notes.push(`The issue date of the ${what} could not be read – enter it from the certificate (the expiry is then set to one year later).`);
    else if (expiry && expiry < new Date().toISOString().slice(0, 10)) notes.push(`This ${what} expired on ${dmy(expiry)} – a fresh one is needed before submitting.`);
    return { doc, fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => v)) as ReadFields, method: r.exact ? 'pdf' : 'text', notes };
  }

  const r = await text((t) => Boolean(parseBankText(t).ifsc));
  const fields = parseBankText(r.text);
  if (!fields.ifsc) notes.push('The IFSC could not be read – type it from the cheque / passbook.');
  if (!fields.bankAccount) notes.push('The account number could not be read reliably – type it from the cheque / passbook.');
  return { doc, fields, method: r.exact ? 'pdf' : 'text', notes };
}

const stripEmpty = (o: ReadFields): ReadFields => Object.fromEntries(Object.entries(o).filter(([, v]) => v)) as ReadFields;

const dmy = (iso: string) => iso.split('-').reverse().join('/');
