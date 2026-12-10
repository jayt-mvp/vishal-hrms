import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Box,
  Card,
  Checkbox,
  Divider,
  Group,
  List,
  Loader,
  NumberInput,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Stepper,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconArrowLeft, IconArrowRight, IconCheck, IconDeviceFloppy, IconEye, IconEyeOff, IconGitPullRequest, IconPencil, IconRefresh, IconSend, IconX } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  CORRECTABLE_STATUSES,
  EDITABLE_STATUSES,
  EMERGENCY_SAME_AS_OWN,
  NOMINEE_RELATIONS,
  NOMINEE_RELATION_LABELS,
  NOMINEE_SAME_AS_OWN_AADHAAR,
  NOMINEE_SAME_AS_OWN_MOBILE,
  LOCKED_AFTER_APPROVAL,
  requestedFieldNames,
  CATEGORY_LABELS,
  certificateExpiry,
  EMPLOYEE_CATEGORIES,
  employeePanProblem,
  passportProblem,
  isValidAadhaar,
  EMPTY_EMPLOYEE,
  FIELD_LABELS,
  GENDERS,
  GENDER_LABELS,
  isValidMobile,
  normalizeMobile,
  REQUIRED_DOCS,
  REJOIN_DOCS,
  rejoinCertificateProblems,
  rejoinCertificateLimit,
  EMPLOYEE_DOC_TYPES,
  EMPLOYEE_DOC_MIME_TYPES,
  EMPLOYEE_DOC_MAX_BYTES,
  MIN_AGE,
  MAX_AGE,
  requiredDocsFor,
  requiredFieldsFor,
  draftMissing,
  DRAFT_EXPIRY_HOURS,
  siteCompanies,
  siteNeeds,
  type SiteNeeds,
  SKILL_LABELS,
  SKILL_LEVELS,
  docLabel,
  genderShifts,
  validateEmployee,
  type DocType,
  type Employee,
  type EmployeeField,
  type EmployeeInput,
  type StatutoryRates,
} from '@hrms/shared';
import { api, ApiError } from '../lib/api.ts';
import { companyName, companyOptions, useCompanies } from '../lib/companies.ts';
import { tidyKeepingCaret } from '../lib/caret.ts';
import { MobileInput } from '../components/MobileInput.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { useAuth } from '../auth/useAuth.ts';
import { DocumentList } from '../employees/Documents.tsx';
import { CorrectionReasonModal } from '../employees/CorrectionReason.tsx';
import { DocumentsPanel } from '../components/DocumentsPanel.tsx';
import { StatusBadge } from '../employees/StatusBadge.tsx';
import { ageFrom, fmtDate, fmtDateTime, todayIst, useEmployee, useInvalidateEmployee, useLookups } from '../employees/data.ts';
import { PiiValue } from '../employees/PiiReveal.tsx';
import { RequestChanges } from '../employees/ChangeRequest.tsx';
import { ExistingMatchAlert, existingOf, type ExistingMatch } from '../employees/ExistingMatch.tsx';
import { discardOnClose, holdOpen, isOpen, primeHeaders } from '../employees/unfinished.ts';
import { shiftLabel, useShifts } from '../shifts/data.ts';
import { ScanDocuments, SOURCE_LABEL, type FillValues } from '../kyc/ScanDocuments.tsx';
import type { ReadableDoc } from '../kyc/readDocument.ts';
import { bankFromIfsc, bankNameForIfsc } from '../kyc/parseText.ts';
import { EmployeeAvatar } from '../components/EmployeeAvatar.tsx';

type Form = Record<EmployeeField, string>;
type Errors = Partial<Record<string, string>>;

const STEPS: { label: string; description: string; fields: EmployeeField[] }[] = [
  { label: 'Site', description: 'Site & company', fields: ['siteCode', 'company'] },
  { label: 'Docs & photo', description: 'Take the passport photograph and upload Aadhaar, PAN, passport, cheque / passbook, the certificates the site asks for and the nominee’s Aadhaar – check what was read, correct it and save', fields: [] },
  { label: 'Personal', description: 'Name, DOB, mobile', fields: ['name', 'fatherOrSpouseName', 'gender', 'dob', 'mobile'] },
  { label: 'KYC & bank', description: 'Aadhaar, PAN, account', fields: ['aadhaar', 'pan', 'passportNumber', 'bankAccount', 'ifsc', 'bankName', 'accountHolderName'] },
  { label: 'Employment', description: 'Role, shift, wage', fields: ['designationId', 'category', 'skill', 'contractorId', 'shiftId', 'doj', 'dailyWage', 'pfNumber', 'uan', 'esicIp'] },
  {
    label: 'Compliance',
    description: 'Medical, police, contacts, nominee',
    fields: ['medicalDate', 'medicalExpiry', 'policeDate', 'policeExpiry', 'currentAddress', 'permanentAddress', 'emergencyName', 'emergencyMobile', 'nomineeName', 'nomineeRelation', 'nomineeMobile', 'nomineeAadhaar'],
  },
  { label: 'Checklist', description: 'What is still needed, consent and any other papers', fields: [] },
  { label: 'Review', description: 'Check & submit', fields: [] },
];
/**
 * step numbers: 0 Site · 1 Documents & photo · 2 Personal · 3 KYC & bank · 4 Employment · 5 Compliance · 6 Checklist · 7 Review
 * (07 Dec 2026: every document, the photo included, is collected on step 1; step 6 is the checklist of
 * what is still missing plus consent – the usual onboarding pattern, so nothing is asked for twice)
 */
const DOCS_STEP = 6;
const REVIEW_STEP = 7;
/**
 * Approved / active employees (05 Dec 2026): not the registration steps but a plain edit screen –
 * section tabs and one "Save changes" for whatever was edited in any section. No document reading
 * and no submit; Site HR's change request adds "Your request" (review and send to HO).
 */
const EDIT_SECTIONS = [0, 2, 3, 4, 5, DOCS_STEP];
const EDIT_FIELDS = STEPS.flatMap((s) => s.fields);
const EDIT_LABEL: Record<number, string> = { [DOCS_STEP]: 'Documents', [REVIEW_STEP]: 'Your request' };
const stepOf = (f: string) => {
  if (f === 'docs' || f === 'consent' || f === 'PAN' || REQUIRED_DOCS.includes(f as DocType)) return DOCS_STEP;
  const i = STEPS.findIndex((s) => s.fields.includes(f as EmployeeField));
  return i < 0 ? REVIEW_STEP : i;
};

/** Numbers kept encrypted: the form starts empty and shows the saved masked number as a hint. */
const SECRET_FIELDS = ['aadhaar', 'bankAccount', 'nomineeAadhaar'] as const;
type SecretField = (typeof SECRET_FIELDS)[number];
const isSecret = (k: string): k is SecretField => (SECRET_FIELDS as readonly string[]).includes(k);

const toForm = (e: Employee | undefined): Form => {
  const base = { ...EMPTY_EMPLOYEE, ...(e ?? {}) } as unknown as Record<string, unknown>;
  const out = {} as Form;
  for (const k of Object.keys(EMPTY_EMPLOYEE) as EmployeeField[]) out[k] = base[k] == null ? '' : String(base[k]);
  for (const k of SECRET_FIELDS) out[k] = '';
  return out;
};

const fieldErrors = (e: unknown): Errors => {
  const f = e instanceof ApiError ? (e.details as { fields?: Errors } | undefined)?.fields : undefined;
  return f ?? { form: (e as Error).message };
};

/** Issue date → its expiry field (filled one year later – plan.md 2.1b). */
const CERT_EXPIRY_OF: Partial<Record<EmployeeField, EmployeeField>> = { medicalDate: 'medicalExpiry', policeDate: 'policeExpiry' };
const CERT_EXPIRY_FIELDS = Object.values(CERT_EXPIRY_OF) as EmployeeField[];
const EXPIRY_HINT = 'Usually one year from the issue date – filled in from it; change it if the certificate says otherwise';

export function RegisterPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { me, can } = useAuth();
  const q = useEmployee(id);
  const lookups = useLookups();
  const companies = useCompanies().data;
  const invalidate = useInvalidateEmployee();
  const statutory = useQuery({ queryKey: ['settings', 'statutory'], queryFn: () => api<{ current: StatutoryRates | null }>('/settings/statutory') });

  const emp = q.data;
  const [form, setForm] = useState<Form>(() => toForm(undefined));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  /** the record a duplicate Aadhaar / PAN / number belongs to – shown with "View" */
  const [existing, setExisting] = useState<ExistingMatch | null>(null);
  const [submitErrors, setSubmitErrors] = useState<Errors | null>(null);
  /** fields the user has left at least once – "too short" shows only after that */
  const [blurred, setBlurred] = useState<Set<string>>(new Set());
  const wideStepper = useMediaQuery('(min-width: 1100px)') ?? true;
  /** what the chosen site asks for: medical certificate / police verification (Sites → site) */
  const needsOf = (code: string) => siteNeeds(lookups.sites.data?.find((s) => s.code === code));
  /**
   * Latest certificate issue date: today, or for a rejoin its new joining date – which may be later
   * than today (leaving 31 Dec, certificates in February, back in March).
   */
  const certLimit = rejoinCertificateLimit(emp ? { rejoin: emp.rejoin, doj: form.doj || emp.doj } : null);
  const certPicker = certLimit
    ? { maxDate: certLimit, description: `Issued after the exit on ${fmtDate(emp!.rejoin!.lastExit.date)}, up to the new joining date ${fmtDate(certLimit)}` }
    : { maxToday: true };
  const rawStep = id ? Math.min(Math.max(Number(params.get('step') ?? 1), 0), REVIEW_STEP) : 0;
  const goStep = (n: number) => setParams({ step: String(n) }, { replace: true });

  const flagged = emp?.status === 'REJECTED' ? emp.rejection?.fields ?? [] : [];
  /** approved / active employee opened by the Super Admin: every save is a correction with a reason */
  const correcting = Boolean(emp && CORRECTABLE_STATUSES.includes(emp.status) && can('employee.correct'));
  /** approved / active employee opened by Site HR: saves go into a change request that HO decides */
  const requesting = Boolean(emp && CORRECTABLE_STATUSES.includes(emp.status) && !correcting && can('employee.edit'));
  const cr = requesting ? emp?.changeRequest ?? null : null;
  const requestLocked = cr?.status === 'PENDING';
  const editable = !emp || EDITABLE_STATUSES.includes(emp.status) || correcting || (requesting && !requestLocked);
  /** approved / active employee: edit screen with section tabs instead of the registration steps */
  const editMode = correcting || requesting;
  /** colour of Site HR's change request: being made (orange), with HO (blue), rejected (red) */
  const requestTone = cr?.status === 'REJECTED' ? 'red' : requestLocked ? 'blue' : 'orange';
  const editTabs = requesting ? [...EDIT_SECTIONS, REVIEW_STEP] : EDIT_SECTIONS;
  const step = editMode && !editTabs.includes(rawStep) ? 2 : rawStep;
  /** edit screen: errors in another section open that section */
  const openErrors = (errs: Record<string, string | undefined>) => {
    if (!editMode) return;
    const bad = Object.keys(errs).filter((k) => errs[k]);
    if (!bad.length || STEPS[step].fields.some((f) => bad.includes(f))) return;
    const at = EDIT_SECTIONS.find((n) => STEPS[n].fields.some((f) => bad.includes(f)));
    if (at !== undefined) goStep(at);
  };
  const [reason, setReason] = useState('');
  /** correcting: the save waiting for its reason (asked in a dialog after Save is clicked) */
  const [reasonAsk, setReasonAsk] = useState<{ next: number | null; changes: string[] } | null>(null);
  /** Site HR's change request: "Send to HO" clicked – the reason is asked in a dialog */
  const [sendAsk, setSendAsk] = useState(false);
  /** "Permanent address is the same as current": null until ticked / unticked here (then read from the saved addresses) */
  const [sameAddress, setSameAddress] = useState<boolean | null>(null);
  /** certificate expiry dates Site HR picked by hand – a new issue date then leaves them alone */
  const [expiryByHand, setExpiryByHand] = useState<Partial<Record<EmployeeField, boolean>>>({});
  /**
   * Values typed (or filled from a document and refused) but not saved yet. They stay in the form
   * when the record reloads – e.g. after a document upload or a "Fill from documents" save.
   */
  const [unsaved, setUnsaved] = useState<FillValues>({});
  const [filledFrom, setFilledFrom] = useState<Partial<Record<EmployeeField, ReadableDoc>>>({});
  const [loadedId, setLoadedId] = useState<string | undefined>(undefined);

  /**
   * Kept as a draft only with the basics (draftMissing, 10 Dec 2026). Until then going back, leaving
   * the form or closing the tab deletes it at once – nothing is stored (employees/unfinished.ts).
   */
  const draftGaps = emp && !editMode && editable ? draftMissing(emp) : [];
  /** what each record opened here still lacked when last seen – read when the form is left */
  const gapsOf = useRef<Record<string, string[]>>({});
  if (emp) gapsOf.current[emp.id] = draftGaps;
  useEffect(() => {
    const id = emp?.id;
    if (!id) return;
    const release = holdOpen(id);
    const why = () => `left without the ${(gapsOf.current[id] ?? []).join(', ')}`;
    const unfinished = () => (gapsOf.current[id] ?? []).length > 0;
    void primeHeaders();
    const fresh = setInterval(() => void primeHeaders(), 5 * 60_000); // sign-in tokens expire
    const warn = (ev: BeforeUnloadEvent) => {
      if (unfinished()) ev.preventDefault(); // the browser asks "Leave site?" first
    };
    const closing = () => {
      if (unfinished()) discardOnClose(id, why());
    };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('pagehide', closing);
    return () => {
      clearInterval(fresh);
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('pagehide', closing);
      release();
      if (!unfinished()) return;
      const reason = why();
      // a form back in a moment (development double mount, hot reload) is not a leave
      setTimeout(() => {
        if (isOpen(id)) return;
        api(`/employees/${id}`, { method: 'DELETE', body: { reason } })
          .then(() => {
            invalidate(id);
            notifications.show({ color: 'orange', title: 'Registration not kept', message: `It did not have the ${reason.replace('left without the ', '')} yet, so nothing was saved.`, autoClose: 8000 });
          })
          .catch(() => undefined); // gone already, or the nightly clean-up removes it
      }, 300);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emp?.id]);

  useEffect(() => {
    if (!emp) return;
    // a change request shows its requested values on top of the record
    const { aadhaarMasked: _a, bankAccountMasked: _b, nomineeAadhaarMasked: _n, ...requested } = (requesting && emp.changeRequest?.fields) || {};
    const sameEmployee = loadedId === emp.id;
    if (!sameEmployee) {
      setLoadedId(emp.id);
      setUnsaved({});
      setFilledFrom({});
      setSameAddress(null);
      setExpiryByHand({});
    }
    setForm({ ...toForm({ ...emp, ...requested } as Employee), ...(sameEmployee ? unsaved : {}) });
  }, [emp?.id, emp?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (cr?.reason) setReason(cr.reason);
  }, [cr?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const isLocked = (k: EmployeeField) => correcting && (LOCKED_AFTER_APPROVAL as readonly string[]).includes(k);
  /** the value as saved on the record – the same comparison Save uses to decide what changed */
  const sameAsSaved = (k: EmployeeField, v: string) => {
    if (!emp) return false;
    if (isSecret(k)) return !v; // a hidden number left empty keeps the saved one
    const saved = (toForm(emp) as unknown as Record<string, unknown>)[k];
    return k === 'dailyWage' ? Number(saved || 0) === Number(v || 0) : String(saved ?? '') === String(v ?? '');
  };
  const set = (k: EmployeeField, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
    // typed back to the saved value: no longer an unsaved change (outside a change request, whose values sit on top of the record)
    setUnsaved(({ [k]: _old, ...u }) => (sameAsSaved(k, v) && !(requesting && cr) ? u : { ...u, [k]: v }) as FillValues);
    // typed over a value read from a document: it is no longer "from the document"
    if (filledFrom[k]) setFilledFrom(({ [k]: _gone, ...rest }) => rest);
  };
  /**
   * IFSC typed → bank name from its first 4 letters (ifscBanks.ts, a list in the app – no lookup
   * service). Only fills an empty bank name or one filled from the previous IFSC, so a name Site HR
   * typed is never overwritten; an unknown bank code leaves the name for Site HR to type.
   */
  const setIfsc = (v: string) => {
    set('ifsc', v);
    const bank = bankNameForIfsc(form.ifsc, v, form.bankName);
    if (bank !== undefined) set('bankName', bank);
  };
  /** once saved, a value is no longer "unsaved" */
  function savedFields(fields: string[]) {
    setUnsaved((u) => Object.fromEntries(Object.entries(u).filter(([k]) => !fields.includes(k))) as FillValues);
  }

  /**
   * "Fill N fields" from a document: the ticked values go into the form and are saved to the
   * draft straight away (no Save click needed). A value the draft refuses (e.g. an Aadhaar
   * already registered, an age outside 18–60) stays in the form with its message, unsaved;
   * the others are still saved.
   */
  async function fillFromDocument(values: FillValues, doc: ReadableDoc, fromDoc: EmployeeField[]): Promise<void> {
    const keys = Object.keys(values) as EmployeeField[];
    setForm((f) => ({ ...f, ...values }));
    setUnsaved((u) => ({ ...u, ...values }));
    // "read from …" only on values saved exactly as read; typed / corrected ones lose the tag
    setFilledFrom((ff) => {
      const next = { ...ff };
      for (const k of keys) {
        if (fromDoc.includes(k)) next[k] = doc;
        else delete next[k];
      }
      return next;
    });
    setErrors((e) => ({ ...e, ...Object.fromEntries(keys.map((k) => [k, undefined])) }));
    if (!id) return;
    const body: Record<string, unknown> = { ...values };
    const refused: Errors = {};
    // the same checks as a step save, before sending
    const { errors: errs } = validateEmployee(body, 'draft', todayIst(), undefined, { certificateLimit: certLimit });
    for (const k of keys) {
      if (errs[k]) {
        refused[k] = errs[k];
        delete body[k];
      }
    }
    let saved: string[] = [];
    while (Object.keys(body).length) {
      try {
        await api<Employee>(`/employees/${id}`, { method: 'PUT', body });
        saved = Object.keys(body);
        break;
      } catch (e) {
        // leave out what the server refused (e.g. "Already registered") and save the rest
        const fe = fieldErrors(e);
        const bad = Object.keys(fe).filter((k) => k in body);
        if (!bad.length) {
          refused.form = fe.form ?? (e as Error).message;
          break;
        }
        for (const k of bad) {
          refused[k] = fe[k];
          delete body[k];
        }
      }
    }
    if (saved.length) {
      savedFields(saved);
      invalidate(id);
    }
    setErrors((e) => ({ ...e, ...refused }));
    const notSaved = keys.filter((k) => refused[k]);
    if (saved.length) notifications.show({ color: 'green', message: `${saved.length} field${saved.length === 1 ? '' : 's'} saved (${SOURCE_LABEL[doc]})` });
    if (notSaved.length || refused.form) {
      notifications.show({
        color: 'orange',
        title: notSaved.length ? `${notSaved.length} not saved – check ${notSaved.length === 1 ? 'it' : 'them'} in the form` : 'Not saved',
        message: notSaved.length ? notSaved.map((k) => `${FIELD_LABELS[k]}: ${refused[k]}`).join(' · ') : refused.form,
        autoClose: 12000,
      });
    }
  }

  // Site HR picks from their own sites; all-site roles from every active site
  const siteOpts = useMemo(
    () =>
      (lookups.sites.data ?? [])
        .filter((s) => s.active && (me?.allSites || me?.sites.includes(s.code)))
        .map((s) => ({ value: s.code, label: `${s.code} – ${s.name}` })),
    [lookups.sites.data, me],
  );
  const designationOpts = (lookups.designations.data ?? []).filter((d) => d.active || d.id === form.designationId).map((d) => ({ value: d.id, label: d.name }));
  const contractorOpts = [{ value: '', label: 'Direct (no contractor)' }, ...(lookups.contractors.data ?? []).filter((c) => c.active || c.id === form.contractorId).map((c) => ({ value: c.id, label: c.name }))];
  // every shift of the chosen site can be picked (03 Dec 2026); on Male/Female sites the
  // employee's gender shift is only the default suggestion
  const siteShifts = (useShifts(form.siteCode || undefined).data ?? []).filter((x) => x.siteCode === form.siteCode && (x.active || x.id === form.shiftId));
  const byGender = genderShifts(siteShifts);
  const genderShift = byGender ? (form.gender === 'MALE' ? byGender.MALE : form.gender === 'FEMALE' ? byGender.FEMALE : undefined) : undefined;
  const shiftOpts = siteShifts.map((x) => ({ value: x.id, label: `${shiftLabel(x)}${x.id === genderShift?.id ? ` · suggested for ${form.gender.toLowerCase()}` : ''}` }));
  const pickedShift = siteShifts.find((x) => x.id === form.shiftId);
  const otherGenderTag = form.gender === 'MALE' ? 'FEMALE' : form.gender === 'FEMALE' ? 'MALE' : null;
  const shiftHint = !shiftOpts.length
    ? `No shifts at ${form.siteCode || 'this site'} yet – the Super Admin adds them under Sites → Shifts`
    : pickedShift && otherGenderTag && pickedShift.tags.includes(otherGenderTag)
      ? `Note: this shift is marked for ${otherGenderTag.toLowerCase()} employees`
      : byGender
        ? `Any shift of ${form.siteCode} can be chosen${genderShift ? `; ${genderShift.name} is suggested for ${form.gender.toLowerCase()} employees` : ''}`
        : 'Timings and working hours for attendance';
  useEffect(() => {
    // default: the gender shift on Male/Female sites, otherwise the site's only shift
    const suggested = genderShift ?? (siteShifts.length === 1 ? siteShifts[0] : undefined);
    if (!form.shiftId && suggested) setForm((f) => ({ ...f, shiftId: suggested.id }));
  }, [genderShift?.id, form.shiftId, siteShifts.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const minWage = form.skill && statutory.data?.current ? statutory.data.current.minWages[form.skill as keyof StatutoryRates['minWages']] : null;

  /** Props shared by every input: label, value, error, "flagged by HO". */
  // ---- checks shown while typing, before any save ----
  // emergency contact cannot be the employee's own mobile
  const sameAsOwn =
    Boolean(form.emergencyMobile && form.mobile && isValidMobile(form.emergencyMobile) && normalizeMobile(form.emergencyMobile) === normalizeMobile(form.mobile));
  // format: wrong as soon as the value is complete; "too short" once the user has left the box
  const formatProblem = (k: EmployeeField): string | undefined => {
    const left = blurred.has(k);
    if (k === 'mobile' || k === 'emergencyMobile' || k === 'nomineeMobile') {
      const d = form[k];
      if (!d) return undefined;
      if (!/^[6-9]/.test(d)) return 'Mobile numbers start with 6, 7, 8 or 9';
      if (d.length < 10) return left ? `Enter all 10 digits (${d.length} so far)` : undefined;
      return undefined;
    }
    if (k === 'aadhaar' || k === 'nomineeAadhaar') {
      const d = form[k].replace(/\D/g, '');
      if (!d) return undefined;
      if (/^[01]/.test(d)) return 'Aadhaar numbers do not start with 0 or 1';
      if (d.length < 12) return left ? `Enter all 12 digits (${d.length} so far)` : undefined;
      return isValidAadhaar(d) ? undefined : 'Not a valid Aadhaar number – check the digits against the card';
    }
    if (k === 'pan') {
      // AAAAA9999A with 4th letter P: checked as it is typed – a wrong character or a
      // company / firm / trust … PAN shows at once; "too short" only once the field is left
      return employeePanProblem(form.pan, !left) ?? undefined;
    }
    // A1234567: a wrong character shows at once; "too short" only once the field is left
    if (k === 'passportNumber') return passportProblem(form.passportNumber, !left) ?? undefined;
    return undefined;
  };
  // the nominee is someone else: not the employee's own mobile / Aadhaar (as typed in this form)
  const nomineeSameMobile = Boolean(form.nomineeMobile && form.mobile && isValidMobile(form.nomineeMobile) && normalizeMobile(form.nomineeMobile) === normalizeMobile(form.mobile));
  const nomineeSameAadhaar = Boolean(form.nomineeAadhaar && form.aadhaar && form.nomineeAadhaar.replace(/\D/g, '') === form.aadhaar.replace(/\D/g, ''));
  const addressSame = sameAddress ?? (Boolean(form.currentAddress) && form.permanentAddress === form.currentAddress);
  const live = (k: EmployeeField) =>
    formatProblem(k) ??
    (k === 'emergencyMobile' && sameAsOwn
      ? EMERGENCY_SAME_AS_OWN
      : k === 'nomineeMobile' && nomineeSameMobile
        ? NOMINEE_SAME_AS_OWN_MOBILE
        : k === 'nomineeAadhaar' && nomineeSameAadhaar
          ? NOMINEE_SAME_AS_OWN_AADHAAR
          : emp?.rejoin && (k === 'medicalDate' || k === 'policeDate')
            ? rejoinCertificateProblems({ [k]: form[k] }, emp.rejoin.lastExit.date)[k]
            : undefined);
  const p = (k: EmployeeField) => ({
    label: filledFrom[k] ? `${FIELD_LABELS[k]} · read from ${SOURCE_LABEL[filledFrom[k]!]}` : FIELD_LABELS[k],
    withAsterisk: requiredFieldsFor(needsOf(form.siteCode)).includes(k),
    error: errors[k] ?? live(k) ?? (flagged.includes(k) ? 'Flagged by HO – please check' : undefined),
    disabled: !editable || isLocked(k),
    onBlur: () => setBlurred((b) => (b.has(k) ? b : new Set(b).add(k))),
  });
  const text = (k: EmployeeField, o: { placeholder?: string; description?: string; upper?: boolean; clean?: (s: string) => string; maxLength?: number; onValue?: (v: string) => void } = {}) => (
    <TextInput
      {...p(k)}
      placeholder={o.placeholder}
      description={o.description}
      maxLength={o.maxLength}
      value={form[k]}
      onChange={(e) => {
        const tidy = (v: string) => {
          const u = o.upper ? v.toUpperCase() : v;
          return o.clean ? o.clean(u) : u;
        };
        (o.onValue ?? ((v: string) => set(k, v)))(o.upper || o.clean ? tidyKeepingCaret(e.currentTarget, form[k], tidy) : e.currentTarget.value);
      }}
    />
  );
  /** Aadhaar / account number: hidden like a password; the eye loads the saved number to view or edit. */
  const secret = (k: SecretField, savedMasked: string | undefined, hint: string) => (
    <SecretNumberInput
      fieldProps={p(k)}
      field={k}
      employeeId={emp?.id}
      savedMasked={savedMasked}
      placeholder={savedMasked ? `Saved: ${savedMasked}` : hint}
      value={form[k]}
      onChange={(v) => set(k, v)}
    />
  );
  const date = (k: EmployeeField, o: { maxToday?: boolean; maxDate?: string; description?: string } = {}) => (
    <DatePickerInput
      {...p(k)}
      description={o.description}
      value={form[k] || null}
      onChange={(v) => {
        set(k, v ?? '');
        // an expiry picked by hand is kept when the issue date changes later (cleared = automatic again)
        if (CERT_EXPIRY_FIELDS.includes(k)) setExpiryByHand((m) => ({ ...m, [k]: Boolean(v) }));
        // certificate issue date picked (scan failed, or typed) → expiry one year later, whatever the
        // expiry box held before (an old or scanned value), unless Site HR picked the expiry by hand
        const exp = CERT_EXPIRY_OF[k];
        if (exp && v && !expiryByHand[exp]) set(exp, certificateExpiry(v));
      }}
      valueFormat="DD MMM YYYY"
      maxDate={o.maxDate ? new Date(`${o.maxDate}T00:00:00`) : o.maxToday ? new Date() : undefined}
      clearable
    />
  );
  const select = (k: EmployeeField, data: { value: string; label: string }[], o: { description?: string; onPick?: (v: string) => void } = {}) => (
    <Select
      {...p(k)}
      description={o.description}
      data={data}
      value={form[k] || (k === 'contractorId' ? '' : null)}
      onChange={(v) => {
        set(k, v ?? '');
        o.onPick?.(v ?? '');
      }}
      searchable
      allowDeselect={false}
    />
  );

  /** Saves this step's fields (creates the draft on the first step). */
  async function saveStep(next: number | null, correctionReason?: string) {
    if (requestLocked) {
      if (next !== null) goStep(next); // request is with HO: read-only, just move between steps
      return;
    }
    const fields = editMode ? EDIT_FIELDS : STEPS[step].fields;
    const body: Record<string, unknown> = {};
    for (const k of fields) {
      if (isSecret(k) && !form[k] && emp) continue; // keep the saved number
      body[k] = k === 'dailyWage' ? (form[k] === '' ? null : Number(form[k])) : form[k];
    }
    if (requesting && emp) {
      for (const k of Object.keys(body) as EmployeeField[]) if (isLocked(k)) delete body[k];
      if (form.siteCode !== emp.siteCode) body.shiftId = form.shiftId;
      const saved = toForm(emp) as unknown as Record<string, unknown>;
      const differs = Object.keys(body).some((k) => (isSecret(k) ? Boolean(body[k]) : String(saved[k] ?? '') !== String(body[k] ?? '')));
      // nothing to ask for and no request yet: just move on (no empty request is created)
      if (!differs && (!cr || cr.status === 'REJECTED')) {
        setUnsaved({}); // whatever was typed matches the record again
        if (next !== null) goStep(next);
        else notifications.show({ message: 'Nothing changed' });
        return;
      }
      const { errors: errs } = validateEmployee(body, 'draft', todayIst(), undefined, { certificateLimit: certLimit });
      for (const k of fields) if (!errs[k] && live(k)) errs[k] = live(k)!;
      setErrors(errs);
      openErrors(errs);
      if (Object.keys(errs).length) return;
      setSaving(true);
      setExisting(null);
      try {
        await api<Employee>(`/employees/${id}/change-request`, { method: 'PUT', body });
        savedFields(Object.keys(body));
        invalidate(id);
        if (next !== null) goStep(next);
        else notifications.show({ color: 'green', message: 'Saved in the change request – nothing changes until HO approves' });
      } catch (e) {
        const errs = fieldErrors(e);
        setExisting(existingOf(e));
        setErrors(errs);
        openErrors(errs);
      } finally {
        setSaving(false);
      }
      return;
    }
    if (correcting && emp) {
      // send only what changed (plus the shift when the site moves); nothing changed = nothing to save
      const saved = toForm(emp) as unknown as Record<string, unknown>;
      for (const k of Object.keys(body) as EmployeeField[]) {
        const same = k === 'dailyWage' ? Number(saved[k] || 0) === Number(body[k] || 0) : String(saved[k] ?? '') === String(body[k] ?? '');
        if (isLocked(k) || (same && !isSecret(k))) delete body[k];
      }
      if (form.siteCode !== emp.siteCode) body.shiftId = form.shiftId;
      if (!Object.keys(body).length) {
        setUnsaved({}); // whatever was typed matches the record again
        if (next !== null) goStep(next);
        else notifications.show({ message: 'Nothing changed' });
        return;
      }
    }
    const { errors: errs } = validateEmployee(body, 'draft', todayIst(), undefined, { certificateLimit: certLimit });
    if (step === 0 && !form.siteCode) errs.siteCode = 'Choose the site';
    for (const k of fields) if (!errs[k] && live(k)) errs[k] = live(k)!;
    setErrors(errs);
    openErrors(errs);
    if (Object.keys(errs).length) return;
    // correcting: the changes are valid – now ask why (the dialog calls saveStep again with the reason)
    if (correcting && correctionReason === undefined) {
      setReasonAsk({ next, changes: Object.keys(body).map((k) => FIELD_LABELS[k as EmployeeField] ?? k) });
      return;
    }
    setSaving(true);
    setExisting(null);
    try {
      if (!id) {
        const made = await api<Employee>('/employees', { method: 'POST', body });
        invalidate(made.id);
        notifications.show({ color: 'blue', message: 'Registration started – it is saved as a draft once the name, date of birth, Aadhaar, photo and bank account are in' });
        navigate(`/employees/${made.id}/edit?step=1`, { replace: true });
        return;
      }
      if (fields.length) {
        await api<Employee>(`/employees/${id}`, { method: 'PUT', body: correcting ? { ...body, reason: correctionReason } : body });
        savedFields(Object.keys(body));
        if (correcting) {
          setReason(correctionReason ?? '');
          setReasonAsk(null);
        }
        invalidate(id);
      }
      if (next !== null) goStep(next);
      else notifications.show({ color: 'green', message: correcting ? 'Saved – recorded in the history with your reason' : 'Saved' });
    } catch (e) {
      const errs = fieldErrors(e);
      setExisting(existingOf(e));
      setErrors(errs);
      openErrors(errs);
    } finally {
      setSaving(false);
    }
  }

  /** "Send to HO": first the dialog asking the reason (with what is being asked for), then the send */
  async function sendRequest(given?: string) {
    if (given === undefined) return setSendAsk(true);
    setSaving(true);
    setExisting(null);
    try {
      await api(`/employees/${id}/change-request/submit`, { method: 'POST', body: { reason: given } });
      setReason(given);
      setSendAsk(false);
      invalidate(id);
      notifications.show({ color: 'green', title: 'Sent to HO', message: 'Nothing changes on the employee until HO approves' });
      navigate(`/employees/${id}`);
    } catch (e) {
      const errs = fieldErrors(e);
      setExisting(existingOf(e));
      setErrors(errs);
      notifications.show({ color: 'red', title: 'Could not send', message: Object.values(errs).filter(Boolean)[0] ?? (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function dropRequest() {
    setSaving(true);
    try {
      await api(`/employees/${id}/change-request`, { method: 'DELETE' });
      setUnsaved({}); // the request's values are gone – show the record again
      invalidate(id);
      setReason('');
      notifications.show({ message: requestLocked ? 'Change request withdrawn' : 'Draft change request discarded' });
      navigate(`/employees/${id}`);
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  /** tick = record the employee's consent; untick = withdraw it (draft / rejected only, kept in history) */
  async function recordConsent(given = true) {
    try {
      await api(`/employees/${id}/consent`, { method: 'POST', body: { given } });
      invalidate(id);
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message });
    }
  }

  // server messages from a refused submit are for that version – drop them once the record changes
  useEffect(() => setSubmitErrors(null), [emp?.updatedAt]);

  async function submit() {
    setSaving(true);
    setExisting(null);
    setSubmitErrors(null);
    try {
      const r = await api<Employee>(`/employees/${id}/submit`, { method: 'POST' });
      invalidate(id);
      notifications.show({ color: 'green', title: 'Submitted for approval', message: `${r.name} is now with the HO team` });
      navigate(`/employees/${id}`);
    } catch (e) {
      const errs = fieldErrors(e);
      setExisting(existingOf(e));
      setSubmitErrors(errs);
      setErrors(errs); // also under the fields themselves when a step is opened from the Review list
      const lines = Object.values(errs).filter(Boolean);
      notifications.show({
        color: 'red',
        title: 'Could not submit for approval',
        autoClose: 8000,
        message:
          lines.length > 1 ? (
            <>
              <List size="sm" spacing={2}>{lines.slice(0, 4).map((m) => <List.Item key={m}>{m}</List.Item>)}</List>
              {lines.length > 4 && <Text size="xs" c="dimmed" mt={4}>and {lines.length - 4} more – see the list on this page</Text>}
            </>
          ) : (lines[0] ?? (e as Error).message),
      });
    } finally {
      setSaving(false);
    }
  }

  if (id && q.isLoading) return <Loader />;
  if (id && (q.isError || !emp)) return <Alert color="red">{(q.error as Error)?.message ?? 'Not found'}</Alert>;

  const header = (
    <PageHeader
      title={correcting ? `Edit details: ${emp!.name}` : requesting ? `Request a change: ${emp!.name}` : emp?.rejoin ? `Rejoin: ${emp.name}` : emp ? (emp.name ? `Registration: ${emp.name}` : 'Registration') : 'New registration'}
      crumb={correcting ? 'Edit details' : requesting ? 'Request a change' : emp ? 'Edit registration' : undefined}
      titleAfter={
        correcting ? (
          <Badge color="orange" variant="filled" size="lg" leftSection={<IconPencil size={14} />}>Edit mode</Badge>
        ) : requesting ? (
          <Badge color={requestTone} variant="filled" size="lg" leftSection={<IconGitPullRequest size={14} />}>
            {requestLocked ? 'Waiting for HO' : cr?.status === 'REJECTED' ? 'Request rejected' : 'Change request'}
          </Badge>
        ) : undefined
      }
      avatar={emp ? <EmployeeAvatar employee={emp} size={56} enlarge /> : undefined}
      subtitle={emp ? `Started ${fmtDateTime(emp.createdAt)} by ${emp.createdBy} · ${emp.siteCode}` : 'Enter the employee’s details, upload documents and send for HO approval'}
      actions={emp && <Group gap="xs"><StatusBadge status={emp.status} size="lg" />{emp.submitCount > 1 && <Badge variant="outline">Submission {emp.submitCount}</Badge>}</Group>}
    />
  );

  if (emp && !editable && !requesting) {
    // (approved employees are corrected by the Super Admin – see `correcting`)
    return (
      <>
        {header}
        <Alert color="blue" maw={640}>
          This registration is {emp.status === 'PENDING_APPROVAL' ? 'waiting for HO approval' : 'no longer a draft'} and cannot be edited.{' '}
          <Anchor component={Link} to={`/employees/${emp.id}`}>Open the employee</Anchor>
        </Alert>
      </>
    );
  }

  const age = ageFrom(form.dob);
  const unsavedCount = Object.keys(unsaved).length;
  const savedShift = emp ? siteShifts.find((x) => x.id === emp.shiftId) : undefined;
  const shiftText = savedShift ? shiftLabel(savedShift) : '—';
  /** what this screen can already see is missing – Submit stays off until it is empty */
  const pending = emp ? reviewProblems(emp, shiftText, null, needsOf(emp.siteCode)) : [];
  const needs = needsOf(form.siteCode);
  // "Fill from documents": only while registering (not for corrections / change requests)
  const scanCard = emp && editable && !correcting && !requesting ? <ScanDocuments employee={emp} form={form} onFill={fillFromDocument} needs={needsOf(emp.siteCode)} only={emp.rejoin ? REJOIN_DOCS : undefined} sources={filledFrom} /> : null;
  const body: Record<number, ReactNode> = {
    0: (
      <Stack>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {select('siteCode', siteOpts, {
            description: siteOpts.length ? 'Where the employee works' : 'No active sites for your login – ask the Super Admin',
            onPick: (code) => {
              const s = lookups.sites.data?.find((x) => x.code === code);
              if (s) set('company', s.company);
              if (correcting || requesting) set('shiftId', ''); // the old site's shift does not apply – pick one below
            },
          })}
          {(() => {
            // filled from the site, but can be changed – the employee may be on another company's rolls (08 Dec 2026)
            // a site may have several companies (10 Dec 2026): theirs are listed first
            const atSite = siteCompanies(lookups.sites.data?.find((x) => x.code === form.siteCode));
            const opts = companyOptions(companies, { keep: emp?.company, label: 'name' });
            const rank = (v: string) => (atSite.includes(v) ? atSite.indexOf(v) : atSite.length);
            const siteNames = atSite.map((c) => companyName(companies, c)).join(', ');
            return select('company', [...opts].sort((a, b) => rank(a.value) - rank(b.value)), {
              description: !atSite.length
                ? 'Filled from the site'
                : form.company && !atSite.includes(String(form.company))
                  ? `Not one of the site's companies (${siteNames})`
                  : atSite.length > 1
                    ? `This site has ${atSite.length} companies – choose the one the employee is on the rolls of`
                    : "Filled from the site – change it if the employee is on another company's rolls",
            });
          })()}
          {(correcting || requesting) && emp && form.siteCode !== emp.siteCode && select('shiftId', shiftOpts, { description: `Moving to ${form.siteCode}: choose the shift there` })}
        </SimpleGrid>
      </Stack>
    ),
    1: emp && (
      scanCard ?? (
        <Alert color="gray" maw={640}>
          Reading details from documents is for new registrations. {correcting || requesting ? 'To change a document, use the Documents tab.' : ''}
        </Alert>
      )
    ),
    2: (
      <Stack>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {text('name', { placeholder: 'As printed on the Aadhaar card' })}
          {text('fatherOrSpouseName', { description: 'As on the PAN card' })}
          {select('gender', GENDERS.map((g) => ({ value: g, label: GENDER_LABELS[g] })))}
          {date('dob', { maxToday: true, description: age !== null ? `Age ${age} (allowed ${MIN_AGE}–${MAX_AGE})` : `Age must be ${MIN_AGE}–${MAX_AGE}` })}
          <MobileInput {...p('mobile')} value={form.mobile} onChange={(v) => set('mobile', v)} />
        </SimpleGrid>
      </Stack>
    ),
    3: (
      <Stack>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {secret('aadhaar', emp?.aadhaarMasked, '12 digits')}
          {text('pan', { placeholder: 'ABCPE1234F', upper: true, clean: (v) => v.replace(/[^A-Z0-9]/g, '').slice(0, 10), description: 'The employee’s personal PAN' })}
          {text('passportNumber', { placeholder: 'A1234567', upper: true, clean: (v) => v.replace(/[^A-Z0-9]/g, '').slice(0, 8), description: 'Optional – only if the employee has one' })}
        </SimpleGrid>
        <Divider label="Bank account (for salary)" labelPosition="left" />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {secret('bankAccount', emp?.bankAccountMasked, '9–18 digits')}
          {text('ifsc', { placeholder: 'SBIN0001234', upper: true, onValue: setIfsc, description: 'The bank name fills in from it' })}
          {text('bankName', { description: form.bankName && form.bankName === bankFromIfsc(form.ifsc) ? 'Filled from the IFSC' : form.ifsc.length >= 4 && !bankFromIfsc(form.ifsc) ? 'Bank not known from this IFSC – type it as on the cheque / passbook' : undefined })}
          {text('accountHolderName', { description: 'As on the cheque / passbook' })}
        </SimpleGrid>
      </Stack>
    ),
    4: (
      <Stack>
        {/* Category and skill level come from the designation, so the three sit together (04 Dec 2026) */}
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          {select('designationId', designationOpts, {
            description: designationOpts.length ? 'Fills category and skill level' : 'No designations yet – the Super Admin adds them under Masters',
            onPick: (v) => {
              const d = lookups.designation(v);
              if (d) {
                set('category', d.category);
                set('skill', d.skill);
              }
            },
          })}
          {select('category', EMPLOYEE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })), { description: 'From the designation' })}
          {select('skill', SKILL_LEVELS.map((s) => ({ value: s, label: SKILL_LABELS[s] })), { description: 'From the designation · decides the minimum wage' })}
        </SimpleGrid>
        <Divider />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {select('contractorId', contractorOpts)}
          {select('shiftId', shiftOpts, { description: shiftHint })}
          {date('doj')}
          <NumberInput
            {...p('dailyWage')}
            value={form.dailyWage === '' ? '' : Number(form.dailyWage)}
            onChange={(v) => set('dailyWage', String(v))}
            min={0}
            decimalScale={2}
            prefix="₹ "
            thousandSeparator=","
            description={minWage ? `Gujarat minimum for this skill: ₹${minWage}/day` : 'Everyone is paid a daily wage'}
            error={errors.dailyWage ?? (minWage && form.dailyWage && Number(form.dailyWage) < minWage ? `Below the minimum wage (₹${minWage})` : p('dailyWage').error)}
          />
          {/* needed before submit only where the site asks (Sites → site → PF / ESIC / UAN needed, 10 Dec 2026) */}
          {text('pfNumber', {
            placeholder: 'GJAHD00123450000012345',
            description: needs.pf ? 'PF member ID, 22 characters – this site needs it before submit' : 'PF member ID, 22 characters – optional at this site',
            clean: (v) => v.toUpperCase().replace(/[^A-Z0-9/ -]/g, '').slice(0, 30),
          })}
          {text('uan', {
            placeholder: '12 digits',
            description: needs.uan ? 'PF Universal Account Number – this site needs it before submit' : 'PF Universal Account Number – optional at this site',
            clean: (v) => v.replace(/\D/g, '').slice(0, 12),
          })}
          {text('esicIp', {
            placeholder: '10 digits',
            description: needs.esic ? 'ESIC IP number – this site needs it before submit' : 'Only if already covered by ESIC – optional at this site',
            clean: (v) => v.replace(/\D/g, '').slice(0, 10),
          })}
        </SimpleGrid>
      </Stack>
    ),
    5: (
      <Stack>
        {/* only what this site asks for (Sites → site → Medical / Police needed) */}
        {(needs.medical || needs.police) && (
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            {needs.medical && date('medicalDate', certPicker)}
            {needs.medical && date('medicalExpiry', { description: EXPIRY_HINT })}
            {needs.police && date('policeDate', certPicker)}
            {needs.police && date('policeExpiry', { description: EXPIRY_HINT })}
          </SimpleGrid>
        )}
        {(!needs.medical || !needs.police) && (
          <Text size="sm" c="dimmed">
            {form.siteCode} does not ask for {[!needs.medical && 'a medical certificate', !needs.police && 'police verification'].filter(Boolean).join(' or ')}.
          </Text>
        )}
        <Divider label="Address" labelPosition="left" />
        {/* side by side from tablet width up (08 Dec 2026); the "same as current" tick sits under the permanent address */}
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" verticalSpacing="sm">
          <Textarea
            {...p('currentAddress')}
            autosize
            minRows={2}
            value={form.currentAddress}
            onChange={(e) => {
              const v = e.currentTarget.value;
              set('currentAddress', v);
              if (addressSame) set('permanentAddress', v); // ticked: the permanent address follows
            }}
          />
          <Stack gap={8}>
            <Textarea
              {...p('permanentAddress')}
              disabled={p('permanentAddress').disabled || addressSame}
              autosize
              minRows={2}
              value={form.permanentAddress}
              onChange={(e) => set('permanentAddress', e.currentTarget.value)}
            />
            <Checkbox
              label="Same as current address"
              checked={addressSame}
              disabled={p('permanentAddress').disabled}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                if (!on) {
                  // unticked: the permanent address keeps its text, to be edited (08 Dec 2026)
                  setSameAddress(false);
                  return;
                }
                // ticked: copied from current – but never an empty one over a typed permanent address (08 Dec 2026)
                const current = (form.currentAddress ?? '').trim();
                if (!current) {
                  notifications.show({ color: 'orange', title: 'Current address is empty', message: 'Type the current address first, then tick this box.' });
                  return;
                }
                setSameAddress(true);
                set('permanentAddress', current);
              }}
            />
          </Stack>
        </SimpleGrid>
        <Divider label="Emergency contact" labelPosition="left" />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {text('emergencyName')}
          <MobileInput {...p('emergencyMobile')} value={form.emergencyMobile} onChange={(v) => set('emergencyMobile', v)} />
        </SimpleGrid>
        <Divider label="Nominee" labelPosition="left" />
        <Text size="sm" c="dimmed">The person who receives the employee's dues (PF, wages) – usually a family member.</Text>
        {/* the nominee's card right here (10 Dec 2026 – was only on Documents & photo); the boxes below stay for typing */}
        {emp && editable && !correcting && !requesting && (
          <ScanDocuments employee={emp} form={form} onFill={fillFromDocument} needs={needsOf(emp.siteCode)} only={['NOMINEE_AADHAAR']} sources={filledFrom} inline />
        )}
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {text('nomineeName')}
          {select('nomineeRelation', NOMINEE_RELATIONS.map((r) => ({ value: r, label: NOMINEE_RELATION_LABELS[r] })))}
          <MobileInput {...p('nomineeMobile')} value={form.nomineeMobile} onChange={(v) => set('nomineeMobile', v)} />
          {secret('nomineeAadhaar', emp?.nomineeAadhaarMasked, '12 digits')}
        </SimpleGrid>
      </Stack>
    ),
    6: emp && (
      <Stack>
        {!editMode && (() => {
          // registration: the documents were collected on step 1 – here only what is still missing
          const missing = requiredDocsFor(emp, needs).filter((d) => !emp.docs[d]);
          return missing.length ? (
            <Alert color="orange" icon={<IconAlertTriangle />} title={`${missing.length} needed document${missing.length === 1 ? '' : 's'} still missing`}>
              <Text size="sm">{missing.map(docLabel).join(', ')} – upload {missing.length === 1 ? 'it' : 'them'} below, or go back to Documents &amp; photo to read the details from {missing.length === 1 ? 'it' : 'them'}{missing.includes('PHOTO') ? ' or take the photo with the camera' : ''}.</Text>
              {editable && <Button size="xs" variant="light" color="orange" mt="xs" leftSection={<IconArrowLeft size={14} />} onClick={() => goStep(1)}>Documents &amp; photo</Button>}
            </Alert>
          ) : (
            <Alert color="green" icon={<IconCheck />} title="Every needed document is on file">
              <Text size="sm">Record the employee’s consent below, add any other papers, then go to Review.</Text>
            </Alert>
          );
        })()}
        <Text size="sm" c="dimmed">Clear scans or photos – PDF, JPEG or PNG, up to 5 MB each. Photos are reduced automatically before upload; make sure the text is readable. The HO team checks the details you entered against these.</Text>
        <DocumentList
          grouped={!editMode}
          missingFirst
          employee={emp}
          needs={needsOf(emp.siteCode)}
          editable={editable}
          flagged={flagged}
          correction={correcting ? { reason, onReason: setReason } : undefined}
          request={requesting ? { editable: !requestLocked } : undefined}
        />
        <Card withBorder bg={emp.consent ? 'var(--mantine-color-green-0)' : undefined}>
          <Checkbox
            checked={Boolean(emp.consent)}
            disabled={!editable || correcting || requesting}
            onChange={(e) => void recordConsent(e.currentTarget.checked)}
            label="The employee has agreed to their Aadhaar, PAN and bank details being verified against these documents"
            description={
              emp.consent
                ? emp.consent.byDefault
                  ? `Ticked by default when the registration was started (${emp.consent.byName}, ${fmtDateTime(emp.consent.at)}). Read it out to the employee and untick it if they do not agree.`
                  : `Recorded by ${emp.consent.byName} on ${fmtDateTime(emp.consent.at)}${editable && !correcting && !requesting ? ' · untick to withdraw it (kept in the history)' : ''}`
                : 'Read this out to the employee and tick only with their agreement (Aadhaar Act).'
            }
          />
        </Card>
        {/* any other papers – bond, salary agreement, appointment letter … (optional, 04 Dec 2026) */}
        <div>
          <Title order={5} mb={4}>Other documents</Title>
          <DocumentsPanel
            base={`/employees/${emp.id}/other-documents`}
            queryKey={['employee-other-docs', emp.id]}
            pagingKey="employee-other-documents"
            types={EMPLOYEE_DOC_TYPES}
            canEdit={can('document.upload')}
            intro="Optional – bond, salary agreement, appointment letter or any other paper. Not needed for approval; more can be added later on the employee page."
            empty="No other documents yet."
            numberHint="Bond / agreement / certificate number, if any"
            titlePlaceholder="e.g. Salary agreement 2026"
            mimeTypes={EMPLOYEE_DOC_MIME_TYPES}
            maxBytes={EMPLOYEE_DOC_MAX_BYTES}
            addTitle="Add employee document"
            owner={emp.name || 'this registration'}
          />
        </div>
      </Stack>
    ),
    7: emp && requesting ? (
      <Stack>
        <Text size="sm" c="dimmed">What HO will see. Nothing changes on the employee until HO approves.</Text>
        {cr ? <RequestChanges emp={emp} cr={cr} /> : <Text size="sm" c="dimmed">No changes yet – edit values on the earlier steps or add new document copies.</Text>}
      </Stack>
    ) : emp && (
      <Review
        emp={emp}
        lookups={lookups}
        goStep={goStep}
        errors={submitErrors}
        shiftText={shiftText}
        correcting={correcting}
      />
    ),
  };

  return (
    <>
      {header}
      {emp?.rejoin && (
        <Alert color="grape" icon={<IconRefresh />} mb="md" title={`Rejoining – ${emp.uin}, joining again on ${fmtDate(emp.doj)}`}>
          <Text size="sm">
            Only <b>new medical and police verification certificates</b> are needed (those {emp.siteCode} asks for) – issued after the exit on {fmtDate(emp.rejoin.lastExit.date)}. Upload them here; their dates are read from them (or enter them on the Compliance step).
            Everything else is already filled in from the earlier period – change something only if it changed (HO checks what you change). Then send it from the Review step.
          </Text>
          <Group gap="xs" mt="xs">
            {step !== 1 && <Button size="xs" variant="light" color="grape" onClick={() => goStep(1)}>Upload certificates</Button>}
            {step !== 5 && <Button size="xs" variant="light" color="grape" onClick={() => goStep(5)}>Certificate dates</Button>}
            {step !== REVIEW_STEP && <Button size="xs" variant="light" color="grape" onClick={() => goStep(REVIEW_STEP)}>Review & send</Button>}
          </Group>
        </Alert>
      )}
      {draftGaps.length > 0 ? (
        <Alert color="yellow" icon={<IconAlertTriangle />} title="Not saved as a draft yet" mb="md">
          <Text size="sm">
            Still to add: <b>{draftGaps.join(', ')}</b>. Until these are in, nothing is kept – going back or leaving this
            registration deletes it.
          </Text>
        </Alert>
      ) : (
        emp?.status === 'DRAFT' && !emp.rejoin && !editMode && (
          <Alert color="gray" variant="light" mb="md">
            <Text size="sm">Saved as a draft. Drafts not sent to HO within {DRAFT_EXPIRY_HOURS} hours of the last change are removed automatically at the end of that day.</Text>
          </Alert>
        )
      )}
      {emp?.status === 'REJECTED' && emp.rejection && (
        <Alert color="red" icon={<IconAlertTriangle />} title={`Rejected by ${emp.rejection.by} on ${fmtDateTime(emp.rejection.at)}`} mb="md">
          <Text size="sm">{emp.rejection.remarks}</Text>
          {flagged.length > 0 && (
            <Text size="sm" mt={4}>
              Check: {flagged.map((f) => (FIELD_LABELS as Record<string, string>)[f] ?? docLabel(f as DocType)).join(', ')}
            </Text>
          )}
          <Text size="xs" mt={6}>Fix the flagged items, then submit again from the Review step.</Text>
        </Alert>
      )}
      {/* Super Admin correcting an approved employee: orange frame so the edit screen is not mistaken for the record */}
      <Card className={correcting ? 've-edit-card' : requesting ? `ve-edit-card ve-edit-card--${requestTone}` : undefined}>
        {/* 8 steps on one line: short titles only (the step's description is under its heading);
            on narrow screens only the current step keeps its title */}
        {editMode ? (
          <ScrollArea type="never" mb="lg">
            <Tabs value={String(step)} onChange={(v) => v !== null && goStep(Number(v))}>
              <Tabs.List style={{ flexWrap: 'nowrap' }}>
                {editTabs.map((n) => (
                  <Tabs.Tab
                    key={n}
                    value={String(n)}
                    color={STEPS[n].fields.some((f) => (errors as Record<string, string | undefined>)[f]) ? 'red' : undefined}
                    rightSection={STEPS[n].fields.some((f) => f in unsaved) ? <Box w={6} h={6} bg="orange.6" style={{ borderRadius: '50%' }} aria-label="unsaved changes" /> : undefined}
                  >
                    {EDIT_LABEL[n] ?? STEPS[n].label}
                  </Tabs.Tab>
                ))}
              </Tabs.List>
            </Tabs>
          </ScrollArea>
        ) : (
        <ScrollArea type="never" mb="xl">
          <Stepper
            active={step}
            onStepClick={(n) => id && goStep(n)}
            allowNextStepsSelect={Boolean(id)}
            size="xs"
            iconSize={28}
            wrap={false}
            styles={{ separator: { marginInline: 6, minWidth: 12 }, stepLabel: { whiteSpace: 'nowrap' } }}
          >
            {STEPS.map((s, i) => (
              <Stepper.Step
                key={s.label}
                label={wideStepper || i === step ? s.label : undefined}
                aria-label={s.label}
                color={STEPS[i].fields.some((f) => flagged.includes(f)) ? 'red' : undefined}
              />
            ))}
          </Stepper>
        </ScrollArea>
        )}
        {/* Site HR's change request: the badge and frame say it is a request; HO's answer or the wait is spelled out */}
        {requesting && emp && (requestLocked || cr?.status === 'REJECTED') && (
          <Alert
            color={cr?.status === 'REJECTED' ? 'red' : 'blue'}
            variant="light"
            icon={cr?.status === 'REJECTED' ? <IconX /> : <IconGitPullRequest />}
            mb="md"
            title={requestLocked ? `Waiting for HO approval – sent ${fmtDateTime(cr!.submittedAt)}` : `Rejected by ${cr!.decision?.byName} on ${fmtDateTime(cr!.decision?.at)}`}
          >
            <Text size="sm">
              {requestLocked
                ? 'HO is checking it. The values below are the ones you asked for; the employee keeps the current ones until approval. Withdraw it on the Your request tab to change it.'
                : `“${cr!.decision?.remarks}” – fix it and send again.`}
            </Text>
          </Alert>
        )}
        {requesting && cr && (
          <CorrectionReasonModal
            kind="request"
            opened={sendAsk}
            changes={[...requestedFieldNames(cr).map((f) => FIELD_LABELS[f]), ...(Object.keys(cr.docs) as DocType[]).map((d) => `${docLabel(d)} – new copy`)]}
            initial={reason}
            saving={saving}
            onCancel={() => setSendAsk(false)}
            onConfirm={(r) => void sendRequest(r)}
          />
        )}
        {correcting && (
          <CorrectionReasonModal
            opened={reasonAsk !== null}
            changes={reasonAsk?.changes ?? []}
            initial={reason}
            saving={saving}
            onCancel={() => setReasonAsk(null)}
            onConfirm={(r) => void saveStep(reasonAsk?.next ?? null, r)}
          />
        )}
        {existing && <ExistingMatchAlert match={existing} onClose={() => setExisting(null)} />}
        {errors.form && <Alert color="red" mb="md">{errors.form}</Alert>}
        <Title order={4}>{editMode ? EDIT_LABEL[step] ?? STEPS[step].label : `${step + 1}. ${STEPS[step].label === 'Docs & photo' ? 'Documents & photo' : STEPS[step].label}`}</Title>
        <Text size="sm" c="dimmed" mb="md">{emp?.rejoin && step === 1 ? 'Upload the new medical and police verification certificates – check the dates read from them and save' : STEPS[step].description}</Text>
        {body[step]}
        {editMode ? (
          <Group justify="space-between" mt="xl">
            <Button component={Link} to={`/employees/${id}`} variant="default" leftSection={<IconArrowLeft size={16} />}>
              Back to employee
            </Button>
            <Group gap="sm" wrap="nowrap">
              {unsavedCount > 0 && <Text size="sm" c="orange.8">{unsavedCount === 1 ? '1 unsaved change' : `${unsavedCount} unsaved changes`}</Text>}
              {step === REVIEW_STEP ? (
                <>
                  {cr && cr.status !== 'REJECTED' && (
                    <Button variant="default" color="red" loading={saving} onClick={() => void dropRequest()}>{requestLocked ? 'Withdraw request' : 'Discard request'}</Button>
                  )}
                  {!requestLocked && (
                    <Button leftSection={<IconSend size={16} />} loading={saving} disabled={!cr || cr.status !== 'DRAFT' || (!requestedFieldNames(cr).length && !Object.keys(cr.docs).length)} onClick={() => void sendRequest()}>
                      Send to HO for approval
                    </Button>
                  )}
                </>
              ) : (
                <>
                  {editable && (step !== DOCS_STEP || unsavedCount > 0) && (
                    <Button leftSection={<IconDeviceFloppy size={16} />} loading={saving} onClick={() => void saveStep(null)}>
                      {requesting ? 'Save in request' : 'Save changes'}
                    </Button>
                  )}
                  {requesting && (
                    <Button variant="light" rightSection={<IconArrowRight size={16} />} onClick={() => goStep(REVIEW_STEP)}>Review & send</Button>
                  )}
                </>
              )}
            </Group>
          </Group>
        ) : (
        <Group justify="space-between" mt="xl">
          <Button variant="default" leftSection={<IconArrowLeft size={16} />} disabled={step === 0 || (step === 1 && !id)} onClick={() => goStep(step - 1)}>
            Back
          </Button>
          <Group gap="xs">
            {id && STEPS[step].fields.length > 0 && editable && (
              <Button variant="default" leftSection={<IconDeviceFloppy size={16} />} loading={saving} onClick={() => void saveStep(null)}>Save</Button>
            )}
            {step < REVIEW_STEP ? (
              <Button rightSection={<IconArrowRight size={16} />} loading={saving} onClick={() => void saveStep(step + 1)}>
                {step === 0 && !id ? 'Start registration' : requestLocked || !STEPS[step].fields.length ? 'Next' : 'Save & continue'}
              </Button>
            ) : correcting ? (
              <Button component={Link} to={`/employees/${id}`} leftSection={<IconCheck size={16} />}>Done – back to employee</Button>
            ) : requesting ? (
              <Group gap="sm" wrap="nowrap">
                {cr && cr.status !== 'REJECTED' && (
                  <Button variant="default" color="red" loading={saving} onClick={() => void dropRequest()}>{requestLocked ? 'Withdraw request' : 'Discard request'}</Button>
                )}
                {!requestLocked && (
                  <Button leftSection={<IconSend size={16} />} loading={saving} disabled={!cr || cr.status !== 'DRAFT' || (!requestedFieldNames(cr).length && !Object.keys(cr.docs).length)} onClick={() => void sendRequest()}>
                    Send to HO for approval
                  </Button>
                )}
              </Group>
            ) : (
              <Group gap="sm" wrap="nowrap">
                {pending.length > 0 && (
                  <Text size="sm" c="orange.8">{pending.length === 1 ? '1 item' : `${pending.length} items`} still to do</Text>
                )}
                <Button leftSection={<IconSend size={16} />} loading={saving} disabled={pending.length > 0} onClick={() => void submit()}>
                  {emp && emp.submitCount > 0 ? 'Resubmit for approval' : 'Submit for approval'}
                </Button>
              </Group>
            )}
          </Group>
        </Group>
        )}
      </Card>
    </>
  );
}

/** Browsers that can draw a text box's characters as dots (Chrome, Edge, Safari); others fall back to a password box. */
const TEXT_SECURITY = typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc');

/**
 * Aadhaar / bank account box that works like a password field. With nothing typed and a number
 * already saved, the eye fetches the saved number (pii.reveal, audited) and puts it in the box so
 * it can be read or corrected; otherwise the eye just shows / hides what was typed. Leaving the box
 * empty keeps the saved number.
 */
function SecretNumberInput({
  fieldProps,
  field,
  employeeId,
  savedMasked,
  placeholder,
  value,
  onChange,
}: {
  fieldProps: { label: string; withAsterisk: boolean; error?: string; disabled: boolean; onBlur?: () => void };
  field: SecretField;
  employeeId?: string;
  savedMasked?: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { can } = useAuth();
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const canLoad = Boolean(employeeId && savedMasked && can('pii.reveal'));
  // Aadhaar reads as "1234 5678 9012": digits only, at most 12, a space after every 4 (the API ignores spaces)
  const format = (v: string) => (field !== 'bankAccount' ? v.replace(/\D/g, '').slice(0, 12).replace(/(\d{4})(?=\d)/g, '$1 ') : v);

  async function onVisibility(show: boolean) {
    if (show && !value && canLoad) {
      setLoading(true);
      try {
        const r = await api<Partial<Record<SecretField, string>>>(`/employees/${employeeId}/pii`, { query: { field } });
        if (r[field]) onChange(format(r[field]!));
      } catch (e) {
        notifications.show({ color: 'red', message: (e as Error).message });
        return;
      } finally {
        setLoading(false);
      }
    }
    setVisible(show);
  }

  // A plain text box with its digits drawn as dots, not a password box: browsers and password
  // managers then leave it alone (no autofill colour, no "save password?" for an Aadhaar number).
  const showSaved = Boolean(savedMasked) && !value;
  const hidden = !visible;
  return (
    <TextInput
      {...fieldProps}
      // saved number: dots with the last digits ("•••• •••• 6581"), like the typed number when hidden
      placeholder={showSaved ? savedMasked!.replace(/[Xx*]/g, '●') : placeholder}
      classNames={{ input: [hidden && TEXT_SECURITY ? 've-secret' : '', showSaved ? 've-secret-saved' : ''].filter(Boolean).join(' ') || undefined }}
      type={hidden && !TEXT_SECURITY ? 'password' : 'text'}
      description={showSaved ? (canLoad ? 'Click the eye to see or edit it (logged)' : 'Leave empty to keep it, or type a new one') : undefined}
      value={value}
      onChange={(e) => onChange(tidyKeepingCaret(e.currentTarget, value, format))}
      inputMode={field !== 'bankAccount' ? 'numeric' : undefined}
      autoComplete="off"
      spellCheck={false}
      data-1p-ignore
      data-lpignore="true"
      data-form-type="other"
      rightSection={
        loading ? (
          <Loader size={14} />
        ) : (
          <ActionIcon
            variant="subtle"
            color="gray"
            onClick={() => void onVisibility(hidden)}
            disabled={fieldProps.disabled}
            aria-label={hidden ? 'Show number' : 'Hide number'}
            title={hidden ? (showSaved && canLoad ? 'Show the saved number (logged)' : 'Show') : 'Hide'}
          >
            {hidden ? <IconEye size={16} /> : <IconEyeOff size={16} />}
          </ActionIcon>
        )
      }
    />
  );
}

/**
 * Everything still missing before submit: the shared checks this screen can run, plus documents
 * and consent, plus (when given) what the server said on the last refused submit.
 */
function reviewProblems(emp: Employee, shiftText: string, errors: Errors | null, needs?: SiteNeeds): [string, string][] {
  const local = validateEmployee(
    { ...(emp as unknown as Record<string, unknown>), aadhaar: emp.aadhaarMasked ? undefined : '', bankAccount: emp.bankAccountMasked ? undefined : '', nomineeAadhaar: emp.nomineeAadhaarMasked ? undefined : '' },
    'submit',
    todayIst(),
    needs,
    { certificateLimit: rejoinCertificateLimit(emp) },
  ).errors;
  // a rejoin: the certificates must be new (issued after the last exit)
  if (emp.rejoin) for (const [k, v] of Object.entries(rejoinCertificateProblems(emp, emp.rejoin.lastExit.date))) local[k as EmployeeField] ??= v;
  delete local.aadhaar;
  delete local.bankAccount;
  delete local.nomineeAadhaar;
  if (shiftText !== '—') delete local.shiftId;
  if (!emp.aadhaarMasked) local.aadhaar = 'Aadhaar number is required';
  if (!emp.bankAccountMasked) local.bankAccount = 'Bank account number is required';
  if (!emp.nomineeAadhaarMasked) local.nomineeAadhaar = "Nominee's Aadhaar number is required";
  const missingDocs = requiredDocsFor(emp, needs).filter((d) => !emp.docs[d]);
  return [
    ...Object.entries({ ...local, ...(errors ?? {}) }).filter((x): x is [string, string] => Boolean(x[1]) && x[0] !== 'form'),
    ...(missingDocs.length && !errors?.docs ? [['docs', `Upload: ${missingDocs.map(docLabel).join(', ')}`] as [string, string]] : []),
    ...(!emp.consent && !errors?.consent ? [['consent', "Record the employee's consent"] as [string, string]] : []),
  ];
}

/** Last step: everything at a glance, with what is still missing. */
function Review({
  emp,
  lookups,
  goStep,
  errors,
  shiftText,
  correcting = false,
}: {
  emp: Employee;
  lookups: ReturnType<typeof useLookups>;
  goStep: (n: number) => void;
  errors: Errors | null;
  shiftText: string;
  correcting?: boolean;
}) {
  const needs = siteNeeds(lookups.sites.data?.find((s) => s.code === emp.siteCode));
  const problems = reviewProblems(emp, shiftText, errors, needs);
  const missingDocs = requiredDocsFor(emp, needs).filter((d) => !emp.docs[d]);
  const d = lookups.designation(emp.designationId);
  const rows: [string, ReactNode][] = [
    ['Name', emp.name],
    ["Father's / spouse's name", emp.fatherOrSpouseName || '—'],
    ['Gender · DOB', `${emp.gender ? GENDER_LABELS[emp.gender as keyof typeof GENDER_LABELS] : '—'} · ${fmtDate(emp.dob)}${ageFrom(emp.dob) !== null ? ` (${ageFrom(emp.dob)} yrs)` : ''}`],
    ['Mobile', emp.mobile || '—'],
    ['Aadhaar', <PiiValue employeeId={emp.id} field="aadhaar" masked={emp.aadhaarMasked} />],
    ['PAN', emp.pan || '—'],
    ['Bank account', <PiiValue employeeId={emp.id} field="bankAccount" masked={emp.bankAccountMasked} />],
    ['IFSC · bank · holder', `${emp.ifsc || '—'} · ${emp.bankName || '—'} · ${emp.accountHolderName || '—'}`],
    ['Site · Company', `${emp.siteCode} – ${lookups.siteName(emp.siteCode)} · ${emp.company}`],
    ['Designation', d ? `${d.name} (${emp.category ? CATEGORY_LABELS[emp.category] : '—'}, ${emp.skill ? SKILL_LABELS[emp.skill as keyof typeof SKILL_LABELS] : '—'})` : '—'],
    ['Contractor', lookups.contractorName(emp.contractorId)],
    ['Shift', shiftText],
    ['Joining · daily wage', `${fmtDate(emp.doj)} · ${emp.dailyWage ? `₹${emp.dailyWage}` : '—'}`],
    ['PF number · UAN · ESIC IP', [[emp.pfNumber, needs.pf], [emp.uan, needs.uan], [emp.esicIp, needs.esic]].map(([v, need]) => v || (need ? '—' : 'not needed')).join(' · ')],
    ['Medical', needs.medical || emp.medicalDate ? `${fmtDate(emp.medicalDate)} → ${fmtDate(emp.medicalExpiry)}` : 'Not needed at this site'],
    ['Police verification', needs.police || emp.policeDate ? `${fmtDate(emp.policeDate)} → ${fmtDate(emp.policeExpiry)}` : 'Not needed at this site'],
    ['Emergency contact', `${emp.emergencyName || '—'} · ${emp.emergencyMobile || '—'}`],
    ['Nominee', `${emp.nomineeName || '—'}${emp.nomineeRelation ? ` (${NOMINEE_RELATION_LABELS[emp.nomineeRelation]})` : ''} · ${emp.nomineeMobile || '—'}`],
    ["Nominee's Aadhaar", <PiiValue employeeId={emp.id} field="nomineeAadhaar" masked={emp.nomineeAadhaarMasked ?? ''} />],
    ['Documents', `${requiredDocsFor(emp, needs).length - missingDocs.length} of ${requiredDocsFor(emp, needs).length} uploaded`],
    ['Consent', emp.consent ? `Recorded by ${emp.consent.byName}` : 'Not recorded'],
  ];
  return (
    <Stack>
      {problems.length ? (
        <Alert color="orange" icon={<IconAlertTriangle />} title="Still to do before submitting">
          <List size="sm" spacing={2}>
            {problems.map(([k, msg]) => (
              <List.Item key={k}>
                {msg} – <Anchor component="button" size="sm" onClick={() => goStep(stepOf(k))}>go to {STEPS[stepOf(k)].label}</Anchor>
              </List.Item>
            ))}
          </List>
        </Alert>
      ) : (
        <Alert color="green" icon={<IconCheck />}>{correcting ? 'Everything is filled in.' : 'Everything is filled in. Submit to send it to the HO team for approval.'}</Alert>
      )}
      <Card withBorder p={0}>
        {rows.map(([k, v], i) => (
          <Group key={k} px="md" py={8} wrap="nowrap" align="flex-start" style={i ? { borderTop: '1px solid var(--mantine-color-gray-2)' } : undefined}>
            <Text size="sm" c="dimmed" w={200} style={{ flexShrink: 0 }}>{k}</Text>
            {typeof v === 'string' ? <Text size="sm">{v}</Text> : v}
          </Group>
        ))}
      </Card>
    </Stack>
  );
}
