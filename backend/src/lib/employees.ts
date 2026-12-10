import { randomUUID } from 'node:crypto';
import { BatchWriteCommand, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { EMPLOYEE_STATUS, employeePhoto, isIncompleteDraft, type Employee, type EmployeeStatus, type EmployeeSummary, type ServicePeriod } from '@hrms/shared';
import { auditItem, type AuditActor, type AuditEntry } from './audit.ts';
import { decryptField, encryptField, hmac } from './crypto.ts';
import { ddb, T } from './db.ts';
import { HttpError, conflict } from './http.ts';
import { key } from './table.ts';

/**
 * Employee storage (plan.md 3.2). One row per employee in the employees table with every current
 * detail. Its activity log and work history (earlier service periods, shift assignments) live in their
 * own tables: saveEmployee writes them in the same transaction, getEmployee reads the work history back
 * into `previousService` / `shiftHistory`, so callers and the API see one Employee as before. Secrets never leave this module unless asked for:
 * Aadhaar, bank account and the nominee's Aadhaar are kept encrypted (KMS / local AES) plus a masked copy;
 * Aadhaar and PAN also get an HMAC used for the uniqueness guards.
 */

export interface EmployeeSecrets {
  aadhaarEnc: string;
  aadhaarHash: string;
  panHash: string;
  bankAccountEnc: string;
  nomineeAadhaarEnc: string;
  /** new numbers asked for in an open change request (applied only on approval) */
  crAadhaarEnc: string;
  crBankAccountEnc: string;
  crNomineeAadhaarEnc: string;
  /** the record as it was before a rejoin started (server only) – put back by "Cancel rejoin" */
  rejoinSnapshot: Omit<EmployeeRecord, 'rejoinSnapshot'>;
}
export type EmployeeRecord = Employee & Partial<EmployeeSecrets>;

/** index attributes on the stored row – never part of the record */
const INDEX_KEYS = ['gsi1pk', 'gsi1sk', 'gsi2pk', 'gsi2sk'] as const;
const SECRET_KEYS = ['aadhaarEnc', 'aadhaarHash', 'panHash', 'bankAccountEnc', 'crAadhaarEnc', 'crBankAccountEnc', 'nomineeAadhaarEnc', 'crNomineeAadhaarEnc', 'rejoinSnapshot'] as const;

export function publicEmployee(r: EmployeeRecord): Employee {
  const out: Record<string, unknown> = { ...r };
  for (const k of [...SECRET_KEYS, ...INDEX_KEYS]) delete out[k];
  return out as unknown as Employee;
}

export function summary(e: Employee): EmployeeSummary {
  const { id, status, uin, name, company, siteCode, contractorId, designationId, category, mobile, doj, medicalExpiry, policeExpiry, updatedAt, submittedAt, submitCount, rejectCount, registrationType, gender } = e;
  return { id, status, uin, name, company, siteCode, contractorId, designationId, category, mobile, doj, medicalExpiry: medicalExpiry ?? '', policeExpiry: policeExpiry ?? '', updatedAt, submittedAt, submitCount, rejectCount, registrationType, gender, shiftId: e.shiftId ?? '', exitDate: e.exit?.date ?? '', ...(e.rejoin ? { rejoining: true } : {}), ...(employeePhoto(e) ? { photo: employeePhoto(e) } : {}) };
}

export const aadhaarHashOf = (a: string) => hmac(`AADHAAR:${a}`);
export const panHashOf = (p: string) => hmac(`PAN:${p}`);
export const encryptAadhaar = (a: string) => encryptField(a, 'aadhaar');
export const encryptAccount = (a: string) => encryptField(a, 'bank-account');
export const encryptNomineeAadhaar = (a: string) => encryptField(a, 'nominee-aadhaar');
export const decryptNomineeAadhaar = (c: string) => decryptField(c, 'nominee-aadhaar');

export async function revealSecrets(r: EmployeeRecord): Promise<{ aadhaar: string; bankAccount: string; nomineeAadhaar: string }> {
  return {
    aadhaar: r.aadhaarEnc ? await decryptField(r.aadhaarEnc, 'aadhaar') : '',
    bankAccount: r.bankAccountEnc ? await decryptField(r.bankAccountEnc, 'bank-account') : '',
    nomineeAadhaar: r.nomineeAadhaarEnc ? await decryptNomineeAadhaar(r.nomineeAadhaarEnc) : '',
  };
}

export async function getEmployee(id: string): Promise<EmployeeRecord | null> {
  if (!/^[a-f0-9-]{8,40}$/.test(id)) return null;
  const [r, work] = await Promise.all([
    ddb.send(new GetCommand({ TableName: T.employees, Key: key.employee(id), ConsistentRead: true })),
    getWorkHistory(id),
  ]);
  if (!r.Item) return null;
  const { gsi1pk, gsi1sk, gsi2pk, gsi2sk, ...data } = r.Item;
  return { ...(data as EmployeeRecord), ...work };
}

/** Row as stored: the record without its work history, with index keys for "by status" and "by site" lists. */
export function employeeItem(e: EmployeeRecord) {
  const { gsi1pk, gsi1sk, gsi2pk, gsi2sk, previousService, shiftHistory, ...data } = e as EmployeeRecord & Record<string, unknown>;
  // index keys are always recomputed from the current status / site (never carried over from the old item)
  return {
    ...data,
    ...key.employee(e.id),
    gsi1pk: `EMPSTATUS#${e.status}`,
    gsi1sk: e.updatedAt,
    gsi2pk: `EMPSITE#${e.siteCode || 'NONE'}`,
    gsi2sk: `${e.name.toLowerCase()}#${e.id}`,
  };
}

async function queryAll(index: 'GSI1' | 'GSI2', pk: string): Promise<EmployeeRecord[]> {
  const out: EmployeeRecord[] = [];
  let start: Record<string, unknown> | undefined;
  const attr = index === 'GSI1' ? 'gsi1pk' : 'gsi2pk';
  do {
    const r = await ddb.send(
      new QueryCommand({ TableName: T.employees, IndexName: index, KeyConditionExpression: `${attr} = :p`, ExpressionAttributeValues: { ':p': pk }, ExclusiveStartKey: start }),
    );
    out.push(...((r.Items ?? []) as EmployeeRecord[]));
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

/**
 * Employees of the given sites (Site HR) or, for all-site roles, by status. Never the ones removed
 * by the Super Admin, nor drafts still without the basics (isIncompleteDraft, 10 Dec 2026) unless
 * `incomplete` asks for them (the nightly discard).
 */
export async function listEmployees(sites: string[] | null, status?: EmployeeStatus, o: { incomplete?: boolean } = {}): Promise<Employee[]> {
  let rows: EmployeeRecord[];
  if (sites) rows = (await Promise.all(sites.map((s) => queryAll('GSI2', `EMPSITE#${s}`)))).flat();
  else rows = (await Promise.all((status ? [status] : EMPLOYEE_STATUS).map((st) => queryAll('GSI1', `EMPSTATUS#${st}`)))).flat();
  return rows.filter((r) => !r.removed && (o.incomplete || !isIncompleteDraft(r))).map(publicEmployee);
}

// ---------- Work history (employee-work-history table) ----------

type ShiftAssignment = Employee['shiftHistory'][number];
type WorkRow = { employeeId: string; entry: string; type: 'SERVICE' | 'SHIFT' } & Record<string, unknown>;

/** The rows a record's work history is stored as, keyed by position (SERVICE#000, SHIFT#000 …). */
export function workHistoryRows(e: Pick<EmployeeRecord, 'id' | 'previousService' | 'shiftHistory'>): WorkRow[] {
  return [
    ...(e.previousService ?? []).map((p, i) => ({ ...key.workHistory(e.id, 'SERVICE', i), type: 'SERVICE' as const, ...p })),
    ...(e.shiftHistory ?? []).map((s, i) => ({ ...key.workHistory(e.id, 'SHIFT', i), type: 'SHIFT' as const, ...s })),
  ];
}

export async function getWorkHistory(employeeId: string): Promise<{ previousService: ServicePeriod[]; shiftHistory: ShiftAssignment[] }> {
  const out = { previousService: [] as ServicePeriod[], shiftHistory: [] as ShiftAssignment[] };
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(
      new QueryCommand({ TableName: T.employeeWorkHistory, KeyConditionExpression: 'employeeId = :e', ExpressionAttributeValues: { ':e': employeeId }, ExclusiveStartKey: start, ConsistentRead: true }),
    );
    for (const { employeeId: _e, entry: _k, type, ...row } of r.Items ?? []) {
      if (type === 'SERVICE') out.previousService.push(row as ServicePeriod);
      else if (type === 'SHIFT') out.shiftHistory.push(row as ShiftAssignment);
    }
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

/** Puts for changed / new work-history rows and deletes for rows past the end of the new lists. */
function workHistoryWrites(before: EmployeeRecord | null, after: EmployeeRecord): TxItem[] {
  const old = new Map(before ? workHistoryRows(before).map((r) => [r.entry, JSON.stringify(r)]) : []);
  const next = workHistoryRows(after);
  const items: TxItem[] = next.filter((r) => old.get(r.entry) !== JSON.stringify(r)).map((Item) => ({ Put: { TableName: T.employeeWorkHistory, Item } }));
  const keep = new Set(next.map((r) => r.entry));
  for (const entry of old.keys()) if (!keep.has(entry)) items.push({ Delete: { TableName: T.employeeWorkHistory, Key: { employeeId: after.id, entry } } });
  return items;
}

export interface HistoryEntry {
  at: string;
  action: string;
  summary: string;
  by: string;
  byName: string;
  remarks?: string;
  fields?: string[];
  changes?: Record<string, { from: unknown; to: unknown }>;
}

export async function listHistory(id: string): Promise<HistoryEntry[]> {
  const out: HistoryEntry[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(
      new QueryCommand({
        TableName: T.employeeActivity,
        KeyConditionExpression: 'employeeId = :e',
        ExpressionAttributeValues: { ':e': id },
        ScanIndexForward: false,
        ExclusiveStartKey: start,
      }),
    );
    for (const { employeeId: _e, id: _k, ...h } of r.Items ?? []) out.push(h as HistoryEntry);
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

/** An activity-log row (employee-activity table). */
export const activityItem = (employeeId: string, actor: AuditActor, entry: Omit<HistoryEntry, 'by' | 'byName'>) => ({
  ...key.activity(employeeId, entry.at, randomUUID().slice(0, 6)),
  ...entry,
  by: actor.sub,
  byName: actor.name,
});

type TxItem = NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']>[number];

export interface SaveOptions {
  before: EmployeeRecord | null;
  after: EmployeeRecord;
  actor: AuditActor;
  /** omitted for saves that are not worth a history line (e.g. a change request still being prepared) */
  history?: Omit<HistoryEntry, 'at' | 'by' | 'byName'>;
  audit: Omit<AuditEntry, 'entityType' | 'entityId'>;
  /** Extra writes in the same transaction (e.g. UIN counter + guard) and names for error messages */
  extra?: { item: TxItem; name: string }[];
  /** Extra condition on the employee (e.g. "still pending approval") */
  condition?: { expression: string; values: Record<string, unknown>; names?: Record<string, string> };
}

/**
 * Writes the employee, its history entry, the audit entry and the Aadhaar / PAN guards
 * in one transaction. Fails with 409 if someone else changed the record, or if the
 * Aadhaar / PAN already belongs to another employee.
 */
export async function saveEmployee(o: SaveOptions): Promise<void> {
  const { before, after, actor } = o;
  const at = after.updatedAt;
  const names: string[] = [];
  const items: TxItem[] = [];

  const cond: string[] = [];
  const vals: Record<string, unknown> = {};
  if (before) {
    cond.push('updatedAt = :prev');
    vals[':prev'] = before.updatedAt;
  } else cond.push('attribute_not_exists(id)');
  if (o.condition) {
    cond.push(o.condition.expression);
    Object.assign(vals, o.condition.values);
  }
  items.push({
    Put: {
      TableName: T.employees,
      Item: employeeItem(after),
      ConditionExpression: cond.join(' AND '),
      ...(Object.keys(vals).length ? { ExpressionAttributeValues: vals } : {}),
      ...(o.condition?.names ? { ExpressionAttributeNames: o.condition.names } : {}),
    },
  });
  names.push('employee');

  for (const [kind, field] of [
    ['AADHAAR', 'aadhaarHash'],
    ['PAN', 'panHash'],
  ] as const) {
    const now = after[field];
    const was = before?.[field];
    if (now === was) continue;
    if (now) {
      items.push({
        Put: {
          TableName: T.registry,
          Item: { ...key.guard(kind, now), entity: 'GUARD', employeeId: after.id },
          ConditionExpression: 'attribute_not_exists(pk) OR employeeId = :id',
          ExpressionAttributeValues: { ':id': after.id },
        },
      });
      names.push(kind);
    }
    if (was) {
      items.push({
        Delete: { TableName: T.registry, Key: key.guard(kind, was), ConditionExpression: 'employeeId = :id', ExpressionAttributeValues: { ':id': after.id } },
      });
      names.push(`${kind}-old`);
    }
  }

  if (o.history) {
    items.push({ Put: { TableName: T.employeeActivity, Item: activityItem(after.id, actor, { at, ...o.history }) } });
    names.push('history');
  }
  for (const w of workHistoryWrites(before, after)) {
    items.push(w);
    names.push('work-history');
  }
  items.push({ Put: { TableName: T.audit, Item: auditItem(actor, { ...o.audit, entityType: 'EMPLOYEE', entityId: after.id }) } });
  names.push('audit');
  for (const x of o.extra ?? []) {
    items.push(x.item);
    names.push(x.name);
  }

  for (let attempt = 0; ; attempt++) {
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: items }));
      return;
    } catch (e) {
      if ((e as Error).name !== 'TransactionCanceledException') throw e;
      const reasons = ((e as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? []).map((r) => r.Code);
      const failed = names.filter((_, i) => reasons[i] === 'ConditionalCheckFailed');
      // Another transaction was writing one of the same items (e.g. the UIN counter during parallel
      // approvals) and no condition failed: run it again – the conditions are checked afresh, so if the
      // other one won, the next attempt fails properly (counter moved → the approval takes the next number).
      if (!failed.length && reasons.includes('TransactionConflict') && attempt < 6) {
        await new Promise((r) => setTimeout(r, 25 * 2 ** attempt * (0.5 + Math.random())));
        continue;
      }
      // the counter was busy and our new number's lock is already taken: a parallel approval got this
      // number first – same as "counter moved", so the approval retries with the next one
      const counterBusy = reasons[names.indexOf('counter')] === 'TransactionConflict';
      if (counterBusy && failed.includes('UIN')) throw new HttpError(409, 'retry', 'number taken by a parallel approval');
      throw await explainConflict(failed, after);
    }
  }
}

/** Who a guard (Aadhaar / PAN / employee number) already points at, or null if it is gone. */
async function guardOwner(kind: 'AADHAAR' | 'PAN' | 'UIN', value: string | undefined): Promise<EmployeeRecord | null> {
  if (!value) return null;
  const g = await ddb.send(new GetCommand({ TableName: T.registry, Key: key.guard(kind, value) }));
  return g.Item ? getEmployee(String(g.Item.employeeId)) : null;
}

/**
 * The record a duplicate clashed with, sent with the 409 so the screen can offer "View existing"
 * (09 Dec 2026). Only what the message already names – the screen links to it only when the user
 * may open that site; everyone else sees the number and site to ask HO about.
 */
export interface ExistingMatch {
  kind: 'AADHAAR' | 'PAN' | 'UIN';
  id: string;
  uin: string;
  name: string;
  siteCode: string;
  status: EmployeeRecord['status'];
}
const matchOf = (kind: ExistingMatch['kind'], o: EmployeeRecord): ExistingMatch => ({ kind, id: o.id, uin: o.uin, name: o.name, siteCode: o.siteCode, status: o.status });

/** Turns a failed condition into a message Site HR / HO can act on. */
async function explainConflict(failed: string[], after: EmployeeRecord): Promise<HttpError> {
  // Another approval moved the counter (and so also took "our" number): the caller retries.
  if (failed.includes('counter')) return new HttpError(409, 'retry', 'counter moved');
  for (const kind of ['AADHAAR', 'PAN'] as const) {
    if (!failed.includes(kind)) continue;
    const other = await guardOwner(kind, kind === 'AADHAAR' ? after.aadhaarHash : after.panHash);
    const who = other ? `${other.uin || 'an unapproved registration'} at ${other.siteCode} (${other.status.replace('_', ' ').toLowerCase()})` : 'another employee';
    const field = kind === 'AADHAAR' ? 'aadhaar' : 'pan';
    // someone who worked here before: bring them back with Rejoin instead of a second record
    const hint = other?.status === 'EXITED' && !other.removed ? ` Open ${other.uin || 'that employee'} (${other.name}) and use Rejoin – the documents on file are kept.` : ' Duplicate records are not allowed.';
    return conflict(`This ${kind === 'AADHAAR' ? 'Aadhaar' : 'PAN'} is already registered to ${who}.${hint}`, {
      fields: { [field]: other ? `Already registered to ${other.uin || 'a draft'} (${other.name || 'no name yet'}) at ${other.siteCode}` : 'Already registered' },
      ...(other ? { existing: matchOf(kind, other) } : {}),
    });
  }
  if (failed.some((f) => f.startsWith('UIN'))) {
    const other = await guardOwner('UIN', after.uin);
    return conflict(`That employee number is already in use by ${other ? `${other.name} at ${other.siteCode}` : 'another employee'}.`, {
      fields: { existingUin: 'Already in use' },
      ...(other ? { existing: matchOf('UIN', other) } : {}),
    });
  }
  return conflict('Someone else changed this employee just now. Reload and try again.');
}

/**
 * Deletes a draft for good (03 Dec 2026): the record, its history and its Aadhaar / PAN locks in
 * one go, so the same person can be registered again. Only an unsubmitted draft – anything HO
 * has seen is kept. The audit entry (who, when, which name) stays. Files are removed by the caller.
 */
export async function deleteDraft(e: EmployeeRecord, actor: AuditActor, summary: string): Promise<void> {
  const items: TxItem[] = [
    {
      Delete: {
        TableName: T.employees,
        Key: key.employee(e.id),
        ConditionExpression: 'updatedAt = :prev AND #s = :draft',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':prev': e.updatedAt, ':draft': 'DRAFT' },
      },
    },
  ];
  for (const [kind, hash] of [
    ['AADHAAR', e.aadhaarHash],
    ['PAN', e.panHash],
  ] as const) {
    if (hash) items.push({ Delete: { TableName: T.registry, Key: key.guard(kind, hash), ConditionExpression: 'attribute_not_exists(pk) OR employeeId = :id', ExpressionAttributeValues: { ':id': e.id } } });
  }
  items.push({ Put: { TableName: T.audit, Item: auditItem(actor, { action: 'employee.delete', entityType: 'EMPLOYEE', entityId: e.id, summary }) } });
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: items }));
  } catch (err) {
    if ((err as Error).name === 'TransactionCanceledException') throw conflict('Someone else changed this draft just now. Reload and try again.');
    throw err;
  }
  // its activity log, work history and other papers (the record itself is already gone)
  for (const [table, sk] of [
    [T.employeeActivity, 'id'],
    [T.employeeWorkHistory, 'entry'],
    [T.employeeDocuments, 'id'],
  ] as const) {
    const r = await ddb.send(new QueryCommand({ TableName: table, KeyConditionExpression: 'employeeId = :e', ExpressionAttributeValues: { ':e': e.id }, ProjectionExpression: `employeeId, ${sk}` }));
    const keys = r.Items ?? [];
    for (let i = 0; i < keys.length; i += 25) {
      await ddb.send(new BatchWriteCommand({ RequestItems: { [table]: keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } })) } }));
    }
  }
}
