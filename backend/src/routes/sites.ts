import { randomUUID } from 'node:crypto';
import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import {
  seesDrafts,
  EMPLOYEE_STATUS,
  SITE_DOC_MAX_BYTES,
  SITE_DOC_MIME_TYPES,
  expiryState,
  istDate,
  siteDocLabel,
  validateSiteDocument,
  type EmployeeStatus,
  type SiteDocument,
} from '@hrms/shared';
import { actorOf, writeAudit } from '../lib/audit.ts';
import { requireSite } from '../lib/auth.ts';
import { ddb, T } from '../lib/db.ts';
import { directory } from '../lib/directory.ts';
import { listEmployees } from '../lib/employees.ts';
import { badRequest, created, notFound, type ApiRequest, type Handler } from '../lib/http.ts';
import { getMaster, listMaster } from '../lib/masters.ts';
import { objectInfo, presignDownload, presignUpload } from '../lib/storage.ts';
import { key } from '../lib/table.ts';
import { pageOf } from '../lib/paging.ts';
import { checkRotatedCopy, jpgName, rotateUploadUrl, turnLabel } from '../lib/rotate.ts';
import { listShifts } from './shifts.ts';

/** Site page: who runs it, who works there, its shifts, machines and paperwork. */

async function loadSite(req: ApiRequest) {
  const site = await getMaster('sites', req.params.id);
  if (!site) throw notFound('Site');
  requireSite(req.user, site.code); // Site HR: own sites only
  return site;
}

const strip = ({ entity, ...rest }: Record<string, unknown>) => rest as unknown as SiteDocument;

async function listDocs(siteCode: string): Promise<SiteDocument[]> {
  const r = await ddb.send(new QueryCommand({ TableName: T.siteDocuments, KeyConditionExpression: 'siteCode = :s', ExpressionAttributeValues: { ':s': siteCode } }));
  return (r.Items ?? []).map(strip);
}

async function getDoc(siteCode: string, id: string): Promise<SiteDocument | null> {
  if (!/^[a-f0-9-]{8,40}$/.test(id)) return null;
  const r = await ddb.send(new GetCommand({ TableName: T.siteDocuments, Key: key.siteDoc(siteCode, id) }));
  return r.Item ? strip(r.Item) : null;
}

const putDoc = (d: SiteDocument) => ddb.send(new PutCommand({ TableName: T.siteDocuments, Item: { ...d, ...key.siteDoc(d.siteCode, d.id) } }));

function fail(errors: Record<string, string | undefined>) {
  const e = Object.fromEntries(Object.entries(errors).filter(([, v]) => v)) as Record<string, string>;
  if (Object.keys(e).length) throw badRequest(Object.values(e).join('. '), { fields: e });
}

export const overview: Handler = async (req) => {
  const site = await loadSite(req);
  const today = istDate();
  const [users, shifts, devices, employees, docs] = await Promise.all([
    directory().list(),
    listShifts(site.code),
    listMaster('devices'),
    listEmployees([site.code]),
    listDocs(site.code),
  ]);
  const byStatus = Object.fromEntries(EMPLOYEE_STATUS.map((s) => [s, 0])) as Record<EmployeeStatus, number>;
  // drafts are Site HR's work in progress: counted for Site HR only
  const drafts = seesDrafts(req.user.roles);
  for (const e of employees) if (drafts || e.status !== 'DRAFT') byStatus[e.status]++;
  const ready = docs.filter((d) => d.status === 'READY');
  return {
    site,
    siteHrs: users
      .filter((u) => u.roles.includes('SITE_HR') && u.sites.includes(site.code))
      .map((u) => ({ sub: u.sub, name: u.name, email: u.email, phone: u.phone, enabled: u.enabled, status: u.status }))
      .sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name)),
    shifts: shifts.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)),
    devices: devices.filter((d) => d.siteCode === site.code),
    employees: {
      working: byStatus.APPROVED + byStatus.ACTIVE,
      inProgress: byStatus.DRAFT + byStatus.PENDING_APPROVAL + byStatus.REJECTED,
      exited: byStatus.EXITED,
      byStatus,
    },
    documents: {
      total: ready.length,
      expired: ready.filter((d) => expiryState(d.expiryDate, today) === 'expired').length,
      expiring: ready.filter((d) => expiryState(d.expiryDate, today) === 'expiring').length,
    },
    today,
  };
};

export const documents: Handler = async (req) => {
  const site = await loadSite(req);
  const docs = (await listDocs(site.code)).filter((d) => d.status === 'READY');
  docs.sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999') || a.title.localeCompare(b.title));
  return { ...pageOf(docs, req.query), today: istDate() };
};

/** Step 1: details + a short-lived upload URL. The browser uploads straight to storage. */
export const createDocument: Handler = async (req) => {
  const site = await loadSite(req);
  const b = (req.body ?? {}) as Record<string, unknown>;
  const { value, errors } = validateSiteDocument(b);
  if (!(SITE_DOC_MIME_TYPES as readonly string[]).includes(String(b.contentType))) errors.file = 'Only PDF, JPEG or PNG files';
  const size = Number(b.size);
  if (!Number.isFinite(size) || size <= 0 || size > SITE_DOC_MAX_BYTES) errors.file = `Files must be under ${SITE_DOC_MAX_BYTES / 1024 / 1024} MB`;
  fail(errors);
  const id = randomUUID();
  const ext = b.contentType === 'application/pdf' ? 'pdf' : b.contentType === 'image/png' ? 'png' : 'jpg';
  const objectKey = `sites/${site.code}/${id}.${ext}`;
  const now = new Date().toISOString();
  const doc: SiteDocument = {
    id,
    siteCode: site.code,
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
  await putDoc(doc);
  return created({ doc, upload: await presignUpload(objectKey, doc.contentType, SITE_DOC_MAX_BYTES) });
};

/** Step 2: the file arrived → READY. Also edits title / number / dates of an existing document. */
export const updateDocument: Handler = async (req) => {
  const site = await loadSite(req);
  const before = await getDoc(site.code, req.params.docId);
  if (!before) throw notFound('Document');
  const b = (req.body ?? {}) as Record<string, unknown>;
  const { value, errors } = validateSiteDocument({ ...before, ...b });
  fail(errors);
  const after: SiteDocument = { ...before, ...value, updatedAt: new Date().toISOString() };
  const arriving = before.status === 'UPLOADING';
  if (arriving) {
    const info = await objectInfo(before.key);
    if (!info) throw badRequest('The file did not arrive – upload it again');
    after.size = info.size;
    after.status = 'READY';
  }
  await putDoc(after);
  await writeAudit(actorOf(req.user, req.sourceIp), {
    action: arriving ? 'site.document.upload' : 'site.document.update',
    entityType: 'SITES',
    entityId: site.code,
    summary: `${arriving ? 'Uploaded' : 'Updated'} ${siteDocLabel(after.docType)} “${after.title}” for ${site.code}`,
  });
  return after;
};

export const downloadDocument: Handler = async (req) => {
  const site = await loadSite(req);
  const d = await getDoc(site.code, req.params.docId);
  if (!d || d.status !== 'READY') throw notFound('Document');
  return { url: await presignDownload(d.key, d.fileName), contentType: d.contentType, fileName: d.fileName };
};

/** Rotate an image (07 Dec 2026), step 1: where to upload the turned copy. */
export const rotateDocumentUrl: Handler = async (req) => {
  const site = await loadSite(req);
  const d = await getDoc(site.code, req.params.docId);
  if (!d || d.status !== 'READY') throw notFound('Document');
  return rotateUploadUrl(d.key, d.contentType);
};

/** Step 2: the document points at the turned copy (the old file stays in storage). */
export const rotateDocument: Handler = async (req) => {
  const site = await loadSite(req);
  const d = await getDoc(site.code, req.params.docId);
  if (!d || d.status !== 'READY') throw notFound('Document');
  const b = (req.body ?? {}) as { key?: unknown; turns?: unknown };
  const r = await checkRotatedCopy(d.key, b.key, b.turns);
  const after: SiteDocument = { ...d, key: r.key, size: r.size, contentType: 'image/jpeg', fileName: jpgName(d.fileName), updatedAt: new Date().toISOString() };
  await putDoc(after);
  await writeAudit(actorOf(req.user, req.sourceIp), {
    action: 'site.document.rotate',
    entityType: 'SITES',
    entityId: site.code,
    summary: `Rotated ${siteDocLabel(d.docType)} “${d.title}” ${turnLabel(r.turns)} for ${site.code}`,
    meta: { previousKey: d.key },
  });
  return after;
};

/** Removes it from the site page; the stored file is kept (versioned bucket) and the audit trail records it. */
export const deleteDocument: Handler = async (req) => {
  const site = await loadSite(req);
  const d = await getDoc(site.code, req.params.docId);
  if (!d) throw notFound('Document');
  await ddb.send(new DeleteCommand({ TableName: T.siteDocuments, Key: key.siteDoc(site.code, d.id) }));
  await writeAudit(actorOf(req.user, req.sourceIp), {
    action: 'site.document.delete',
    entityType: 'SITES',
    entityId: site.code,
    summary: `Removed ${siteDocLabel(d.docType)} “${d.title}” from ${site.code}`,
  });
  return { deleted: true };
};
