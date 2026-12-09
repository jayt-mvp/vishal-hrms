import { randomUUID } from 'node:crypto';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import {
  CORRECTABLE_STATUSES,
  DOC_MAX_BYTES,
  DOC_MIME_TYPES,
  EMERGENCY_SAME_AS_OWN,
  FIELD_LABELS,
  LOCKED_AFTER_APPROVAL,
  requiredFieldsFor,
  docLabel,
  istDate,
  maskAadhaar,
  maskAccount,
  normalizeMobile,
  requestedFieldNames,
  validateEmployee,
  type ChangeRequest,
  type ChangeRequestFields,
  type DocType,
  type EmployeeField,
  type EmployeeInput,
} from '@hrms/shared';
import { siteFilter } from '../lib/auth.ts';
import { decryptField } from '../lib/crypto.ts';
import { ddb, T } from '../lib/db.ts';
import { aadhaarHashOf, decryptNomineeAadhaar, encryptAadhaar, encryptAccount, encryptNomineeAadhaar, listEmployees, panHashOf, publicEmployee, revealSecrets, saveEmployee, summary, type EmployeeRecord } from '../lib/employees.ts';
import { badRequest, conflict, forbidden, notFound, type ApiRequest, type Handler } from '../lib/http.ts';
import { pageOf } from '../lib/paging.ts';
import { objectInfo, presignDownload, presignUpload } from '../lib/storage.ts';
import { key } from '../lib/table.ts';
import { actor, apply, checkLinks, describe, emergencyMobileProblem, fail, isDoc, load, minWageProblem, needsOfSite, now, requireStatus } from './employees.ts';

/**
 * Change requests for approved / active employees (03 Dec 2026, plan.md 2.3).
 * Site HR prepares a request (DRAFT: fields + replacement documents, saved step by step), sends it
 * (PENDING), and HO Team / HO HR / Super Admin approve – which applies it like a Super Admin
 * correction – or reject it with remarks. One request per employee at a time, kept on the record.
 */

const names = (fields: string[]) => fields.map((k) => FIELD_LABELS[k as EmployeeField] ?? k).join(', ');

function openRequest(e: EmployeeRecord, req: ApiRequest): ChangeRequest {
  const cr = e.changeRequest;
  if (cr?.status === 'PENDING') throw conflict('This change request is with HO. Withdraw it first to make further changes.');
  if (cr?.status === 'DRAFT') return cr;
  // a new request – a rejected one keeps its values as a starting point
  const at = now();
  return {
    id: randomUUID().slice(0, 8),
    status: 'DRAFT',
    fields: cr?.status === 'REJECTED' ? { ...cr.fields } : {},
    docs: cr?.status === 'REJECTED' ? { ...cr.docs } : {},
    reason: cr?.status === 'REJECTED' ? cr.reason : '',
    requestedBy: req.user.sub,
    requestedByName: req.user.name,
    createdAt: at,
    updatedAt: at,
    submittedAt: '',
    decision: null,
  };
}

/** The Aadhaar / PAN already belongs to another employee? (checked again, atomically, on approval) */
async function guardTaken(kind: 'AADHAAR' | 'PAN', hash: string, selfId: string): Promise<boolean> {
  const g = await ddb.send(new GetCommand({ TableName: T.registry, Key: key.guard(kind, hash) }));
  return Boolean(g.Item && g.Item.employeeId !== selfId);
}

const cleanReason = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 300);

/**
 * PUT – create or update the DRAFT. Body: any employee fields (+ reason). A value equal to the
 * employee's current one is dropped from the request, so going back to it undoes that change.
 */
export const save: Handler = async (req) => {
  const before = await load(req);
  requireStatus(before, CORRECTABLE_STATUSES, 'request a change');
  const cr = openRequest(before, req);
  const { reason, ...body } = (req.body ?? {}) as Record<string, unknown>;
  const { value, errors } = validateEmployee(body, 'draft', istDate());
  for (const k of LOCKED_AFTER_APPROVAL) {
    if (value[k] !== undefined && value[k] !== before[k]) errors[k] = 'Cannot be changed after approval';
    delete value[k];
  }
  const required = requiredFieldsFor(await needsOfSite(String(value.siteCode || before.siteCode)));
  for (const [k, v] of Object.entries(value) as [EmployeeField, unknown][]) if (required.includes(k) && (v === '' || v === null)) errors[k] = `${FIELD_LABELS[k]} is required`;
  fail(errors);

  const fields: ChangeRequestFields = { ...cr.fields };
  const next: EmployeeRecord = { ...before };
  const secrets = await revealSecrets(before);
  for (const [k, v] of Object.entries(value) as [keyof EmployeeInput, unknown][]) {
    if (k === 'aadhaar') {
      if (!v || v === secrets.aadhaar) {
        delete fields.aadhaarMasked;
        next.crAadhaarEnc = undefined;
      } else {
        if (await guardTaken('AADHAAR', await aadhaarHashOf(String(v)), before.id)) fail({ aadhaar: 'This Aadhaar is already registered to another employee' });
        fields.aadhaarMasked = maskAadhaar(String(v));
        next.crAadhaarEnc = await encryptAadhaar(String(v));
      }
      continue;
    }
    if (k === 'bankAccount') {
      if (!v || v === secrets.bankAccount) {
        delete fields.bankAccountMasked;
        next.crBankAccountEnc = undefined;
      } else {
        fields.bankAccountMasked = maskAccount(String(v));
        next.crBankAccountEnc = await encryptAccount(String(v));
      }
      continue;
    }
    if (k === 'nomineeAadhaar') {
      if (!v || v === secrets.nomineeAadhaar) {
        delete fields.nomineeAadhaarMasked;
        next.crNomineeAadhaarEnc = undefined;
      } else {
        fields.nomineeAadhaarMasked = maskAadhaar(String(v));
        next.crNomineeAadhaarEnc = await encryptNomineeAadhaar(String(v));
      }
      continue;
    }
    const current = (before as unknown as Record<string, unknown>)[k];
    if (JSON.stringify(current ?? '') === JSON.stringify(v ?? '')) delete (fields as Record<string, unknown>)[k];
    else (fields as Record<string, unknown>)[k] = v;
  }

  // the employee as it would be after approval – checked now so HO gets a clean request
  const target = { ...before, ...fields } as EmployeeRecord;
  if (target.siteCode !== before.siteCode && (!fields.shiftId || target.shiftId === before.shiftId)) fail({ shiftId: `Choose a shift at ${target.siteCode}` });
  if (fields.pan && (await guardTaken('PAN', await panHashOf(fields.pan), before.id))) fail({ pan: 'This PAN is already registered to another employee' });
  fail(await checkLinks({ siteCode: fields.siteCode, company: fields.company ?? (fields.siteCode ? target.company : undefined), shiftId: fields.shiftId, designationId: fields.designationId, contractorId: fields.contractorId }, req, before.siteCode, before.company));
  if (fields.mobile !== undefined || fields.emergencyMobile !== undefined) {
    const problem = await emergencyMobileProblem({ id: before.id, mobile: target.mobile, emergencyMobile: target.emergencyMobile });
    if (problem) fail({ [fields.emergencyMobile !== undefined ? 'emergencyMobile' : 'mobile']: problem });
  }
  if (fields.dailyWage !== undefined || fields.skill !== undefined) {
    const wage = await minWageProblem(target);
    if (wage) fail({ dailyWage: wage });
  }

  const r = cleanReason(reason);
  next.changeRequest = { ...cr, fields, reason: r || cr.reason, updatedAt: now() };
  next.updatedAt = now();
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    audit: { action: 'employee.change.draft', summary: `Prepared a change request for ${describe(before)}` },
  });
  return publicEmployee(next);
};

/** DELETE – withdraw a draft or a request waiting for HO. */
export const withdraw: Handler = async (req) => {
  const before = await load(req);
  const cr = before.changeRequest;
  if (!cr || cr.status === 'REJECTED') throw notFound('Open change request');
  const next: EmployeeRecord = { ...before, changeRequest: null, crAadhaarEnc: undefined, crBankAccountEnc: undefined, crNomineeAadhaarEnc: undefined, updatedAt: now() };
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: cr.status === 'PENDING' ? { action: 'change.withdraw', summary: 'Change request withdrawn' } : undefined,
    audit: { action: 'employee.change.withdraw', summary: `Withdrew the change request for ${describe(before)}` },
  });
  return publicEmployee(next);
};

/** POST submit – DRAFT → PENDING (needs at least one change and a reason). */
export const submit: Handler = async (req) => {
  const before = await load(req);
  const cr = before.changeRequest;
  if (!cr || cr.status !== 'DRAFT') throw conflict('There is no change request being prepared');
  const fields = requestedFieldNames(cr);
  const docs = Object.keys(cr.docs) as DocType[];
  if (!fields.length && !docs.length) throw badRequest('Nothing to change yet – edit a value or add a document first');
  const reason = cleanReason((req.body as { reason?: unknown } | undefined)?.reason) || cr.reason;
  if (!reason) throw badRequest('Give the reason for the change', { fields: { reason: 'Required' } });
  const at = now();
  const next: EmployeeRecord = { ...before, changeRequest: { ...cr, status: 'PENDING', reason, submittedAt: at, updatedAt: at }, updatedAt: at };
  const what = [names(fields), docs.map(docLabel).join(', ')].filter(Boolean).join('; ');
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: { action: 'change.request', summary: `Change requested: ${what}`, remarks: reason, changes: describeChanges(before, next.changeRequest!) },
    audit: { action: 'employee.change.request', summary: `Requested a change to ${describe(before)}: ${what}`, meta: { reason } },
  });
  return publicEmployee(next);
};

/** Old → new for history and the HO screen (Aadhaar / account masked). */
function describeChanges(e: EmployeeRecord, cr: ChangeRequest): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, v] of Object.entries(cr.fields)) {
    if (k === 'aadhaarMasked') out.aadhaar = { from: e.aadhaarMasked, to: v };
    else if (k === 'bankAccountMasked') out.bankAccount = { from: e.bankAccountMasked, to: v };
    else if (k === 'nomineeAadhaarMasked') out.nomineeAadhaar = { from: e.nomineeAadhaarMasked ?? '', to: v };
    else out[k] = { from: (e as unknown as Record<string, unknown>)[k] ?? '', to: v };
  }
  for (const d of Object.keys(cr.docs) as DocType[]) out[d] = { from: e.docs[d]?.fileName ?? '', to: cr.docs[d]!.fileName };
  return out;
}

/** POST approve – applies the request to the employee (re-checked against the record as it is now). */
export const approve: Handler = async (req) => {
  const before = await load(req);
  const cr = before.changeRequest;
  if (!cr || cr.status !== 'PENDING') throw conflict('There is no change request waiting for approval');
  if (cr.requestedBy === req.user.sub) throw forbidden('You raised this request – someone else in HO must approve it');
  const remarks = cleanReason((req.body as { remarks?: unknown } | undefined)?.remarks);

  const { aadhaarMasked: _a, bankAccountMasked: _b, nomineeAadhaarMasked: _n, ...plain } = cr.fields;
  const value: Partial<EmployeeInput> = { ...plain };
  if (before.crAadhaarEnc) value.aadhaar = await decryptField(before.crAadhaarEnc, 'aadhaar');
  if (before.crBankAccountEnc) value.bankAccount = await decryptField(before.crBankAccountEnc, 'bank-account');
  if (before.crNomineeAadhaarEnc) value.nomineeAadhaar = await decryptNomineeAadhaar(before.crNomineeAadhaarEnc);
  fail(await checkLinks({ siteCode: value.siteCode, company: value.company, shiftId: value.shiftId, designationId: value.designationId, contractorId: value.contractorId }, req, before.siteCode, before.company));

  const { next, changes } = await apply(before, value);
  if ('shiftId' in changes) {
    const hist = before.shiftHistory?.length ? before.shiftHistory : [{ shiftId: before.shiftId, from: before.doj || istDate(), by: '', at: '' }];
    next.shiftHistory = [...hist.slice(0, -1), { ...hist[hist.length - 1], shiftId: next.shiftId, by: req.user.name, at: now() }];
  }
  if ('mobile' in changes || 'emergencyMobile' in changes) {
    if (next.emergencyMobile && normalizeMobile(next.emergencyMobile) === normalizeMobile(next.mobile)) fail({ emergencyMobile: EMERGENCY_SAME_AS_OWN });
    const problem = await emergencyMobileProblem(next);
    if (problem) fail({ emergencyMobile: problem });
  }
  if ('dailyWage' in changes || 'skill' in changes) {
    const wage = await minWageProblem(next);
    if (wage) fail({ dailyWage: wage });
  }
  const docs = Object.keys(cr.docs) as DocType[];
  for (const d of docs) {
    changes[d] = { from: before.docs[d]?.fileName ?? '', to: cr.docs[d]!.fileName };
    next.docs = { ...next.docs, [d]: cr.docs[d]! };
  }
  next.changeRequest = null;
  next.crAadhaarEnc = undefined;
  next.crBankAccountEnc = undefined;
  next.crNomineeAadhaarEnc = undefined;
  next.updatedAt = now();
  const what = [names(Object.keys(changes).filter((k) => !isDoc(k))), docs.map(docLabel).join(', ')].filter(Boolean).join('; ') || 'nothing left to change';
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: {
      action: 'change.approve',
      summary: `Change approved: ${what} (requested by ${cr.requestedByName})`,
      remarks: [cr.reason, remarks && `HO: ${remarks}`].filter(Boolean).join(' · '),
      changes,
    },
    audit: { action: 'employee.change.approve', summary: `Approved the change to ${describe(next)} requested by ${cr.requestedByName}: ${what}`, changes, meta: { reason: cr.reason, remarks } },
  });
  return publicEmployee(next);
};

/** POST reject – back to Site HR with remarks; the values stay as a starting point for a new request. */
export const reject: Handler = async (req) => {
  const before = await load(req);
  const cr = before.changeRequest;
  if (!cr || cr.status !== 'PENDING') throw conflict('There is no change request waiting for approval');
  const remarks = cleanReason((req.body as { remarks?: unknown } | undefined)?.remarks);
  if (!remarks) throw badRequest('Say why it is rejected', { fields: { remarks: 'Required' } });
  const at = now();
  const next: EmployeeRecord = {
    ...before,
    changeRequest: { ...cr, status: 'REJECTED', updatedAt: at, decision: { by: req.user.sub, byName: req.user.name, at, remarks } },
    updatedAt: at,
  };
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    history: { action: 'change.reject', summary: 'Change request rejected', remarks },
    audit: { action: 'employee.change.reject', summary: `Rejected the change requested for ${describe(before)}`, meta: { remarks } },
  });
  return publicEmployee(next);
};

// ---------------- documents ----------------

/** POST – upload URL for a replacement document (kept apart from the current one until approval). */
export const docUploadUrl: Handler = async (req) => {
  const e = await load(req);
  requireStatus(e, CORRECTABLE_STATUSES, 'request a change');
  openRequest(e, req); // refuses while PENDING
  const b = (req.body ?? {}) as { docType?: string; contentType?: string; size?: number };
  const errs: Record<string, string | undefined> = {};
  if (!b.docType || !isDoc(b.docType)) errs.docType = 'Unknown document type';
  if (!(DOC_MIME_TYPES as readonly string[]).includes(String(b.contentType))) errs.contentType = 'Only PDF or JPEG files are allowed';
  if (!Number.isFinite(b.size) || Number(b.size) <= 0 || Number(b.size) > DOC_MAX_BYTES) errs.size = `Files must be under ${DOC_MAX_BYTES / 1024 / 1024} MB`;
  fail(errs);
  const objectKey = `employees/${e.id}/requests/${b.docType}/${randomUUID()}.${b.contentType === 'application/pdf' ? 'pdf' : 'jpg'}`;
  return { key: objectKey, ...(await presignUpload(objectKey, String(b.contentType), DOC_MAX_BYTES)) };
};

/** PUT – after the upload, add it to the request. */
export const docConfirm: Handler = async (req) => {
  const before = await load(req);
  requireStatus(before, CORRECTABLE_STATUSES, 'request a change');
  const cr = openRequest(before, req);
  const doc = req.params.doc;
  if (!isDoc(doc)) throw badRequest('Unknown document type');
  const b = (req.body ?? {}) as { key?: string; fileName?: string };
  if (!b.key || !b.key.startsWith(`employees/${before.id}/requests/${doc}/`) || b.key.includes('..')) throw badRequest('Upload key does not belong to this document');
  const info = await objectInfo(b.key);
  if (!info) throw badRequest('The file did not arrive – upload it again');
  if (info.size > DOC_MAX_BYTES) throw badRequest('File is too large');
  const contentType = b.key.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg';
  const fileName = String(b.fileName ?? '').replace(/[^\w .()-]/g, '').slice(0, 100) || `${doc.toLowerCase()}.${contentType === 'application/pdf' ? 'pdf' : 'jpg'}`;
  const at = now();
  const next: EmployeeRecord = {
    ...before,
    changeRequest: { ...cr, docs: { ...cr.docs, [doc]: { key: b.key, contentType, size: info.size, fileName, uploadedAt: at, uploadedBy: req.user.name } }, updatedAt: at },
    updatedAt: at,
  };
  await saveEmployee({
    before,
    after: next,
    actor: actor(req),
    audit: { action: 'employee.change.document', summary: `Added a new ${docLabel(doc)} to the change request for ${describe(before)}` },
  });
  return publicEmployee(next);
};

/** GET – view a replacement document. */
export const docView: Handler = async (req) => {
  const e = await load(req);
  const doc = req.params.doc;
  const d = isDoc(doc) ? e.changeRequest?.docs[doc] : undefined;
  if (!d) throw notFound('Document');
  return { url: await presignDownload(d.key, d.fileName), contentType: d.contentType, fileName: d.fileName };
};

// ---------------- queue ----------------

/**
 * GET /api/change-requests – employees with a request. ?status=PENDING (default), DRAFT, REJECTED or
 * ALL; Site HR sees their own sites only. Oldest submission first.
 */
export const list: Handler = async ({ user, query }) => {
  const want = String(query.status ?? 'PENDING').toUpperCase();
  const rows = (await listEmployees(siteFilter(user)))
    .filter((e) => e.changeRequest && (want === 'ALL' || e.changeRequest.status === want))
    .sort((a, b) => (a.changeRequest!.submittedAt || a.changeRequest!.updatedAt).localeCompare(b.changeRequest!.submittedAt || b.changeRequest!.updatedAt));
  return pageOf(rows.map((e) => ({ ...summary(e), changeRequest: e.changeRequest! })), query);
};

