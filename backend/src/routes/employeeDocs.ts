import { randomUUID } from 'node:crypto';
import { istDate, EMPLOYEE_DOC_MAX_BYTES, EMPLOYEE_DOC_MIME_TYPES, employeeDocLabel, validateEmployeeDocument, type EmployeeDocument } from '@hrms/shared';
import { writeAudit } from '../lib/audit.ts';
import { addHistory, deleteEmployeeDoc, getEmployeeDoc, listEmployeeDocs, putEmployeeDoc } from '../lib/employeeDocs.ts';
import { badRequest, created, notFound, type Handler } from '../lib/http.ts';
import { objectInfo, presignDownload, presignUpload } from '../lib/storage.ts';
import { pageOf } from '../lib/paging.ts';
import { checkRotatedCopy, jpgName, requireRotate, rotateUploadUrl, turnLabel } from '../lib/rotate.ts';
import { actor, describe, fail, load } from './employees.ts';

/**
 * An employee's other papers (03 Dec 2026): bond, salary agreement, appointment letter, other.
 * Any number, at any status (also after approval – they are not KYC, so no change request);
 * Site HR for their own sites and above. Uploads go straight to storage like the KYC documents.
 * Removing takes it off the employee page; the stored file is kept and the audit trail records it.
 */

export const list: Handler = async (req) => {
  const e = await load(req);
  const docs = (await listEmployeeDocs(e.id)).filter((d) => d.status === 'READY');
  docs.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  return { ...pageOf(docs, req.query), today: istDate() };
};

/** Step 1: details + a short-lived upload URL. */
export const create: Handler = async (req) => {
  const e = await load(req);
  if (e.removed) throw badRequest('This employee has been removed from the lists');
  const b = (req.body ?? {}) as Record<string, unknown>;
  const { value, errors } = validateEmployeeDocument(b);
  if (!(EMPLOYEE_DOC_MIME_TYPES as readonly string[]).includes(String(b.contentType))) errors.file = 'Only PDF, JPEG or PNG files';
  const size = Number(b.size);
  if (!Number.isFinite(size) || size <= 0 || size > EMPLOYEE_DOC_MAX_BYTES) errors.file = `Files must be under ${EMPLOYEE_DOC_MAX_BYTES / 1024 / 1024} MB`;
  fail(errors);
  const id = randomUUID();
  const ext = b.contentType === 'application/pdf' ? 'pdf' : b.contentType === 'image/png' ? 'png' : 'jpg';
  const objectKey = `employees/${e.id}/other/${id}.${ext}`;
  const now = new Date().toISOString();
  const doc: EmployeeDocument = {
    id,
    employeeId: e.id,
    docType: value.docType!,
    title: value.title!,
    number: value.number ?? '',
    issueDate: value.issueDate ?? '',
    expiryDate: value.expiryDate ?? '',
    key: objectKey,
    contentType: String(b.contentType),
    size: 0,
    fileName: String(b.fileName ?? '').replace(/[^\w .()-]/g, '').slice(0, 100) || `document.${ext}`,
    status: 'UPLOADING',
    uploadedAt: now,
    uploadedBy: req.user.name,
    updatedAt: now,
  };
  await putEmployeeDoc(doc);
  return created({ doc, upload: await presignUpload(objectKey, doc.contentType, EMPLOYEE_DOC_MAX_BYTES) });
};

/** Step 2: the file arrived → READY. Also edits type / title / number / dates later. */
export const update: Handler = async (req) => {
  const e = await load(req);
  const before = await getEmployeeDoc(e.id, req.params.docId);
  if (!before) throw notFound('Document');
  const { value, errors } = validateEmployeeDocument({ ...before, ...((req.body ?? {}) as Record<string, unknown>) });
  fail(errors);
  const after: EmployeeDocument = { ...before, ...value, updatedAt: new Date().toISOString() } as EmployeeDocument;
  const arriving = before.status === 'UPLOADING';
  if (arriving) {
    const info = await objectInfo(before.key);
    if (!info) throw badRequest('The file did not arrive – upload it again');
    after.size = info.size;
    after.status = 'READY';
  }
  await putEmployeeDoc(after);
  const what = `${employeeDocLabel(after.docType)} “${after.title}”`;
  await writeAudit(actor(req), {
    action: arriving ? 'employee.otherdoc.upload' : 'employee.otherdoc.update',
    entityType: 'EMPLOYEE',
    entityId: e.id,
    summary: `${arriving ? 'Uploaded' : 'Updated'} ${what} for ${describe(e)}`,
  });
  if (arriving) await addHistory(e.id, actor(req), { action: 'document', summary: `Uploaded ${what}` });
  return after;
};

export const download: Handler = async (req) => {
  const e = await load(req);
  const d = await getEmployeeDoc(e.id, req.params.docId);
  if (!d || d.status !== 'READY') throw notFound('Document');
  return { url: await presignDownload(d.key, d.fileName), contentType: d.contentType, fileName: d.fileName };
};

/** Rotate an image (07 Dec 2026), step 1: where to upload the turned copy. */
export const rotateUrl: Handler = async (req) => {
  const e = await load(req);
  requireRotate(req);
  const d = await getEmployeeDoc(e.id, req.params.docId);
  if (!d || d.status !== 'READY') throw notFound('Document');
  return rotateUploadUrl(d.key, d.contentType);
};

/** Step 2: the document points at the turned copy (the old file stays in storage). */
export const rotateConfirm: Handler = async (req) => {
  const e = await load(req);
  requireRotate(req);
  const d = await getEmployeeDoc(e.id, req.params.docId);
  if (!d || d.status !== 'READY') throw notFound('Document');
  const b = (req.body ?? {}) as { key?: unknown; turns?: unknown };
  const r = await checkRotatedCopy(d.key, b.key, b.turns);
  const after: EmployeeDocument = { ...d, key: r.key, size: r.size, contentType: 'image/jpeg', fileName: jpgName(d.fileName), updatedAt: new Date().toISOString() };
  await putEmployeeDoc(after);
  const what = `${employeeDocLabel(d.docType)} “${d.title}” ${turnLabel(r.turns)}`;
  await writeAudit(actor(req), { action: 'employee.otherdoc.rotate', entityType: 'EMPLOYEE', entityId: e.id, summary: `Rotated ${what} for ${describe(e)}`, meta: { previousKey: d.key } });
  await addHistory(e.id, actor(req), { action: 'document', summary: `Rotated ${what}` });
  return after;
};

export const remove: Handler = async (req) => {
  const e = await load(req);
  const d = await getEmployeeDoc(e.id, req.params.docId);
  if (!d) throw notFound('Document');
  await deleteEmployeeDoc(e.id, d.id);
  const what = `${employeeDocLabel(d.docType)} “${d.title}”`;
  await writeAudit(actor(req), { action: 'employee.otherdoc.delete', entityType: 'EMPLOYEE', entityId: e.id, summary: `Removed ${what} from ${describe(e)}` });
  await addHistory(e.id, actor(req), { action: 'document', summary: `Removed ${what}` });
  return { deleted: true };
};
