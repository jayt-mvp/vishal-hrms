import { randomUUID } from 'node:crypto';
import {
  checklistKeysFor,
  DOC_MAX_BYTES,
  DOC_MIME_TYPES,
  DOC_TYPES,
  CORRECTABLE_STATUSES,
  EDITABLE_STATUSES,
  LOCKED_AFTER_APPROVAL,
  requiredFieldsFor,
  siteNeeds,
  EMPTY_EMPLOYEE,
  EMPLOYEE_STATUS,
  FIELD_LABELS,
  EMERGENCY_IS_EMPLOYEE,
  EMERGENCY_SAME_AS_OWN,
  NOMINEE_SAME_AS_OWN_AADHAAR,
  NOMINEE_SAME_AS_OWN_MOBILE,
  genderShifts,
  OPTIONAL_DOCS,
  requiredDocsFor,
  rejoinCertificateProblems,
  rejoinCertificateLimit,
  STATUS_LABELS,
  SKILL_LABELS,
  docLabel,
  formatUin,
  istDate,
  EMPLOYEE_EXPORT_HEADER,
  EMPLOYEE_EXPORT_WIDTHS,
  employeeExportRow,
  type ExportNames,
  EXPIRY_WINDOWS,
  expiresWithin,
  parseIsoDate,
  type ExpiryWindow,
  maskAadhaar,
  maskAccount,
  parseUin,
  ratesOn,
  validateEmployee,
  type Company,
  type Designation,
  type DocType,
  type Employee,
  type EmployeeField,
  type EmployeeInput,
  type EmployeeStatus,
  type StatutoryRates,
} from '@hrms/shared';
import { pageOf } from '../lib/paging.ts';
import { designationMatches, groupsParam } from './masters.ts';
import { actorOf, writeAudit } from '../lib/audit.ts';
import { requireSite, siteFilter } from '../lib/auth.ts';
import { T } from '../lib/db.ts';
import {
  deleteDraft,
  aadhaarHashOf,
  encryptAccount,
  encryptNomineeAadhaar,
  encryptAadhaar,
  getEmployee,
  listEmployees,
  listHistory,
  panHashOf,
  publicEmployee,
  revealSecrets,
  saveEmployee,
  summary,
  type EmployeeRecord,
  type SaveOptions,
} from '../lib/employees.ts';
import { HttpError, badRequest, conflict, created, notFound, type ApiRequest, type Handler } from '../lib/http.ts';
import { getMaster, listMaster } from '../lib/masters.ts';
import { deleteObject, objectInfo, presignDownload, presignUpload } from '../lib/storage.ts';
import { key } from '../lib/table.ts';
import { exitQueueDelete, exitQueuePut } from '../lib/exits.ts';
import { withEndedPeriod } from '../lib/servicePeriods.ts';
import { listEmployeeDocs } from '../lib/employeeDocs.ts';
import { checkRotatedCopy, jpgName, requireRotate, rotateUploadUrl, turnLabel } from '../lib/rotate.ts';
import { getStatutory } from './settings.ts';
import { companyItem, getCompany, listCompanies } from '../lib/companies.ts';
import { getShift, listShifts } from './shifts.ts';

/** Registration → KYC → approval (plan.md 2.1, Phase 3). */

type Changes = Record<string, { from: unknown; to: unknown }>;

export function fail(errors: Record<string, string | undefined>) {
  const e = Object.fromEntries(Object.entries(errors).filter(([, v]) => v)) as Record<string, string>;
  if (Object.keys(e).length) throw badRequest(Object.values(e).join('. '), { fields: e });
}

export async function load(req: ApiRequest): Promise<EmployeeRecord> {
  const e = await getEmployee(req.params.id);
  if (!e) throw notFound('Employee');
  requireSite(req.user, e.siteCode); // Site HR: own sites only
  return e;
}

export function requireStatus(e: Employee, allowed: readonly EmployeeStatus[], doing: string) {
  if (!allowed.includes(e.status)) throw conflict(`Cannot ${doing} – this registration is ${STATUS_LABELS[e.status].toLowerCase()}`);
}

/**
 * Drafts / rejected registrations are edited normally. Approved / active employees can only be
 * corrected by someone with employee.correct (Super Admin), and every correction needs a reason.
 */
function editMode(e: Employee, req: ApiRequest, doing: string): { correcting: false } | { correcting: true; reason: string } {
  if (EDITABLE_STATUSES.includes(e.status)) return { correcting: false };
  if (!CORRECTABLE_STATUSES.includes(e.status) || !req.user.permissions.includes('employee.correct')) requireStatus(e, EDITABLE_STATUSES, doing);
  const reason = String((req.body as { reason?: unknown } | undefined)?.reason ?? '').trim().replace(/\s+/g, ' ');
  if (!reason) throw badRequest('Give the reason for the correction', { fields: { reason: 'Required' } });
  return { correcting: true, reason: reason.slice(0, 300) };
}

export const actor = (req: ApiRequest) => actorOf(req.user, req.sourceIp);
export const now = () => new Date().toISOString();
/** shown when a client still sends the removed Existing-employee path */
const EXISTING_REMOVED = 'Existing employee registration has been removed – register as a new employee';
/** What the site asks for (medical certificate, police verification); unknown site = both. */
export const needsOfSite = async (code: string) => siteNeeds(code ? await getMaster('sites', code) : null);

const pick = <T extends object>(o: T, keys: (keyof T)[]) => Object.fromEntries(keys.filter((k) => o[k]).map((k) => [k, o[k]])) as Partial<T>;

export const describe = (e: Employee) => `${e.name || 'unnamed'}${e.uin ? ` (${e.uin})` : ''}`;

/** Masters the record points at must exist and be switched on. */
/** `companyOfRecord`: the company the record already has – it may stay on it after that company is switched off. */
export async function checkLinks(v: Partial<EmployeeInput>, req: ApiRequest, siteOfRecord?: string, companyOfRecord?: string): Promise<Record<string, string | undefined>> {
  const errs: Record<string, string | undefined> = {};
  if (v.shiftId) {
    const sh = await getShift(v.shiftId);
    const site = v.siteCode || siteOfRecord;
    if (!sh || !sh.active) errs.shiftId = 'Choose an active shift';
    else if (site && sh.siteCode !== site) errs.shiftId = `That shift belongs to ${sh.siteCode}, not ${site}`;
  }
  if (v.siteCode) {
    const site = await getMaster('sites', v.siteCode);
    if (!site || !site.active) errs.siteCode = 'Choose an active site from the Sites list';
    else if (!req.user.allSites && !req.user.sites.includes(site.code)) errs.siteCode = 'You can only register employees for your own sites';
    // the company defaults to the site's but may differ – an employee can be on another company's rolls at the site (08 Dec 2026)
  }
  if (v.company) {
    const c = await getCompany(v.company);
    if (!c) errs.company = `${v.company} is not on the Companies list`;
    else if (!c.active && c.code !== companyOfRecord) errs.company = `${c.code} is switched off – choose another company`;
  }
  if (v.designationId) {
    const d = await getMaster('designations', v.designationId);
    if (!d || !d.active) errs.designationId = 'Choose an active designation';
  }
  if (v.contractorId) {
    const c = await getMaster('contractors', v.contractorId);
    if (!c || !c.active) errs.contractorId = 'Choose an active contractor';
  }
  return errs;
}

/** Applies validated input to a record, encrypting Aadhaar / account and refreshing the guards' hashes. */
export async function apply(base: EmployeeRecord, v: Partial<EmployeeInput>): Promise<{ next: EmployeeRecord; changes: Changes }> {
  const next: EmployeeRecord = { ...base };
  const changes: Changes = {};
  const { aadhaar, bankAccount, nomineeAadhaar, ...plain } = v;
  for (const [k, val] of Object.entries(plain)) {
    const from = (base as unknown as Record<string, unknown>)[k];
    if (JSON.stringify(from ?? '') !== JSON.stringify(val ?? '')) {
      changes[k] = { from: from ?? '', to: val };
      (next as unknown as Record<string, unknown>)[k] = val;
    }
  }
  if (v.pan !== undefined) next.panHash = v.pan ? await panHashOf(v.pan) : undefined;
  if (aadhaar !== undefined) {
    const masked = aadhaar ? maskAadhaar(aadhaar) : '';
    const hash = aadhaar ? await aadhaarHashOf(aadhaar) : undefined;
    if (hash !== base.aadhaarHash) {
      changes.aadhaar = { from: base.aadhaarMasked, to: masked };
      next.aadhaarMasked = masked;
      next.aadhaarHash = hash;
      next.aadhaarEnc = aadhaar ? await encryptAadhaar(aadhaar) : undefined;
    }
  }
  if (bankAccount !== undefined) {
    const masked = bankAccount ? maskAccount(bankAccount) : '';
    const plainNow = base.bankAccountEnc ? (await revealSecrets(base)).bankAccount : '';
    if (plainNow !== bankAccount) {
      changes.bankAccount = { from: base.bankAccountMasked, to: masked };
      next.bankAccountMasked = masked;
      next.bankAccountEnc = bankAccount ? await encryptAccount(bankAccount) : undefined;
    }
  }
  if (nomineeAadhaar !== undefined) {
    const masked = nomineeAadhaar ? maskAadhaar(nomineeAadhaar) : '';
    const plainNow = base.nomineeAadhaarEnc ? (await revealSecrets(base)).nomineeAadhaar : '';
    if (plainNow !== nomineeAadhaar) {
      changes.nomineeAadhaar = { from: base.nomineeAadhaarMasked ?? '', to: masked };
      next.nomineeAadhaarMasked = masked;
      next.nomineeAadhaarEnc = nomineeAadhaar ? await encryptNomineeAadhaar(nomineeAadhaar) : undefined;
    }
  }
  // the nominee is someone else: their Aadhaar is not the employee's own (compared on the stored hash)
  if ((aadhaar !== undefined || nomineeAadhaar !== undefined) && next.nomineeAadhaarEnc && next.aadhaarHash) {
    const nominee = nomineeAadhaar || (await revealSecrets(next)).nomineeAadhaar;
    if (nominee && (await aadhaarHashOf(nominee)) === next.aadhaarHash) fail({ [nomineeAadhaar ? 'nomineeAadhaar' : 'aadhaar']: nomineeAadhaar ? NOMINEE_SAME_AS_OWN_AADHAAR : "Same as the nominee's Aadhaar – the nominee must be someone else" });
  }
  return { next, changes };
}

/** Gender decides the shift where a site has Male / Female shifts. */
/**
 * Any shift of the site may be chosen (03 Dec 2026 – was: Male/Female sites forced by gender).
 * Only when none was chosen does a Male/Female site fall back to the employee's gender shift.
 */
async function shiftFor(e: Employee): Promise<{ shiftId?: string; error?: string }> {
  if (!e.siteCode || e.shiftId) return {};
  const g = genderShifts(await listShifts(e.siteCode));
  const pick = g && (e.gender === 'MALE' ? g.MALE : e.gender === 'FEMALE' ? g.FEMALE : undefined);
  return pick ? { shiftId: pick.id } : {};
}

// ---------------- list, read, dashboard ----------------

/**
 * One page of employees. Filters: ?status= or ?statuses=A,B, ?site=A,B (codes), ?company=, ?contractor=,
 * ?designation=A,B (ids), ?groups=["Welding","Piping"] (designation categories, JSON as names may hold commas),
 * ?q= name / GP number / mobile. A list matches any of its values.
 * ?sort=submitted → oldest submission first (approval queue); default newest change first.
 */
function dateParam(v: string | undefined, name: string): string {
  const d = (v ?? '').trim();
  if (d && !parseIsoDate(d)) throw badRequest(`${name} must be a date, YYYY-MM-DD`);
  return d;
}

/** The employees the list filters pick (same for the page and the export), in list order. */
async function filteredEmployees(user: ApiRequest['user'], query: ApiRequest['query']): Promise<Employee[]> {
  const wanted = [query.status, ...(query.statuses ?? '').split(',')].filter((s): s is EmployeeStatus => (EMPLOYEE_STATUS as readonly string[]).includes(s ?? ''));
  const listOf = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const sites = listOf(query.site).map((s) => s.toUpperCase());
  const designationIds = listOf(query.designation);
  const groups = groupsParam(query.groups);
  // ?dojFrom= ?dojTo= joining date on or after / on or before (YYYY-MM-DD)
  const dojFrom = dateParam(query.dojFrom, 'dojFrom');
  const dojTo = dateParam(query.dojTo, 'dojTo');
  // ?medical= ?police= certificate expiry: expired, thisWeek, nextWeek, thisMonth, nextMonth (comma list),
  // and / or ?medicalFrom= ?medicalTo= ?policeFrom= ?policeTo= your own dates – any of them matches
  const windowsOf = (name: 'medical' | 'police') => {
    const w = listOf(query[name]);
    const bad = w.find((x) => !(EXPIRY_WINDOWS as readonly string[]).includes(x));
    if (bad) throw badRequest(`${name} must be one or more of ${EXPIRY_WINDOWS.join(', ')}`);
    return w as ExpiryWindow[];
  };
  const [medical, police] = [windowsOf('medical'), windowsOf('police')];
  const betweenOf = (name: 'medical' | 'police') => ({ from: dateParam(query[`${name}From`], `${name}From`), to: dateParam(query[`${name}To`], `${name}To`) });
  const [medicalBetween, policeBetween] = [betweenOf('medical'), betweenOf('police')];
  const today = istDate();
  let rows = await listEmployees(siteFilter(user), wanted.length === 1 ? wanted[0] : undefined);
  const q = (query.q ?? '').trim().toLowerCase();
  // ?category= (grade) ?skill= ?group= / ?groups=: from the employee's designation as it is in the master now,
  // falling back to the employee's own category / skill when there is no designation yet
  const byDesignation = query.category || query.skill || query.group || groups.length;
  const designations = byDesignation ? new Map((await listMaster('designations')).map((d) => [d.id, d])) : null;
  rows = rows.filter(
    (e) =>
      (!designations ||
        designationMatches(
          designations.get(e.designationId) ?? { category: e.category as Designation['category'], skill: e.skill as Designation['skill'], group: '' },
          query,
          groups,
        )) &&
      (!wanted.length || wanted.includes(e.status)) &&
      (!sites.length || sites.includes(e.siteCode)) &&
      (!query.company || e.company === query.company) &&
      (!query.contractor || e.contractorId === query.contractor) &&
      (!designationIds.length || designationIds.includes(e.designationId)) &&
      (!dojFrom || (e.doj && e.doj >= dojFrom)) &&
      (!dojTo || (e.doj && e.doj <= dojTo)) &&
      expiresWithin(e.medicalExpiry, medical, today, medicalBetween) &&
      expiresWithin(e.policeExpiry, police, today, policeBetween) &&
      (!q || e.name.toLowerCase().includes(q) || e.uin.toLowerCase().includes(q) || e.mobile.includes(q)),
  );
  if (query.sort === 'submitted') rows.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  else if (query.sort === 'name') rows.sort((a, b) => a.name.localeCompare(b.name));
  else rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return rows;
}

export const list: Handler = async ({ user, query }) => pageOf((await filteredEmployees(user, query)).map(summary), query);

/** Rows per export call: keeps each response well under the 6 MB Lambda limit; the page asks again with ?offset=. */
export const EXPORT_CHUNK = 2000;

/**
 * Employees export (09 Dec 2026): the same filters as the list, every employee (not one page) as sheet
 * rows – names instead of ids, Aadhaar / account numbers masked. ?offset= continues a long export; the
 * first call is written to the audit trail with how many and the filters used.
 */
export const exportRows: Handler = async (req) => {
  const offset = Number(req.query.offset ?? 0);
  if (!Number.isInteger(offset) || offset < 0) throw badRequest('offset must be a whole number');
  const all = await filteredEmployees(req.user, req.query);
  const part = all.slice(offset, offset + EXPORT_CHUNK);
  const [companies, sites, contractors, designations, shifts] = await Promise.all([
    listCompanies(),
    listMaster('sites'),
    listMaster('contractors'),
    listMaster('designations'),
    part.some((e) => e.shiftId) ? listShifts() : Promise.resolve([]),
  ]);
  const byKey = <T,>(xs: T[], k: (x: T) => string) => new Map(xs.map((x) => [k(x), x]));
  const [c, s, ct, d, sh] = [byKey(companies, (x) => x.code), byKey(sites, (x) => x.code), byKey(contractors, (x) => x.id), byKey(designations, (x) => x.id), byKey(shifts, (x) => x.id)];
  const names: ExportNames = {
    company: (code) => c.get(code)?.name ?? code,
    site: (code) => s.get(code)?.name ?? code,
    contractor: (id) => ct.get(id)?.name ?? id,
    designation: (id) => {
      const x = d.get(id);
      return x ? { name: x.name, group: x.group ?? '' } : undefined;
    },
    shift: (id) => sh.get(id)?.name ?? id,
  };
  if (offset === 0) {
    const filters = Object.fromEntries(Object.entries(req.query).filter(([k, v]) => v && k !== 'offset' && k !== 'page' && k !== 'pageSize'));
    await writeAudit(actor(req), {
      action: 'employee.export',
      entityType: 'EMPLOYEE',
      entityId: 'EXPORT',
      summary: `Exported ${all.length} employee${all.length === 1 ? '' : 's'} to Excel`,
      meta: { count: all.length, filters },
    });
  }
  return {
    header: EMPLOYEE_EXPORT_HEADER,
    widths: EMPLOYEE_EXPORT_WIDTHS,
    rows: part.map((e) => employeeExportRow(e, names)),
    total: all.length,
    nextOffset: offset + EXPORT_CHUNK < all.length ? offset + EXPORT_CHUNK : null,
  };
};

export const get: Handler = async (req) => publicEmployee(await load(req));

export const history: Handler = async (req) => {
  await load(req);
  return { items: await listHistory(req.params.id) };
};

/**
 * Full Aadhaar and / or account number. ?field=aadhaar or ?field=bankAccount returns just that one
 * (the eye next to each number); no field returns both (approval checklist). Every call is audited.
 */
export const pii: Handler = async (req) => {
  const e = await load(req);
  const field = req.query.field;
  if (field !== undefined && field !== 'aadhaar' && field !== 'bankAccount' && field !== 'nomineeAadhaar') throw badRequest('field must be aadhaar, bankAccount or nomineeAadhaar');
  const { nomineeAadhaar, ...s } = await revealSecrets(e);
  const what = field === 'aadhaar' ? 'Aadhaar number' : field === 'bankAccount' ? 'bank account number' : field === 'nomineeAadhaar' ? "nominee's Aadhaar number" : 'Aadhaar and account number';
  await writeAudit(actor(req), { action: 'pii.reveal', entityType: 'EMPLOYEE', entityId: e.id, summary: `Viewed full ${what} of ${describe(e)}`, meta: { field: field ?? 'both' } });
  return field ? { [field]: field === 'nomineeAadhaar' ? nomineeAadhaar : s[field] } : s;
};

export const dashboard: Handler = async ({ user }) => {
  const rows = await listEmployees(siteFilter(user));
  const byStatus = Object.fromEntries(EMPLOYEE_STATUS.map((s) => [s, 0])) as Record<EmployeeStatus, number>;
  const sites = new Map<string, { siteCode: string; working: number; pending: number; rejected: number }>();
  const today = istDate();
  let registeredToday = 0;
  for (const e of rows) {
    byStatus[e.status]++;
    if (e.createdAt.slice(0, 10) === today) registeredToday++;
    const s = sites.get(e.siteCode) ?? { siteCode: e.siteCode, working: 0, pending: 0, rejected: 0 };
    if (e.status === 'APPROVED' || e.status === 'ACTIVE') s.working++;
    if (e.status === 'PENDING_APPROVAL') s.pending++;
    if (e.status === 'REJECTED') s.rejected++;
    sites.set(e.siteCode, s);
  }
  return {
    total: rows.filter((e) => e.status !== 'DRAFT').length,
    byStatus,
    registeredToday,
    bySite: [...sites.values()].filter((s) => s.siteCode).sort((a, b) => b.working - a.working || a.siteCode.localeCompare(b.siteCode)),
  };
};

// ---------------- draft: create / edit / consent ----------------

export const create: Handler = async (req) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const { value, errors } = validateEmployee(body, 'draft', istDate());
  if (value.registrationType === 'EXISTING') errors.registrationType = EXISTING_REMOVED;
  if (value.existingUin) errors.existingUin = EXISTING_REMOVED;
  if (!value.siteCode) errors.siteCode = 'Choose the site first';
  fail(errors);
  if (!value.company) {
    const site = await getMaster('sites', value.siteCode!);
    if (site) value.company = site.company;
  }
  fail(await checkLinks(value, req));

  const at = now();
  const base: EmployeeRecord = {
    ...EMPTY_EMPLOYEE,
    id: randomUUID(),
    status: 'DRAFT',
    uin: '',
    aadhaarMasked: '',
    bankAccountMasked: '',
    nomineeAadhaarMasked: '',
    docs: {},
    // ticked by default (decided 04 Dec 2026); Site HR unticks it on the Documents step if the
    // employee does not agree – both are kept in the history
    consent: { at: now(), by: req.user.sub, byName: req.user.name, byDefault: true },
    rejection: null,
    approval: null,
    exit: null,
    submitCount: 0,
    rejectCount: 0,
    shiftHistory: [],
    createdAt: at,
    createdBy: req.user.name,
    updatedAt: at,
    submittedAt: '',
  } as unknown as EmployeeRecord;
  delete (base as Partial<EmployeeInput>).aadhaar;
  delete (base as Partial<EmployeeInput>).bankAccount;
  delete (base as Partial<EmployeeInput>).nomineeAadhaar;
  const { next } = await apply(base, value);
  await saveEmployee({
    before: null,
    after: next,
    actor: actor(req),
    history: { action: 'create', summary: `Registration started at ${next.siteCode}`, remarks: 'KYC consent ticked by default – untick it if the employee does not agree' },
    audit: { action: 'employee.create', summary: `Started registration of ${describe(next)} at ${next.siteCode}` },
  });
  return created(publicEmployee(next));
};

export const update: Handler = async (req) => {
  const before = await load(req);
  const mode = editMode(before, req, 'edit');
  const { reason: _reason, ...body } = (req.body ?? {}) as Record<string, unknown>;
  // a rejoin's certificates may be dated up to its new joining date (also when that is later than today)
  const { value, errors } = validateEmployee(body, 'draft', istDate(), undefined, {
    certificateLimit: rejoinCertificateLimit({ rejoin: before.rejoin, doj: typeof body.doj === 'string' && body.doj ? body.doj : before.doj }),
  });
  if (mode.correcting) {
    for (const k of LOCKED_AFTER_APPROVAL) {
      if (value[k] !== undefined && value[k] !== before[k]) errors[k] = 'Cannot be changed after approval';
      delete value[k];
    }
    // moving to another site: the shift must be one of the new site's
    if (value.siteCode && value.siteCode !== before.siteCode && !value.shiftId) errors.shiftId = `Choose a shift at ${value.siteCode}`;
    // a correction may change a value, never blank one that registration required
    const required = requiredFieldsFor(await needsOfSite(String(value.siteCode || before.siteCode)));
    for (const [k, v] of Object.entries(value) as [EmployeeField, unknown][]) if (required.includes(k) && (v === '' || v === null)) errors[k] = `${FIELD_LABELS[k]} is required`;
  }
  if (value.siteCode === '') errors.siteCode = 'Site cannot be empty';
  // the Existing-employee path was removed (05 Dec 2026): every registration is a new employee
  if (value.registrationType === 'EXISTING' && before.registrationType !== 'EXISTING') errors.registrationType = EXISTING_REMOVED;
  if (value.existingUin && before.registrationType !== 'EXISTING') errors.existingUin = EXISTING_REMOVED;
  if (before.uin && value.registrationType && value.registrationType !== before.registrationType) errors.registrationType = 'Cannot change once a number is issued';
  fail(errors);
  // moving to another site drops a shift that belongs to the old site
  if (value.siteCode && value.siteCode !== before.siteCode && value.shiftId === undefined) value.shiftId = '';
  fail(await checkLinks({ ...value, company: value.company ?? (value.siteCode ? undefined : before.company) }, req, before.siteCode, before.uin ? before.company : undefined));
  if (value.emergencyMobile) {
    const problem = await emergencyMobileProblem({ id: before.id, mobile: value.mobile ?? before.mobile, emergencyMobile: value.emergencyMobile });
    if (problem) fail({ emergencyMobile: problem });
  } else if (value.mobile && value.emergencyMobile === undefined && value.mobile === before.emergencyMobile) {
    // own mobile changed on the Personal step to the saved emergency number – flag it where it was typed
    fail({ mobile: 'Same as the emergency contact mobile – the emergency contact must be someone else' });
  }
  // the nominee's mobile is not the employee's own (the shared check sees only what was sent)
  if (value.nomineeMobile && value.nomineeMobile === (value.mobile ?? before.mobile)) fail({ nomineeMobile: NOMINEE_SAME_AS_OWN_MOBILE });
  else if (value.mobile && value.nomineeMobile === undefined && value.mobile === before.nomineeMobile) fail({ mobile: "Same as the nominee's mobile – the nominee must be someone else" });
  const { next, changes } = await apply(before, value);
  if (!Object.keys(changes).length) return publicEmployee(before);
  if (mode.correcting && 'shiftId' in changes) {
    // a correction fixes the shift record itself (same start date); Change shift is for a move from a date
    const hist = before.shiftHistory?.length ? before.shiftHistory : [{ shiftId: before.shiftId, from: before.doj || istDate(), by: req.user.name, at: now() }];
    next.shiftHistory = [...hist.slice(0, -1), { ...hist[hist.length - 1], shiftId: next.shiftId, by: req.user.name, at: now() }];
  }
  if (mode.correcting && ('dailyWage' in changes || 'skill' in changes)) {
    const wage = await minWageProblem(next);
    if (wage) fail({ dailyWage: wage });
  }
  // rejoin: remember what Site HR changed – HO checks those KYC groups again, not the rest
  if (next.rejoin && !mode.correcting) next.rejoin = { ...next.rejoin, changed: [...new Set([...next.rejoin.changed, ...Object.keys(changes)])] };
  next.updatedAt = now();
  const names = Object.keys(changes).map((k) => FIELD_LABELS[k as EmployeeField] ?? k).join(', ');
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: mode.correcting
      ? { action: 'correct', summary: `Corrected after approval: ${names}`, remarks: mode.reason, changes }
      : { action: 'edit', summary: `Edited ${names}`, changes },
    audit: mode.correcting
      ? { action: 'employee.correct', summary: `Corrected ${describe(next)} after approval: ${names}`, changes, meta: { reason: mode.reason } }
      : { action: 'employee.update', summary: `Edited registration of ${describe(next)}`, changes },
  });
  return publicEmployee(next);
};

/** Employee agreed to Aadhaar / PAN / bank verification (Aadhaar Act: informed consent). */
/**
 * { given: true } records the employee's consent; { given: false } withdraws it (04 Dec 2026 –
 * e.g. ticked by mistake). Only while the registration can be edited (draft / rejected); both are
 * kept in the history and audit trail, and consent is needed again before submit.
 */
export const consent: Handler = async (req) => {
  const before = await load(req);
  requireStatus(before, EDITABLE_STATUSES, 'change consent');
  const given = (req.body as { given?: unknown })?.given;
  if (given === false) {
    if (!before.consent) throw conflict('No consent is recorded');
    const next: EmployeeRecord = { ...before, consent: null, updatedAt: now() };
    await saveEmployee({
      before,
      after: next,
      actor: actor(req),
      history: { action: 'consent', summary: `Employee consent withdrawn by ${req.user.name}` },
      audit: { action: 'employee.consent.withdraw', summary: `Withdrew KYC consent for ${describe(next)}` },
    });
    return publicEmployee(next);
  }
  if (given !== true) throw badRequest('Consent must be given by the employee');
  const next: EmployeeRecord = { ...before, consent: { at: now(), by: req.user.sub, byName: req.user.name }, updatedAt: now() };
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: { action: 'consent', summary: `Employee consent for KYC verification recorded by ${req.user.name}` },
    audit: { action: 'employee.consent', summary: `Recorded KYC consent for ${describe(next)}` },
  });
  return publicEmployee(next);
};

// ---------------- documents ----------------

export const isDoc = (d: string): d is DocType => DOC_TYPES.some((x) => x.code === d);

/** Step 1: a short-lived upload URL (browser uploads straight to S3 / local storage). */
export const uploadUrl: Handler = async (req) => {
  const e = await load(req);
  editMode(e, req, 'upload documents'); // a correction needs a reason here too
  const b = (req.body ?? {}) as { docType?: string; contentType?: string; size?: number; fileName?: string };
  const errs: Record<string, string | undefined> = {};
  if (!b.docType || !isDoc(b.docType)) errs.docType = 'Unknown document type';
  if (!(DOC_MIME_TYPES as readonly string[]).includes(String(b.contentType))) errs.contentType = 'Only PDF or JPEG files are allowed';
  if (!Number.isFinite(b.size) || Number(b.size) <= 0 || Number(b.size) > DOC_MAX_BYTES) errs.size = `Files must be under ${DOC_MAX_BYTES / 1024 / 1024} MB`;
  fail(errs);
  const ext = b.contentType === 'application/pdf' ? 'pdf' : 'jpg';
  const objectKey = `employees/${e.id}/${b.docType}/${randomUUID()}.${ext}`;
  const up = await presignUpload(objectKey, String(b.contentType), DOC_MAX_BYTES);
  return { key: objectKey, ...up };
};

/** Step 2: after the upload, record it on the employee. */
export const confirmUpload: Handler = async (req) => {
  const before = await load(req);
  const mode = editMode(before, req, 'upload documents');
  const doc = req.params.doc;
  if (!isDoc(doc)) throw badRequest('Unknown document type');
  const b = (req.body ?? {}) as { key?: string; contentType?: string; fileName?: string };
  const prefix = `employees/${before.id}/${doc}/`;
  if (!b.key || !b.key.startsWith(prefix) || b.key.includes('..')) throw badRequest('Upload key does not belong to this document');
  const info = await objectInfo(b.key);
  if (!info) throw badRequest('The file did not arrive – upload it again');
  if (info.size > DOC_MAX_BYTES) throw badRequest('File is too large');
  const contentType = b.key.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg';
  const fileName = String(b.fileName ?? '').replace(/[^\w .()-]/g, '').slice(0, 100) || `${doc.toLowerCase()}.${contentType === 'application/pdf' ? 'pdf' : 'jpg'}`;
  const replaced = Boolean(before.docs[doc]);
  const next: EmployeeRecord = {
    ...before,
    docs: { ...before.docs, [doc]: { key: b.key, contentType, size: info.size, fileName, uploadedAt: now(), uploadedBy: req.user.name } },
    ...(before.rejoin && !mode.correcting ? { rejoin: { ...before.rejoin, changed: [...new Set([...before.rejoin.changed, `doc:${doc}`])] } } : {}),
    updatedAt: now(),
  };
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: mode.correcting
      ? { action: 'correct', summary: `${replaced ? 'Replaced' : 'Uploaded'} ${docLabel(doc)} after approval`, remarks: mode.reason }
      : { action: 'document', summary: `${replaced ? 'Replaced' : 'Uploaded'} ${docLabel(doc)}` },
    audit: {
      action: mode.correcting ? 'employee.correct' : 'document.upload',
      summary: `${replaced ? 'Replaced' : 'Uploaded'} ${docLabel(doc)} for ${describe(next)}${mode.correcting ? ' after approval' : ''}`,
      ...(mode.correcting ? { meta: { reason: mode.reason } } : {}),
    },
  });
  return publicEmployee(next);
};

export const downloadUrl: Handler = async (req) => {
  const e = await load(req);
  const doc = req.params.doc;
  if (!isDoc(doc)) throw badRequest('Unknown document type');
  const d = e.docs[doc];
  if (!d) throw notFound('Document');
  return { url: await presignDownload(d.key, d.fileName), contentType: d.contentType, fileName: d.fileName };
};

/**
 * Removes an optional KYC document (PAN card, passport, nominee's Aadhaar – OPTIONAL_DOCS) uploaded by
 * mistake (08 Dec 2026). Same rules as an upload: while the registration is a draft / sent back, or as
 * the Super Admin's correction with a reason. The documents a registration needs can only be replaced.
 * The file itself stays in storage; the history and audit trail name it.
 */
export const removeDocument: Handler = async (req) => {
  const before = await load(req);
  const mode = editMode(before, req, 'remove documents');
  const doc = req.params.doc;
  if (!isDoc(doc)) throw badRequest('Unknown document type');
  const d = before.docs[doc];
  if (!d) throw notFound('Document');
  if (!OPTIONAL_DOCS.includes(doc)) throw badRequest(`${docLabel(doc)} is needed for the registration – replace it instead of removing it`);
  const { [doc]: _removed, ...docs } = before.docs;
  const next: EmployeeRecord = {
    ...before,
    docs,
    ...(before.rejoin && !mode.correcting ? { rejoin: { ...before.rejoin, changed: [...new Set([...before.rejoin.changed, `doc:${doc}`])] } } : {}),
    updatedAt: now(),
  };
  const what = `${docLabel(doc)} (${d.fileName})`;
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: mode.correcting ? { action: 'correct', summary: `Removed ${what} after approval`, remarks: mode.reason } : { action: 'document', summary: `Removed ${what}` },
    audit: {
      action: mode.correcting ? 'employee.correct' : 'document.remove',
      summary: `Removed ${what} from ${describe(next)}${mode.correcting ? ' after approval' : ''}`,
      meta: { previousKey: d.key, ...(mode.correcting ? { reason: mode.reason } : {}) },
    },
  });
  return publicEmployee(next);
};

/** Rotate (07 Dec 2026), step 1: where to upload the turned copy of a KYC document image. */
export const rotateUrl: Handler = async (req) => {
  const e = await load(req);
  requireRotate(req);
  const doc = req.params.doc;
  if (!isDoc(doc) || !e.docs[doc]) throw notFound('Document');
  return rotateUploadUrl(e.docs[doc]!.key, e.docs[doc]!.contentType);
};

/**
 * Rotate, step 2: the record points at the turned copy (the old file stays in storage). Not a new
 * document – allowed at any status, without a change request or correction reason, because the
 * server checks it is the same picture turned (lib/rotate.ts).
 */
export const rotateConfirm: Handler = async (req) => {
  const before = await load(req);
  requireRotate(req);
  const doc = req.params.doc;
  const d = isDoc(doc) ? before.docs[doc] : undefined;
  if (!d) throw notFound('Document');
  const b = (req.body ?? {}) as { key?: unknown; turns?: unknown };
  const r = await checkRotatedCopy(d.key, b.key, b.turns);
  const next: EmployeeRecord = {
    ...before,
    docs: { ...before.docs, [doc]: { ...d, key: r.key, size: r.size, contentType: 'image/jpeg', fileName: jpgName(d.fileName) } },
    updatedAt: now(),
  };
  const what = `${docLabel(doc as DocType)} ${turnLabel(r.turns)}`;
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: { action: 'document', summary: `Rotated ${what}` },
    audit: { action: 'document.rotate', summary: `Rotated ${what} for ${describe(next)}`, meta: { previousKey: d.key } },
  });
  return publicEmployee(next);
};

// ---------------- submit ----------------

/** Minimum wage check against the statutory rates in force on the joining date. */
/**
 * Emergency contact mobile (HR, 03 Dec 2026): not the employee's own number, and not the own mobile
 * of any other current employee (any site, any status except Exited). Other people's emergency
 * numbers do not count – two workers may share a relative.
 */
export async function emergencyMobileProblem(e: Pick<Employee, 'id' | 'mobile' | 'emergencyMobile'>): Promise<string | undefined> {
  if (!e.emergencyMobile) return undefined;
  if (e.emergencyMobile === e.mobile) return EMERGENCY_SAME_AS_OWN;
  const others = await listEmployees(null);
  return others.some((o) => o.id !== e.id && o.status !== 'EXITED' && o.mobile === e.emergencyMobile) ? EMERGENCY_IS_EMPLOYEE : undefined;
}

export async function minWageProblem(e: Employee): Promise<string | undefined> {
  if (!e.skill || !e.dailyWage) return undefined;
  const { versions } = (await getStatutory({} as ApiRequest)) as { versions: StatutoryRates[] };
  const rates = ratesOn(versions, e.doj || istDate());
  const min = rates?.minWages[e.skill];
  if (min && e.dailyWage < min) return `Below the Gujarat minimum wage for ${SKILL_LABELS[e.skill].toLowerCase()} work (₹${min}/day)`;
  return undefined;
}

export const submit: Handler = async (req) => {
  const before = await load(req);
  requireStatus(before, EDITABLE_STATUSES, 'submit');
  const secrets = await revealSecrets(before);
  // medical / police only where the employee's site needs them (Sites → site settings)
  // medical / police only where the site asks for them; on a rejoin they must be new (after the last exit)
  const needs = await needsOfSite(before.siteCode);
  const { errors } = validateEmployee({ ...(before as unknown as Record<string, unknown>), ...secrets }, 'submit', istDate(), needs, { certificateLimit: rejoinCertificateLimit(before) });
  if (before.rejoin) Object.assign(errors, { ...rejoinCertificateProblems(before, before.rejoin.lastExit.date), ...pick(errors, ['medicalDate', 'policeDate']) });
  const missing = requiredDocsFor(before, needs).filter((d) => !before.docs[d]);
  // Sites with Male / Female shifts: gender alone decides the shift (no override)
  const shiftRule = await shiftFor(before);
  if (shiftRule.shiftId) delete errors.shiftId;
  const all: Record<string, string | undefined> = {
    ...errors,
    shiftId: shiftRule.error ?? errors.shiftId,
    ...(await checkLinks({ ...before, shiftId: shiftRule.shiftId ?? before.shiftId }, req)),
    dailyWage: errors.dailyWage ?? (await minWageProblem(before)),
    emergencyMobile: errors.emergencyMobile ?? (await emergencyMobileProblem(before)),
    docs: missing.length ? `Upload: ${missing.map(docLabel).join(', ')}` : undefined,
    consent: before.consent ? undefined : "Record the employee's consent for KYC verification",
  };
  if (before.registrationType === 'EXISTING' && before.existingUin) {
    const s = await seriesOf(before);
    if (parseUin(before.existingUin, s) === null) all.existingUin = `Must look like ${formatUin(1, s)} (${s.prefix} + ${s.digits} digits)`;
  }
  fail(all);

  const next: EmployeeRecord = {
    ...before,
    shiftId: shiftRule.shiftId ?? before.shiftId,
    status: 'PENDING_APPROVAL',
    submitCount: before.submitCount + 1,
    submittedAt: now(),
    updatedAt: now(),
  };
  const again = before.submitCount > 0;
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: before.rejoin
      ? { action: 'submit', summary: 'Rejoin submitted for HO approval' }
      : { action: again ? 'resubmit' : 'submit', summary: again ? `Resubmitted for approval (submission ${next.submitCount})` : 'Submitted for HO approval' },
    audit: { action: again ? 'employee.resubmit' : 'employee.submit', summary: `${again ? 'Resubmitted' : 'Submitted'} ${describe(next)} for approval` },
  });
  return publicEmployee(next);
};

// ---------------- HO decision: approve (issues the GP number) / reject ----------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The number series of the employee's company (each company has its own since 09 Dec 2026). */
async function seriesOf(e: Pick<Employee, 'company'>): Promise<Company> {
  const c = await getCompany(e.company);
  if (!c) throw badRequest(`${e.company ? `Company ${e.company} is not on the Companies list` : 'No company chosen'} – set the employee's company first`, { fields: { company: 'Choose a company' } });
  return c;
}

/**
 * plan.md 2.1a: one transaction moves the company's counter n → n+1 (only if still n), sets the
 * employee's number (only if still pending), and creates the UIN guard (only if free).
 * A concurrent approval makes the counter condition fail – then we retry with the next number.
 */
export const approve: Handler = async (req) => {
  const b = (req.body ?? {}) as { checklist?: Record<string, boolean>; override?: boolean; remarks?: string };
  const remarks = String(b.remarks ?? '').trim();
  const unticked = checklistKeysFor(await load(req)).filter((k) => b.checklist?.[k] !== true);
  if (unticked.length && !b.override) {
    throw badRequest(`Tick every field as matching its document, or approve with an override and a remark (${unticked.length} not ticked)`, { fields: { checklist: 'Incomplete' } });
  }
  if (b.override && !remarks) throw badRequest('An override needs a remark explaining why', { fields: { remarks: 'Required for an override' } });

  for (let attempt = 0; attempt < 8; attempt++) {
    const before = await load(req);
    requireStatus(before, ['PENDING_APPROVAL'], 'approve');
    const s = await seriesOf(before);
    let uin: string;
    let counterNext: typeof s | null;
    if (before.rejoin) {
      // same person, same GP number – its lock already points at this record
      uin = before.uin;
      counterNext = null;
    } else if (before.registrationType === 'EXISTING') {
      const n = parseUin(before.existingUin, s);
      if (n === null) throw badRequest(`Existing number ${before.existingUin} does not match the format ${s.prefix} + ${s.digits} digits`);
      uin = formatUin(n, s);
      // keep new numbers clear of carried-over ones
      counterNext = n > s.last ? { ...s, last: n, version: s.version + 1, updatedAt: now(), updatedBy: req.user.name } : null;
    } else {
      const n = s.last + 1;
      if (String(n).length > s.digits) throw conflict(`${s.code}'s ${s.digits}-digit sequence is full – increase its digits on the Companies page`);
      uin = formatUin(n, s);
      counterNext = { ...s, last: n, issuedCount: s.issuedCount + 1, version: s.version + 1, updatedAt: now(), updatedBy: req.user.name };
    }

    const at = now();
    const next: EmployeeRecord = {
      ...before,
      status: 'APPROVED',
      uin,
      approval: { by: req.user.name, at, override: Boolean(b.override && unticked.length), remarks },
      rejection: null,
      shiftHistory: before.rejoin
        ? [...(before.shiftHistory ?? []), { shiftId: before.shiftId, from: before.doj || istDate(), by: req.user.name, at }]
        : before.shiftHistory?.length
          ? before.shiftHistory
          : [{ shiftId: before.shiftId, from: before.doj || istDate(), by: req.user.name, at }],
      rejoin: null,
      updatedAt: at,
    };
    delete next.rejoinSnapshot;
    const extra: NonNullable<SaveOptions['extra']> = before.rejoin ? [] : [
      {
        name: 'UIN',
        item: {
          Put: {
            TableName: T.registry,
            Item: { ...key.guard('UIN', uin), entity: 'GUARD', employeeId: before.id, siteCode: before.siteCode, issuedAt: at, issuedBy: req.user.name },
            ConditionExpression: 'attribute_not_exists(pk)',
          },
        },
      },
    ];
    if (counterNext) {
      extra.push({
        name: 'counter',
        item: {
          Put: {
            TableName: T.registry,
            Item: companyItem(counterNext),
            ConditionExpression: 'version = :v',
            ExpressionAttributeValues: { ':v': s.version },
          },
        },
      });
    }
    const override = next.approval!.override;
    try {
      await saveEmployee({
        before,
        after: next,
        actor: actor(req),
        condition: { expression: '#st = :pending', values: { ':pending': 'PENDING_APPROVAL' }, names: { '#st': 'status' } },
        history: {
          action: 'approve',
          summary: before.rejoin
            ? `Rejoin approved by HO – same employee number ${uin}, joining on ${before.doj}${override ? ' – approved with override' : ''}`
            : `Approved by HO – employee number ${uin}${before.registrationType === 'EXISTING' ? ' (existing number kept)' : ''}${override ? ' – approved with override' : ''}`,
          remarks: remarks || undefined,
        },
        audit: {
          action: override ? 'employee.approve_override' : 'employee.approve',
          summary: `Approved ${before.rejoin ? 'the rejoin of ' : ''}${before.name} at ${before.siteCode} – ${uin}${override ? ' (override)' : ''}`,
          meta: { uin, siteCode: before.siteCode, checklist: b.checklist ?? {}, remarks },
        },
        extra,
      });
      return publicEmployee(next);
    } catch (e) {
      // someone else took this number – try the next one
      if (e instanceof HttpError && e.code === 'retry') {
        await sleep(20 + Math.random() * 60 * (attempt + 1));
        continue;
      }
      throw e;
    }
  }
  throw new HttpError(503, 'busy', 'Many approvals are happening at once. Please try again.');
};

export const reject: Handler = async (req) => {
  const before = await load(req);
  requireStatus(before, ['PENDING_APPROVAL'], 'reject');
  const b = (req.body ?? {}) as { remarks?: string; fields?: unknown };
  const remarks = String(b.remarks ?? '').trim();
  const fields = Array.isArray(b.fields) ? [...new Set(b.fields.map(String))].slice(0, 60) : [];
  if (!remarks) throw badRequest('Write what Site HR must fix', { fields: { remarks: 'Required' } });
  const at = now();
  const next: EmployeeRecord = { ...before, status: 'REJECTED', rejectCount: before.rejectCount + 1, rejection: { remarks, fields, by: req.user.name, at }, updatedAt: at };
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: { action: 'reject', summary: `Rejected by HO`, remarks, fields },
    audit: { action: 'employee.reject', summary: `Rejected ${before.name} at ${before.siteCode}`, meta: { remarks, fields } },
  });
  return publicEmployee(next);
};

// ---------------- shift change (after approval) ----------------

/** Move an approved employee to another shift of their site from a date (e.g. night shift from 1 Dec). */
export const changeShift: Handler = async (req) => {
  const before = await load(req);
  requireStatus(before, ['APPROVED', 'ACTIVE'], 'change the shift');
  const b = (req.body ?? {}) as { shiftId?: string; from?: string };
  const from = String(b.from ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw badRequest('Pick the date the new shift starts', { fields: { from: 'Required' } });
  const sh = b.shiftId ? await getShift(String(b.shiftId)) : null;
  if (!sh || !sh.active || sh.siteCode !== before.siteCode) throw badRequest(`Choose an active shift of ${before.siteCode}`, { fields: { shiftId: 'Required' } });
  const hist = before.shiftHistory?.length ? before.shiftHistory : [{ shiftId: before.shiftId, from: before.doj, by: '', at: '' }];
  const last = hist[hist.length - 1];
  if (from <= last.from) throw badRequest(`Must start after ${last.from}, when the current shift began`, { fields: { from: `After ${last.from}` } });
  if (sh.id === last.shiftId) throw badRequest('That is already the current shift');
  const at = now();
  const next: EmployeeRecord = { ...before, shiftId: sh.id, shiftHistory: [...hist, { shiftId: sh.id, from, by: req.user.name, at }], updatedAt: at };
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: { action: 'shift', summary: `Shift changed to ${sh.name} from ${from}` },
    audit: { action: 'employee.shift', summary: `Moved ${describe(before)} to shift ${sh.name} from ${from}` },
  });
  return publicEmployee(next);
};

// ---------------- exit ----------------

/**
 * Date of exit today or earlier → Exited now. A later date → scheduled: the employee stays
 * Approved / Active (still working) and the daily job marks them Exited on that date
 * (lib/exits.ts). Marking again with another date moves the scheduled exit.
 */
export const exit: Handler = async (req) => {
  const before = await load(req);
  requireStatus(before, ['APPROVED', 'ACTIVE'], 'mark exit');
  const b = (req.body ?? {}) as { date?: string; reason?: string };
  const date = String(b.date ?? '');
  const reason = String(b.reason ?? '').trim();
  const today = istDate();
  const errs: Record<string, string | undefined> = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errs.date = 'Pick the date of exit';
  else if (before.doj && date < before.doj) errs.date = 'Exit cannot be before the joining date';
  else if (date > addDays(today, 366)) errs.date = 'The date of exit can be at most a year ahead';
  if (reason.length < 3) errs.reason = 'Give a reason';
  fail(errs);
  const at = now();
  const info = { date, reason, by: req.user.name, at };
  const scheduled = date > today;
  const extra: NonNullable<Parameters<typeof saveEmployee>[0]['extra']> = [];
  // an exit scheduled earlier: its queue item goes (unless the same date is queued again – one write)
  if (before.exit && !(scheduled && before.exit.date === date)) extra.push({ item: exitQueueDelete(before.exit.date, before.id), name: 'exit-queue-old' });
  if (scheduled) extra.push({ item: exitQueuePut(date, before.id), name: 'exit-queue' });
  // exited now: the period that ended goes into the service history (GP number, dates, site, designation …)
  const next: EmployeeRecord = scheduled
    ? { ...before, exit: info, updatedAt: at }
    : { ...before, status: 'EXITED', exit: info, previousService: await withEndedPeriod(before, info), updatedAt: at };
  const moved = before.exit && before.exit.date !== date ? ` (was ${before.exit.date})` : '';
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: scheduled
      ? { action: 'exit-scheduled', summary: `Exit scheduled for ${date}${moved} – works until then`, remarks: reason }
      : { action: 'exit', summary: `Exited on ${date}`, remarks: reason },
    audit: scheduled
      ? { action: 'employee.exit.schedule', summary: `Scheduled ${describe(before)} to exit on ${date}${moved}`, meta: { reason } }
      : { action: 'employee.exit', summary: `Marked ${describe(before)} as exited on ${date}`, meta: { reason } },
    extra,
  });
  return publicEmployee(next);
};

/** Cancels an exit that is scheduled but has not happened yet (the employee keeps working). */
export const cancelExit: Handler = async (req) => {
  const before = await load(req);
  requireStatus(before, ['APPROVED', 'ACTIVE'], 'cancel the exit');
  if (!before.exit) throw conflict('No exit is scheduled for this employee');
  const reason = String((req.body as { reason?: unknown } | undefined)?.reason ?? '').trim();
  const at = now();
  const next: EmployeeRecord = { ...before, exit: null, updatedAt: at };
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: { action: 'exit-cancel', summary: `Scheduled exit on ${before.exit.date} cancelled`, remarks: reason || undefined },
    audit: { action: 'employee.exit.cancel', summary: `Cancelled the exit of ${describe(before)} scheduled for ${before.exit.date}`, meta: { reason } },
    extra: [{ item: exitQueueDelete(before.exit.date, before.id), name: 'exit-queue' }],
  });
  return publicEmployee(next);
};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ---------------- delete ----------------

/**
 * Draft (never sent to HO): deleted for good – record, history, Aadhaar / PAN locks and the
 * uploaded files – so the person can be registered again. Site HR (own sites) and above.
 * Exited employee: removed from every list but kept (labour / PF / ESIC records must be kept for
 * years and the GP number is never reused) – Super Admin only (employee.delete), with a reason.
 * Anything else cannot be deleted.
 */
export const remove: Handler = async (req) => {
  const before = await load(req);
  const reason = String((req.body as { reason?: unknown } | undefined)?.reason ?? '').trim().replace(/\s+/g, ' ');
  // a rejoin draft is a returning employee's record – never deleted; Cancel rejoin puts it back
  if (before.rejoin) throw conflict('This employee is rejoining – use Cancel rejoin to put the record back to Exited');
  if (before.status === 'DRAFT') {
    const others = await listEmployeeDocs(before.id); // read first: their rows go with the record
    await deleteDraft(before, actor(req), `Deleted the draft registration of ${describe(before)}${reason ? ` – ${reason}` : ''}`);
    const files = [...Object.values(before.docs ?? {}).map((d) => d?.key), ...others.map((d) => d.key)].filter((k): k is string => Boolean(k));
    await Promise.all(files.map((k) => deleteObject(k).catch(() => undefined))); // a leftover file is harmless; the record is gone
    return { deleted: true, permanent: true };
  }
  if (before.status === 'EXITED') {
    if (!req.user.permissions.includes('employee.delete')) throw new HttpError(403, 'forbidden', 'Only the Super Admin can remove an exited employee');
    if (before.removed) throw conflict('Already removed');
    if (!reason) fail({ reason: 'Give the reason' });
    const at = now();
    const next: EmployeeRecord = { ...before, removed: { at, by: req.user.name, reason: reason.slice(0, 300) }, updatedAt: at };
    await saveEmployee({
      before,
      after: next,
      actor: actor(req),
      history: { action: 'remove', summary: 'Removed from the lists (record kept)', remarks: reason },
      audit: { action: 'employee.remove', summary: `Removed exited employee ${describe(before)} from the lists`, meta: { reason } },
    });
    return { deleted: true, permanent: false };
  }
  throw conflict(`Only drafts and exited employees can be deleted – this one is ${STATUS_LABELS[before.status].toLowerCase()}`);
};
