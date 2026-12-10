import { useRef, useState, type ReactNode } from 'react';
import { Anchor, Badge, Button, Card, FileButton, Group, Loader, Modal, PasswordInput, Select, SimpleGrid, Stack, Text, TextInput, Textarea, ThemeIcon, UnstyledButton } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconBuildingBank, IconCircle, IconCircleCheckFilled, IconCheck, IconFingerprint, IconId, IconLock, IconScan, IconShieldCheck, IconStethoscope, IconUpload, IconUsers, IconWorld } from '@tabler/icons-react';
import { aadhaarBackNeeded, certificateExpiry, DOC_TYPES, FIELD_LABELS, GENDER_LABELS, GENDERS, rejoinCertificateLimit, validateEmployee, type DocType, type Employee, type EmployeeField, type Gender, type SiteNeeds } from '@hrms/shared';
import { downloadDocument, PICK_TYPES, uploadDocument } from '../employees/Documents.tsx';
import { fmtDate, todayIst, useInvalidateEmployee } from '../employees/data.ts';
import { reducedNote } from '../lib/compressImage.ts';
import { PdfPasswordError, READ_LIMIT_SECONDS, READABLE_DOCS, readDocument, type DocReading, type ReadableDoc } from './readDocument.ts';
import { stopReading } from './ocr.ts';
import { PhotoCard } from './PhotoCapture.tsx';
import { useRotateBeforeUpload } from '../components/RotateBeforeUpload.tsx';
import type { ReadFields } from './parseText.ts';

export type FillValues = Partial<Record<EmployeeField, string>>;

/** short names used in the "read from …" tags on the form */
export const SOURCE_LABEL: Record<ReadableDoc, string> = { AADHAAR: 'Aadhaar (front)', AADHAAR_BACK: 'Aadhaar (back)', PAN: 'PAN card', PASSPORT: 'passport', BANK: 'cheque / passbook', MEDICAL: 'medical certificate', POLICE: 'police certificate', NOMINEE_AADHAAR: "nominee's Aadhaar" };

/** short version for the tile's chip */
const METHOD_CHIP: Record<DocReading['method'], string> = {
  pdf: 'Read from PDF text',
  text: 'Read from printed text',
};

/** One short note on a document tile: an icon and one line, readable size. */
function Note({ color, icon: Icon, children }: { color: 'green' | 'orange' | 'gray'; icon: typeof IconCheck; children: ReactNode }) {
  const c = color === 'gray' ? 'dimmed' : `${color}.8`;
  return (
    <Group gap={6} wrap="nowrap" align="flex-start">
      <Icon size={15} color={`var(--mantine-color-${color === 'gray' ? 'gray-6' : `${color}-7`})`} style={{ flexShrink: 0, marginTop: 2 }} />
      <Text size="sm" c={c} lh={1.35}>{children}</Text>
    </Group>
  );
}

const FIELD_ORDER: (keyof ReadFields & EmployeeField)[] = [
  'name', 'fatherOrSpouseName', 'dob', 'gender', 'aadhaar', 'pan', 'passportNumber', 'permanentAddress',
  'bankAccount', 'ifsc', 'bankName', 'accountHolderName', 'medicalDate', 'medicalExpiry', 'policeDate', 'policeExpiry',
  'nomineeName', 'nomineeAadhaar',
];
/** The key things each document gives – always listed, "not found" when they could not be read. */
const KEY_FIELDS: Record<ReadableDoc, EmployeeField[]> = {
  AADHAAR: ['name', 'dob', 'gender', 'aadhaar'],
  AADHAAR_BACK: ['permanentAddress'],
  PAN: ['pan', 'name', 'fatherOrSpouseName', 'dob'],
  PASSPORT: ['passportNumber', 'name', 'dob', 'gender'],
  BANK: ['bankAccount', 'ifsc', 'bankName', 'accountHolderName'],
  MEDICAL: ['medicalDate', 'medicalExpiry'],
  POLICE: ['policeDate', 'policeExpiry'],
  NOMINEE_AADHAAR: ['nomineeName', 'nomineeAadhaar'],
};
const shortLabel = (k: EmployeeField) => FIELD_LABELS[k].replace(/ \(.*\)$/, '');

const DATE_FIELDS: EmployeeField[] = ['dob', 'medicalDate', 'medicalExpiry', 'policeDate', 'policeExpiry'];
/** a certificate's issue date → its expiry box, filled one year later when the issue date is typed (08 Dec 2026) */
const CERT_EXPIRY_OF: Partial<Record<EmployeeField, EmployeeField>> = { medicalDate: 'medicalExpiry', policeDate: 'policeExpiry' };
const CERT_EXPIRY_FIELDS = Object.values(CERT_EXPIRY_OF);
const spaced = (a: string) => a.replace(/(\d{4})(?=\d)/g, '$1 ');
function show(k: EmployeeField, v: string): string {
  if (!v) return '';
  if (DATE_FIELDS.includes(k)) return fmtDate(v);
  if (k === 'gender') return GENDER_LABELS[v as Gender] ?? v;
  if (k === 'aadhaar' || k === 'nomineeAadhaar') return spaced(v);
  return v;
}
/** numbers kept encrypted: the form shows only the saved masked copy until one is typed */
const isNumber = (k: EmployeeField) => k === 'aadhaar' || k === 'bankAccount' || k === 'nomineeAadhaar';
const same = (k: EmployeeField, a: string, b: string) =>
  isNumber(k) || k === 'pan' || k === 'ifsc'
    ? a.replace(/\s/g, '').toUpperCase() === b.replace(/\s/g, '').toUpperCase()
    : a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

/** The fields shown in the read window: the document's key fields first, then anything else read. */
const fieldsOf = (r: DocReading) => [...KEY_FIELDS[r.doc], ...FIELD_ORDER.filter((k) => r.fields[k as keyof ReadFields] && !KEY_FIELDS[r.doc].includes(k))];
/** nothing at all came out of the document */
const readNothing = (r: DocReading) => !FIELD_ORDER.some((k) => r.fields[k as keyof ReadFields]);
/** a read value as it is typed in the form (Aadhaar with spaces) */
const asInput = (k: EmployeeField, v: string) => (k === 'aadhaar' || k === 'nomineeAadhaar' ? spaced(v.replace(/\s/g, '')) : v);
const UPPER: EmployeeField[] = ['pan', 'ifsc', 'passportNumber'];

/** One editable box in the read window, the right kind for the field (date, gender, number, text). */
function EditBox({ field: k, label, value, onChange, error, description, placeholder }: {
  field: EmployeeField;
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  description?: ReactNode;
  placeholder?: string;
}) {
  const common = { label, error, description, placeholder, inputWrapperOrder: ['label', 'input', 'error', 'description'] as ('label' | 'input' | 'error' | 'description')[] };
  if (DATE_FIELDS.includes(k)) {
    return <DatePickerInput {...common} value={value || null} onChange={(v) => onChange(v ?? '')} valueFormat="DD MMM YYYY" clearable maxDate={k === 'dob' || k === 'medicalDate' || k === 'policeDate' ? new Date() : undefined} />;
  }
  if (k === 'gender') return <Select {...common} data={GENDERS.map((g) => ({ value: g, label: GENDER_LABELS[g] }))} value={value || null} onChange={(v) => onChange(v ?? '')} clearable />;
  if (k === 'permanentAddress') return <Textarea {...common} autosize minRows={2} value={value} onChange={(e) => onChange(e.currentTarget.value)} />;
  const clean = (v: string) =>
    k === 'aadhaar' || k === 'nomineeAadhaar' ? spaced(v.replace(/\D/g, '').slice(0, 12))
      : k === 'bankAccount' ? v.replace(/\D/g, '').slice(0, 18)
      : UPPER.includes(k) ? v.toUpperCase().replace(/\s/g, '')
      : v;
  return (
    <TextInput
      {...common}
      value={value}
      onChange={(e) => onChange(clean(e.currentTarget.value))}
      inputMode={isNumber(k) ? 'numeric' : undefined}
      ff={isNumber(k) ? 'monospace' : undefined}
      autoComplete="off"
      spellCheck={false}
      data-1p-ignore
      data-lpignore="true"
    />
  );
}

/**
 * One side of a "the document disagrees with the form" choice (07 Dec 2026, made compact the same day):
 * a radio mark, where the value is from in small letters, and the value itself.
 */
function ChoiceCard({ source, value, selected, onPick }: { source: ReactNode; value: string; selected: boolean; onPick: () => void }) {
  return (
    <UnstyledButton
      role="radio"
      aria-checked={selected}
      onClick={onPick}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 12px',
        borderRadius: 8,
        border: `1.5px solid ${selected ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`,
        background: selected ? 'var(--mantine-primary-color-light)' : undefined,
      }}
    >
      {selected ? (
        <IconCircleCheckFilled size={20} color="var(--mantine-primary-color-filled)" style={{ flexShrink: 0 }} />
      ) : (
        <IconCircle size={20} color="var(--mantine-color-gray-5)" style={{ flexShrink: 0 }} />
      )}
      <div style={{ minWidth: 0 }}>
        <Text size="xs" c="dimmed" lh={1.2}>{source}</Text>
        <Text size="sm" fw={600} lh={1.35} style={{ wordBreak: 'break-word' }}>{value || '—'}</Text>
      </div>
    </UnstyledButton>
  );
}

/** a small heading over one group of fields in the read window */
const SectionTitle = ({ children }: { children: ReactNode }) => (
  <Text size="xs" fw={700} tt="uppercase" c="dimmed" style={{ letterSpacing: 0.4 }}>{children}</Text>
);

const TILE: Record<ReadableDoc, { icon: typeof IconId; hint: string; optional?: boolean }> = {
  AADHAAR: { icon: IconFingerprint, hint: 'Front of the card – gives name, date of birth, gender and the Aadhaar number. An e-Aadhaar PDF has both sides: upload it here and the back is not needed.' },
  AADHAAR_BACK: { icon: IconFingerprint, hint: 'Back of the card – gives the address.' },
  PAN: { icon: IconId, hint: 'Optional – only if the employee has a PAN. Gives PAN, name, father’s name and date of birth.', optional: true },
  PASSPORT: { icon: IconWorld, hint: 'Optional – only if the employee has a passport. The photo page gives passport number, name, date of birth and gender; the last page the father’s name.', optional: true },
  BANK: { icon: IconBuildingBank, hint: 'Cancelled cheque or the first page of the passbook. Gives IFSC, bank, account holder and account number.' },
  MEDICAL: { icon: IconStethoscope, hint: 'Medical fitness certificate. Gives the issue (examination) date; the expiry is the printed one, else one year from the issue date.' },
  POLICE: { icon: IconShieldCheck, hint: 'Police verification / clearance certificate. Gives the issue (verification) date; the expiry is the printed one, else one year from the issue date.' },
  NOMINEE_AADHAAR: { icon: IconUsers, hint: 'Upload it to fill the nominee’s name and Aadhaar number. If it cannot be read, type them in the boxes.', optional: true },
};

/**
 * "Documents & photo" step (03–04 Dec 2026; the photo joined it 07 Dec 2026): Site HR takes the
 * passport photograph and uploads the Aadhaar card, PAN card and cheque / passbook first. Each is saved as the employee's document and read on this device – text only
 * (pdf.js / Tesseract, no QR codes, no cloud service). Values for fields that are still empty are filled in and
 * saved straight away; a value that differs from what is already in the form is shown side by
 * side for Site HR to choose.
 */
export function ScanDocuments({
  employee,
  form,
  onFill,
  needs,
  only,
  sources = {},
  inline = false,
}: {
  employee: Employee;
  form: Record<EmployeeField, string>;
  /** `fromDoc`: the keys whose value is exactly what was read (the rest were typed or corrected) */
  onFill: (values: FillValues, doc: ReadableDoc, fromDoc: EmployeeField[]) => Promise<void>;
  /** what the site asks for – the medical / police tiles show only where needed */
  needs: SiteNeeds;
  /** show only these tiles (a rejoin: the new medical and police certificates) */
  only?: readonly ReadableDoc[];
  /** which document each form value was read from (this visit) – named in the "In the form" choice */
  sources?: Partial<Record<EmployeeField, ReadableDoc>>;
  /** just the tiles, one per row, no intro or photo – placed next to the fields they fill (nominee, 10 Dec 2026) */
  inline?: boolean;
}) {
  const docs = READABLE_DOCS.filter((d) => (d !== 'MEDICAL' || needs.medical) && (d !== 'POLICE' || needs.police) && (!only || only.includes(d)));
  const invalidate = useInvalidateEmployee();
  const [busy, setBusy] = useState<{ doc: ReadableDoc; msg: string } | null>(null);
  const [reading, setReading] = useState<DocReading | null>(null);
  /** the values in the read window's boxes – what will be saved */
  const [edits, setEdits] = useState<FillValues>({});
  /** what the last read of each document did */
  const [results, setResults] = useState<Partial<Record<ReadableDoc, { filled: EmployeeField[]; same: EmployeeField[]; differs: EmployeeField[]; notes: string[]; reading: DocReading }>>>({});
  /** a password-protected PDF (e-Aadhaar) waiting for its password */
  const [locked, setLocked] = useState<{ doc: ReadableDoc; file: Blob; wrong: boolean } | null>(null);
  const [password, setPassword] = useState('');
  const [filling, setFilling] = useState(false);
  /** fields where Site HR chose "Neither is right – type it" */
  const [typing, setTyping] = useState<EmployeeField[]>([]);
  /** expiry boxes Site HR set by hand in this window – a new issue date then leaves them alone */
  const [expiryByHand, setExpiryByHand] = useState<EmployeeField[]>([]);
  /** a picked photo is shown first, to rotate before it is uploaded and read (08 Dec 2026) */
  const turn = useRotateBeforeUpload();

  /** a box changed; a new certificate issue date also sets the expiry to one year later */
  function editField(k: EmployeeField, val: string) {
    if (CERT_EXPIRY_FIELDS.includes(k)) setExpiryByHand((t) => (val ? [...t.filter((x) => x !== k), k] : t.filter((x) => x !== k)));
    const exp = CERT_EXPIRY_OF[k];
    const autoExpiry = exp && val && !expiryByHand.includes(exp) ? certificateExpiry(val) : '';
    setEdits((e) => ({ ...e, [k]: val, ...(exp && autoExpiry ? { [exp]: autoExpiry } : {}) }));
  }

  /** what the form has now for a field (Aadhaar / account: the saved masked number if nothing typed) */
  const current = (k: EmployeeField) =>
    form[k] ||
    (k === 'aadhaar' ? employee.aadhaarMasked ?? '' : k === 'bankAccount' ? employee.bankAccountMasked ?? '' : k === 'nomineeAadhaar' ? employee.nomineeAadhaarMasked ?? '' : '');
  const matchesSaved = (k: EmployeeField, v: string) => {
    const cur = current(k);
    if (!cur) return false;
    // a saved masked number ("XXXX XXXX 2346") can only be compared on its last 4 digits
    if (isNumber(k) && !form[k]) return cur.replace(/\D/g, '').slice(-4) === v.slice(-4);
    return same(k, cur, v);
  };

  /**
   * After a read the window always opens with everything found, as editable boxes (05 Dec 2026):
   * Site HR corrects what was read wrongly and saves; nothing is saved until they press the button.
   * When nothing could be read, the same window asks for the document's fields to be typed.
   */
  async function open(r: DocReading) {
    const found = FIELD_ORDER.filter((k) => r.fields[k as keyof ReadFields]);
    const empty = found.filter((k) => !current(k));
    const differs = found.filter((k) => current(k) && !matchesSaved(k, r.fields[k as keyof ReadFields] as string));
    const same = found.filter((k) => !empty.includes(k) && !differs.includes(k));
    // "differs" here = not applied yet (empty or different); emptied as Site HR fills them
    setResults((x) => ({ ...x, [r.doc]: { filled: [], same, differs: [...empty, ...differs], notes: r.notes, reading: r } }));
    show_(r);
  }

  /**
   * Opens the read window with a box per field: empty fields hold the value read (to be saved),
   * fields that already have a different value keep it (one click puts the read value in),
   * fields not found are empty to type. Every box can be corrected before saving.
   */
  function show_(r: DocReading) {
    const init: FillValues = {};
    for (const k of fieldsOf(r)) {
      const v = r.fields[k as keyof ReadFields] as string | undefined;
      init[k] = v && !current(k) ? asInput(k, v) : form[k] ?? '';
    }
    setEdits(init);
    setTyping([]);
    setExpiryByHand([]);
    setReading(r);
  }

  /** the read in progress; a newer one (or the time limit) makes an older result be ignored */
  const readTicket = useRef(0);

  /**
   * Reads a document and shows what was found; a locked PDF asks for its password first.
   * At most READ_LIMIT_SECONDS: after that the reading is stopped and the window opens empty
   * for the details to be typed (the upload itself is not affected).
   */
  async function read(doc: ReadableDoc, file: Blob, pdfPassword?: string) {
    const ticket = ++readTicket.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    let step = 'Reading the document…';
    const progress = (msg?: string) => {
      if (readTicket.current !== ticket) return;
      if (msg) step = msg;
      const left = Math.max(1, READ_LIMIT_SECONDS - Math.floor((Date.now() - started) / 1000));
      setBusy({ doc, msg: `${step} (stops in ${left} s)` });
    };
    const tick = setInterval(() => progress(), 1000); // the countdown moves even while one step runs
    const limit = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), READ_LIMIT_SECONDS * 1000);
    });
    try {
      const reading = readDocument(doc, file, progress, { password: pdfPassword, certificateLimit: rejoinCertificateLimit(employee) });
      reading.catch(() => undefined); // after the limit its result (or error) is ignored
      const r = await Promise.race([reading, limit]);
      if (readTicket.current !== ticket) return;
      if (r === 'timeout') {
        readTicket.current++;
        stopReading();
        setLocked(null);
        await open({ doc, fields: {}, method: 'text', notes: [], timedOut: true });
        return;
      }
      if (pdfPassword) r.notes.push('This PDF is locked with a password – HO will need the same password to open it. If you can, upload a photo of the card or an unlocked copy instead.');
      setLocked(null);
      await open(r);
    } catch (e) {
      if (e instanceof PdfPasswordError) {
        setPassword('');
        setLocked({ doc, file, wrong: e.wrong });
        return;
      }
      if (readTicket.current !== ticket) return;
      notifications.show({ color: 'orange', title: `Could not read the ${SOURCE_LABEL[doc]}`, message: (e as Error).message, autoClose: 10000 });
    } finally {
      clearTimeout(timer);
      clearInterval(tick);
      // an upload may still be finishing (run() clears this when it is done)
      setBusy((b) => (b?.doc === doc ? { doc, msg: 'Saving the file…' } : b));
    }
  }

  async function run(doc: ReadableDoc, source: 'upload' | 'stored', file?: File | null) {
    if (source === 'upload' && !file) return;
    if (file && !PICK_TYPES.includes(file.type)) {
      notifications.show({ color: 'red', message: 'Only PDF, JPEG or PNG files are allowed' });
      return;
    }
    if (file) {
      file = await turn.check(file, DOC_TYPES.find((d) => d.code === doc)?.label);
      if (!file) return;
    }
    setBusy({ doc, msg: source === 'upload' ? 'Uploading…' : 'Opening the document…' });
    const label = DOC_TYPES.find((d) => d.code === doc)?.label;
    try {
      if (source === 'upload') {
        // the file is saved as the employee's document and read from the original (sharper) copy
        const [up] = await Promise.allSettled([uploadDocument(employee.id, doc, file!), read(doc, file!)]);
        if (up.status === 'fulfilled') {
          invalidate(employee.id);
          notifications.show({ color: 'green', message: `${label} uploaded${up.value.reduced ? ` · ${reducedNote(up.value)}` : ''}` });
        } else notifications.show({ color: 'red', title: `${label} not uploaded`, message: (up.reason as Error).message });
        return;
      }
      await read(doc, await downloadDocument(employee.id, doc));
    } catch (e) {
      notifications.show({ color: 'orange', title: `Could not read the ${SOURCE_LABEL[doc]}`, message: (e as Error).message, autoClose: 10000 });
    } finally {
      setBusy(null);
    }
  }

  async function unlock() {
    if (!locked || !password) return;
    setBusy({ doc: locked.doc, msg: 'Opening the PDF…' });
    try {
      await read(locked.doc, locked.file, password);
    } finally {
      setBusy(null);
    }
  }

  async function fill() {
    if (!reading) return;
    const values: FillValues = Object.fromEntries(changes.map((k) => [k, edits[k]!.trim()]));
    const fromDoc = changes.filter((k) => {
      const v = reading.fields[k as keyof ReadFields] as string | undefined;
      return v && same(k, v, values[k]!);
    });
    setFilling(true);
    try {
      // filled into the form and saved to the draft (RegisterPage.fillFromDocument)
      await onFill(values, reading.doc, fromDoc);
      const doc = reading.doc;
      setResults((x) => {
        const r = x[doc];
        return r ? { ...x, [doc]: { ...r, filled: [...r.filled, ...(Object.keys(values) as EmployeeField[])], differs: r.differs.filter((k) => !(k in values)) } } : x;
      });
      setReading(null);
    } finally {
      setFilling(false);
    }
  }

  // read window: a box per field the document gives (found or not)
  const rows = reading ? fieldsOf(reading) : [];
  const justFilled = reading ? results[reading.doc]?.filled ?? [] : [];
  /** nothing at all could be read – the window becomes "type these yourself" */
  const nothingRead = Boolean(reading) && readNothing(reading!);
  const readOf = (k: EmployeeField) => (reading?.fields[k as keyof ReadFields] as string | undefined) || '';
  /** a box whose value is new: not empty and not what the form has already */
  const changes = rows.filter((k) => {
    const v = (edits[k] ?? '').trim();
    if (!v) return false;
    if (isNumber(k) && !form[k]) return !matchesSaved(k, v.replace(/\s/g, '')) || !current(k);
    return !same(k, v, form[k] ?? '');
  });
  // the same checks as a step save, shown under the boxes while typing
  const editErrors = changes.length ? validateEmployee(Object.fromEntries(changes.map((k) => [k, edits[k]!.trim()])), 'draft', todayIst(), undefined, { certificateLimit: rejoinCertificateLimit(employee) }).errors : {};
  const badChanges = changes.filter((k) => editErrors[k]);
  return (
    <Stack>
      {!inline && <Text size="sm" c="dimmed">
        All of the employee’s documents go here. Take or upload the passport photograph, then upload each card or certificate – a clear photo or a PDF. Each is saved as the employee’s document and read on this computer, and everything read is shown in boxes you can correct before saving. You can also skip the cards and type everything – anything still missing is listed on the Checklist step.
      </Text>}
      {/* the photo is not read, only stored – not part of a rejoin (only the new certificates) */}
      {!only && !inline && <PhotoCard employee={employee} disabled={Boolean(busy)} />}
      <SimpleGrid cols={{ base: 1, md: inline ? 1 : 3 }}>
        {docs.map((doc) => {
          const stored = employee.docs[doc as DocType];
          const label = DOC_TYPES.find((d) => d.code === doc)?.label;
          const mine = busy?.doc === doc;
          const res = results[doc];
          const t = TILE[doc];
          return (
            <Card key={doc} withBorder padding="md" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Group gap="sm" wrap="nowrap" align="flex-start">
                <ThemeIcon variant="light" size="lg" radius="md"><t.icon size={20} /></ThemeIcon>
                <Stack gap={4} style={{ minWidth: 0 }}>
                  <Text fw={600} size="sm">{label}</Text>
                  {stored ? (
                    <Badge size="xs" variant="light" color="green" leftSection={<IconCheck size={10} />}>Uploaded</Badge>
                  ) : (
                    doc === 'AADHAAR_BACK' && !aadhaarBackNeeded(employee) ? (
                      <Badge size="xs" variant="light" color="gray">Not needed – the front is the e-Aadhaar PDF</Badge>
                    ) : (
                      <Badge size="xs" variant="light" color={t.optional ? 'gray' : 'orange'}>{t.optional ? 'Optional' : 'Needed'}</Badge>
                    )
                  )}
                </Stack>
              </Group>
              {mine ? (
                <Group gap={6} wrap="nowrap">
                  <Loader size={14} />
                  <Text size="sm" c="dimmed">{busy.msg}</Text>
                </Group>
              ) : res ? (
                // short notes (07 Dec 2026): how it was read as a chip, then one line per outcome
                (() => {
                  const r = res.reading;
                  if (readNothing(r)) {
                    return (
                      <Stack gap={4}>
                        <Note color="orange" icon={IconAlertTriangle}>{r.timedOut ? `Stopped after ${READ_LIMIT_SECONDS} s` : 'Could not read'} – type the details or upload a clearer photo</Note>
                        <Anchor component="button" size="sm" style={{ alignSelf: 'flex-start' }} onClick={() => show_(r)}>Type the details</Anchor>
                      </Stack>
                    );
                  }
                  const notes = r.notes;
                  const missing = KEY_FIELDS[doc].filter((k) => !r.fields[k as keyof ReadFields]);
                  const allMatch = res.filled.length === 0 && res.differs.length === 0;
                  return (
                    <Stack gap={6}>
                      <Badge size="sm" variant="light" color={r.method === 'text' ? 'orange' : 'green'} style={{ alignSelf: 'flex-start' }}>
                        {METHOD_CHIP[r.method]}{r.method === 'text' ? ' – check it' : ''}
                      </Badge>
                      {allMatch && <Note color="green" icon={IconCheck}>All match the form{res.same.length ? ` (${res.same.length})` : ''}</Note>}
                      {res.filled.length > 0 && <Note color="green" icon={IconCheck}>Filled: {res.filled.map(shortLabel).join(', ')}</Note>}
                      {!allMatch && res.same.length > 0 && <Note color="gray" icon={IconCheck}>Matches: {res.same.map(shortLabel).join(', ')}</Note>}
                      {res.differs.length > 0 && (
                        <Note color="orange" icon={IconAlertTriangle}>
                          {res.differs.length} to check –{' '}
                          <Anchor component="button" size="sm" fw={600} onClick={() => show_(r)}>check and save</Anchor>
                        </Note>
                      )}
                      {missing.length > 0 && <Note color="orange" icon={IconAlertTriangle}>Not found: {missing.map(shortLabel).join(', ')}</Note>}
                      {notes.map((n) => <Note key={n} color="orange" icon={IconAlertTriangle}>{n}</Note>)}
                      <Anchor component="button" size="sm" style={{ alignSelf: 'flex-start' }} onClick={() => show_(r)}>See everything read</Anchor>
                    </Stack>
                  );
                })()
              ) : (
                <Text size="xs" c="dimmed">{t.hint}</Text>
              )}
              <Group gap={6} mt="auto">
                <FileButton onChange={(f) => void run(doc, 'upload', f)} accept={PICK_TYPES.join(',')} disabled={Boolean(busy)}>
                  {(props) => (
                    <Button {...props} size="xs" variant={stored ? 'default' : 'filled'} leftSection={<IconUpload size={14} />} disabled={Boolean(busy)}>
                      {stored ? 'Replace & read' : 'Upload & read'}
                    </Button>
                  )}
                </FileButton>
                {stored && (
                  <Button size="xs" variant="light" leftSection={<IconScan size={14} />} disabled={Boolean(busy)} onClick={() => void run(doc, 'stored')}>
                    Read again
                  </Button>
                )}
              </Group>
            </Card>
          );
        })}
      </SimpleGrid>
      {turn.modal}

      <Modal
        opened={reading !== null}
        onClose={() => setReading(null)}
        title={reading ? (nothingRead ? `Could not read the ${SOURCE_LABEL[reading.doc]}` : `Read from the ${SOURCE_LABEL[reading.doc]} – check and save`) : ''}
        size="lg"
      >
        {reading && (
          <Stack>
            {(() => {
              // three groups, so only what needs a decision takes space (07 Dec 2026):
              // 1. does not match the form – pick one · 2. new / not found – check or type · 3. same as the form – one line
              const box = (k: EmployeeField, label: ReactNode) => (
                <EditBox
                  key={k}
                  field={k}
                  label={label}
                  value={edits[k] ?? ''}
                  placeholder={isNumber(k) && !form[k] && current(k) ? `Saved: ${current(k).replace(/[Xx]/g, '●')} – leave empty to keep` : !readOf(k) ? `Type it from the ${SOURCE_LABEL[reading.doc]}` : undefined}
                  onChange={(val) => editField(k, val)}
                  error={changes.includes(k) ? editErrors[k] : undefined}
                />
              );
              const conflicts = rows.filter((k) => readOf(k) && current(k) && !matchesSaved(k, readOf(k)));
              const matched = rows.filter((k) => !conflicts.includes(k) && readOf(k) && matchesSaved(k, readOf(k)) && !changes.includes(k));
              const fresh = rows.filter((k) => !conflicts.includes(k) && !matched.includes(k));
              const personClash = conflicts.filter((k) => k === 'name' || k === 'dob' || k === 'gender' || k === 'aadhaar');
              const notes = reading.notes;
              return (
                <Stack gap="md">
                  {nothingRead ? (
                    <Note color="orange" icon={IconAlertTriangle}>
                      {reading.timedOut ? `Reading stopped after ${READ_LIMIT_SECONDS} s.` : 'Nothing could be read – the photo may be blurred, dark or cut off.'} The file is saved; type the details below or upload a clearer photo.
                    </Note>
                  ) : (
                    <Stack gap={6}>
                      <Badge size="sm" variant="light" color={reading.method === 'text' ? 'orange' : 'green'} style={{ alignSelf: 'flex-start' }}>
                        {METHOD_CHIP[reading.method]}{reading.method === 'text' ? ' – check each value' : ''}
                      </Badge>
                      {personClash.length > 0 && (
                        <Note color="orange" icon={IconAlertTriangle}>
                          {personClash.map(shortLabel).join(', ')} {personClash.length === 1 ? 'does' : 'do'} not match the form – make sure this is the employee’s own card.
                        </Note>
                      )}
                      {notes.map((n) => <Note key={n} color="orange" icon={IconAlertTriangle}>{n}</Note>)}
                    </Stack>
                  )}

                  {conflicts.length > 0 && (
                    <Stack gap="sm">
                      <SectionTitle>Does not match the form – pick one</SectionTitle>
                      {conflicts.map((k) => {
                        const v = readOf(k);
                        const cur = current(k);
                        const typed = (edits[k] ?? '').trim();
                        const maskedKeep = isNumber(k) && !form[k]; // only the saved masked number – an empty box keeps it
                        const formPicked = maskedKeep ? typed === '' : same(k, typed, form[k] ?? '');
                        const readPicked = same(k, typed, asInput(k, v));
                        const own = typing.includes(k) || (!formPicked && !readPicked);
                        const src = sources[k];
                        return (
                          <Stack key={k} gap={6}>
                            <Text size="sm" fw={600}>{FIELD_LABELS[k]}</Text>
                            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs" role="radiogroup" aria-label={`${FIELD_LABELS[k]}: which value to keep`}>
                              <ChoiceCard
                                source={src ? `In the form · ${SOURCE_LABEL[src]}` : 'In the form'}
                                value={maskedKeep ? cur.replace(/[Xx]/g, '●') : show(k, cur)}
                                selected={formPicked && !typing.includes(k)}
                                onPick={() => {
                                  setTyping((t) => t.filter((x) => x !== k));
                                  setEdits((e) => ({ ...e, [k]: form[k] ?? '' }));
                                }}
                              />
                              <ChoiceCard
                                source="On this card"
                                value={show(k, v)}
                                selected={readPicked && !typing.includes(k)}
                                onPick={() => {
                                  setTyping((t) => t.filter((x) => x !== k));
                                  setEdits((e) => ({ ...e, [k]: asInput(k, v) }));
                                }}
                              />
                            </SimpleGrid>
                            {own ? (
                              box(k, <Text span size="xs" c="dimmed">Your value</Text>)
                            ) : (
                              <Anchor component="button" type="button" size="xs" c="dimmed" style={{ alignSelf: 'flex-start' }} onClick={() => setTyping((t) => [...t, k])}>
                                Neither is right – type it
                              </Anchor>
                            )}
                          </Stack>
                        );
                      })}
                    </Stack>
                  )}

                  {fresh.length > 0 && (
                    <Stack gap="sm">
                      {(conflicts.length > 0 || matched.length > 0) && <SectionTitle>{nothingRead ? 'Type these' : 'New – check and correct'}</SectionTitle>}
                      {fresh.map((k) =>
                        box(
                          k,
                          <Group gap={6} component="span">
                            {FIELD_LABELS[k]}
                            {!nothingRead && (readOf(k) ? <Badge size="xs" color="blue" variant="light">read</Badge> : <Badge size="xs" color="orange" variant="light">not found</Badge>)}
                          </Group>,
                        ),
                      )}
                    </Stack>
                  )}

                  {matched.length > 0 && (
                    <Note color="green" icon={IconCheck}>
                      {justFilled.length ? 'Saved / same as the form' : 'Same as the form'}: {matched.map(shortLabel).join(', ')}
                    </Note>
                  )}

                  <Text size="xs" c="dimmed">Nothing is saved until you press Save.</Text>
                </Stack>
              );
            })()}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setReading(null)} disabled={filling}>Close – change nothing</Button>
              <Button onClick={() => void fill()} disabled={changes.length === 0 || badChanges.length > 0} loading={filling} leftSection={<IconCheck size={16} />}>
                {badChanges.length ? `Fix ${badChanges.length} box${badChanges.length === 1 ? '' : 'es'} first` : `Save ${changes.length} field${changes.length === 1 ? '' : 's'}`}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
      <Modal opened={locked !== null} onClose={() => setLocked(null)} title="This PDF has a password" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void unlock();
          }}
        >
          <Stack>
            <Text size="sm">
              {locked?.doc === 'AADHAAR' || locked?.doc === 'AADHAAR_BACK'
                ? 'An e-Aadhaar PDF opens with the first 4 letters of the name in CAPITALS followed by the year of birth – for example RAME1990 for Ramesh, born 1990.'
                : 'Enter the password the PDF was saved with.'}
            </Text>
            <PasswordInput
              label="PDF password"
              leftSection={<IconLock size={16} />}
              value={password}
              onChange={(e) => {
                setPassword(e.currentTarget.value);
                if (locked?.wrong) setLocked({ ...locked, wrong: false });
              }}
              error={locked?.wrong ? 'That password is not right – try again' : undefined}
              autoComplete="off"
              data-autofocus
            />
            <Text size="xs" c="dimmed">Used only to open the file on this computer – it is not saved or sent anywhere.</Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setLocked(null)}>Cancel</Button>
              <Button type="submit" disabled={!password} loading={Boolean(busy)}>Open</Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </Stack>
  );
}
